import pino from "pino";
import pinoHttp from "pino-http";
import { env } from "./env";
import { randomUUID } from "node:crypto";

const isDev = env.NODE_ENV === "development";

export const logger = pino({
  level: isDev ? "debug" : "info",
});

export const httpLogger = pinoHttp({
  logger,
  genReqId: (req: any) => req.headers["x-request-id"] || randomUUID(),
  customLogLevel: (req, res, err) => {
    if (res.statusCode >= 500) return "error";
    if (res.statusCode >= 400) return "warn";
    return "info";
  },
  serializers: {
    req: (req) => ({
      id: req.id,
      method: req.method,
      url: req.url,
      ip: req.headers["x-forwarded-for"] || req.socket?.remoteAddress,
    }),
    res: (res) => ({
      statusCode: res.statusCode,
    }),
  },
});
