import { Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import { ApiException } from "../utils/api-errors";
import { ApiResponse } from "../utils/api-response";
import { logger } from "../config/logger";

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  if (err instanceof ApiException) {
    return ApiResponse.failure(res, err.message, err.errors, err.statusCode, {});
  }

  // Prisma errors carry internal query/schema details in `.message` — never forward those
  // verbatim to clients, regardless of NODE_ENV. Map the common codes to clean messages.
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    logger.error(
      { err, requestId: req.id, url: req.url, method: req.method },
      `Prisma error ${err.code}: ${err.message}`
    );

    if (err.code === "P2002") {
      const fields = (err.meta?.target as string[] | undefined)?.join(", ") ?? "field";
      return ApiResponse.failure(res, `A record with this ${fields} already exists`, [], 409, {});
    }
    if (err.code === "P2025") {
      return ApiResponse.failure(res, "Record not found", [], 404, {});
    }

    return ApiResponse.failure(res, "Invalid request", [], 400, {});
  }

  // Log unhandled exception details along with Request ID for traceability
  logger.error(
    { err, requestId: req.id, url: req.url, method: req.method },
    `Unhandled exception: ${err.message}`
  );

  const message = process.env.NODE_ENV === "production"
    ? "Internal Server Error"
    : err.message;

  return ApiResponse.failure(res, message, [], 500, {});
};
