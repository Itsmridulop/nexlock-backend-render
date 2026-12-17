import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import { config } from "./config";
import { requestLogger, requestTraceMiddleware } from "./middlewares/logging.middleware";
import { rateLimiter } from "./middlewares/rate-limiter.middleware";
import { errorHandler } from "./middlewares/error.middleware";
import routes from "./routes";

const app = express();

// Security Headers protection
app.use(helmet());

// Cross-Origin Resource Sharing
const allowedOrigins = config.security.corsOrigin.includes(",")
  ? config.security.corsOrigin.split(",").map((o) => o.trim())
  : config.security.corsOrigin;

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

// Performance compression
app.use(compression());

// Cookie parser (required for HttpOnly refresh token cookies)
app.use(cookieParser());

// Tracing and Logging middlewares
app.use(requestTraceMiddleware as any);
app.use(requestLogger);

// Global API rate limiting
app.use(rateLimiter);

// Parse JSON and URL-encoded request payloads. The verify hook stashes the raw body bytes on
// req.rawBody — needed only by the NanoMDM webhook route (mdm-ios.webhook.controller.ts) to
// verify X-Hmac-Signature over the exact bytes NanoMDM sent, not a re-serialized object. Every
// other route ignores req.rawBody entirely, so this has no effect elsewhere.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as any).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));

// Route handlers registration
app.use("/", routes);

// Global exception response translator
app.use(errorHandler);

export default app;
