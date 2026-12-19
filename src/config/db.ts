import { PrismaClient } from "@prisma/client";
import { logger } from "./logger";
import { env } from "./env";

// Query events are only printed at debug level (development). In production Prisma still built
// and emitted an event per query that nobody printed, so only subscribe to them in development.
const logQueries = env.NODE_ENV === "development";

export const prisma = new PrismaClient({
  log: [
    ...(logQueries ? [{ emit: "event" as const, level: "query" as const }] : []),
    { emit: "event", level: "info" },
    { emit: "event", level: "warn" },
    { emit: "event", level: "error" },
  ],
});

// Bind prisma events to our central Pino logger
if (logQueries) {
  (prisma as any).$on("query", (e: any) => {
    logger.debug({ query: e.query, params: e.params, duration: `${e.duration}ms` }, "Prisma Query");
  });
}

prisma.$on("info", (e) => {
  logger.info(e.message);
});

prisma.$on("warn", (e) => {
  logger.warn(e.message);
});

prisma.$on("error", (e) => {
  logger.error(e.message);
});
