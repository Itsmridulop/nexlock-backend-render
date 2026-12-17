import { Router } from "express";
import { ApiResponse } from "../utils/api-response";
import { prisma } from "../config/db";

const router = Router();

router.get("/health", async (req, res) => {
  try {
    // Perform simple query to verify database is reachable
    await prisma.$queryRaw`SELECT 1`;

    return ApiResponse.success(res, "Server is healthy", {
      status: "UP",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return ApiResponse.failure(
      res,
      "Server is unhealthy: Database connection failed",
      [{ status: "DOWN", error: (error as Error).message }],
      503
    );
  }
});

export default router;
