import { Response, NextFunction } from "express";
import { httpLogger } from "../config/logger";
import { AuthenticatedRequest } from "./auth.middleware";
import { randomUUID } from "crypto";

export const requestLogger = httpLogger;

export const requestTraceMiddleware = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const requestId = (req.headers["x-request-id"] as string) || randomUUID();
  const correlationId = (req.headers["x-correlation-id"] as string) || requestId;

  req.id = requestId;
  req.correlationId = correlationId;

  res.setHeader("x-request-id", requestId);
  res.setHeader("x-correlation-id", correlationId);

  next();
};
