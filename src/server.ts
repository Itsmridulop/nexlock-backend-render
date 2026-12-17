import http from "http";
import app from "./app";
import { config, logger } from "./config";
import { prisma } from "./config/db";
import { queueManager } from "./jobs/queue.manager";

const server = http.createServer(app);

const startServer = async () => {
  try {
    // Verify database connectivity
    await prisma.$connect();
    logger.info("⚡ Database connection established successfully via Prisma Client");

    // Initialize background queues
    await queueManager.initialize();

    server.listen(config.port, () => {
      logger.info(`🚀 NexLock Backend Foundation running in [${config.env}] mode on http://localhost:${config.port}`);
      logger.info(`📄 Swagger API Docs interface is live on http://localhost:${config.port}/api-docs`);
    });
  } catch (error) {
    logger.error(error, "❌ Critical: Server failed to connect to database. Terminating process.");
    process.exit(1);
  }
};

// Graceful Shutdown Coordinator
const shutdown = (signal: string) => {
  logger.info(`Received ${signal}. Starting graceful shutdown sequence...`);
  
  server.close(async (err) => {
    if (err) {
      logger.error(err, "Error occurred during HTTP server socket termination");
    } else {
      logger.info("HTTP server socket terminated successfully.");
    }

    try {
      await queueManager.shutdown();
      logger.info("Queue manager shut down cleanly.");
      await prisma.$disconnect();
      logger.info("Database client disconnected cleanly.");
      process.exit(0);
    } catch (dbErr) {
      logger.error(dbErr, "Error disconnecting database client");
      process.exit(1);
    }
  });

  // Enforce absolute termination cutoff after 10 seconds
  setTimeout(() => {
    logger.error("Forceful shutdown triggered due to shutdown timeout limit.");
    process.exit(1);
  }, 10000);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

startServer();
