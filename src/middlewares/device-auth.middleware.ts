import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { UnauthorizedException } from "../utils/api-errors";
import { config } from "../config";
import { prisma } from "../config/db";
import { recordOrphanDevice } from "../modules/mdm/orphan-device.registry";

export interface AuthenticatedDeviceRequest extends Request {
  device?: {
    deviceId: string;
    tenantId: string;
    dealerId: string;
    loanId?: string;
  };
}

export const deviceAuthMiddleware = async (
  req: AuthenticatedDeviceRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization || req.headers["x-device-token"];
    let token: string | undefined;

    if (typeof authHeader === "string") {
      if (authHeader.startsWith("Bearer ")) {
        token = authHeader.split(" ")[1];
      } else {
        token = authHeader;
      }
    }

    if (!token) {
      return next(new UnauthorizedException("Device authentication token required"));
    }

    // Verify against the current secret first, then any configured legacy secret(s). A device
    // token is 365-day and the agent has no re-auth/rotation path, so without accepting the
    // previous secret here a JWT_SECRET rotation permanently strands every already-enrolled
    // device (it keeps presenting a token the server can no longer verify). The device row is
    // still re-checked below, so a legacy-signed token is no more trusted than a current one.
    let payload: any;
    try {
      payload = jwt.verify(token, config.security.jwtSecret);
    } catch (primaryError) {
      payload = null;
      for (const legacySecret of config.security.jwtSecretLegacy) {
        try {
          payload = jwt.verify(token, legacySecret);
          break;
        } catch {
          // try the next legacy secret
        }
      }
      if (!payload) {
        recordOrphanDevice(jwt.decode(token), false);
        throw primaryError;
      }
    }

    if (payload.type !== "device" || !payload.deviceId) {
      return next(new UnauthorizedException("Invalid device token payload"));
    }

    const device = await prisma.device.findFirst({
      where: {
        id: payload.deviceId,
        deletedAt: null,
      },
      // Runs on every agent poll: load only the 4 fields used below, not all 63 device columns.
      select: { id: true, tenantId: true, dealerId: true, loanId: true },
    });

    if (!device) {
      recordOrphanDevice(payload, true);
      return next(new UnauthorizedException("Device record not found or revoked"));
    }

    req.device = {
      deviceId: device.id,
      tenantId: device.tenantId,
      dealerId: device.dealerId,
      loanId: device.loanId || undefined,
    };

    next();
  } catch (error) {
    return next(new UnauthorizedException("Invalid or expired device token"));
  }
};
