import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { UnauthorizedException } from "../utils/api-errors";
import { config } from "../config";
import { prisma } from "../config/db";

export interface AuthenticatedRequest extends Request {
  id: any;
  correlationId?: string;
  user?: {
    userId: string;
    sessionId: string;
    role: string;
    email: string;
    permissions: string[];
    tenantId: string;
    dealerId?: string;
  };
}

export const authenticate = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next(new UnauthorizedException("Authentication token is missing or invalid"));
  }

  const token = authHeader.split(" ")[1];

  try {
    const payload = jwt.verify(token, config.security.jwtSecret) as any;

    if (!payload.userId || !payload.sessionId || !payload.email) {
      return next(new UnauthorizedException("Invalid authentication token payload"));
    }

    // Verify session is active in database (UserSession or DealerStaffSession)
    let isSessionValid = false;
    const userSession = await prisma.userSession.findUnique({
      where: { id: payload.sessionId },
    });

    if (userSession && !userSession.isRevoked && userSession.expiresAt >= new Date()) {
      isSessionValid = true;
    } else {
      const staffSession = await prisma.dealerStaffSession.findUnique({
        where: { id: payload.sessionId },
      });
      if (staffSession && !staffSession.isRevoked && staffSession.expiresAt >= new Date()) {
        isSessionValid = true;
      }
    }

    if (!isSessionValid) {
      return next(new UnauthorizedException("User session has expired or been revoked"));
    }

    req.user = {
      userId: payload.userId,
      sessionId: payload.sessionId,
      role: payload.role,
      email: payload.email,
      permissions: payload.permissions,
      tenantId: payload.tenantId,
      dealerId: payload.dealerId,
    };

    return next();
  } catch (error) {
    return next(new UnauthorizedException("Invalid or expired authentication token"));
  }
};
