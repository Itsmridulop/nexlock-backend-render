import { Router } from "express";
import { authenticate } from "../middlewares/auth.middleware";
import { uploadSingleAsset } from "../middlewares/upload.middleware";
import { cloudinaryService } from "../services/cloudinary/cloudinary.service";
import { ApiResponse } from "../utils/api-response";
import { BadRequestException } from "../utils/api-errors";

const router = Router();

router.post(
  "/upload",
  authenticate as any,
  uploadSingleAsset("file"),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new BadRequestException("No file uploaded or file empty");
      }
      
      const folder = (req.query.folder as string) || "general";
      const allowedFolders = ["customers", "dealers", "staff", "kyc", "agreements", "devices", "general"];
      
      if (!allowedFolders.includes(folder)) {
        throw new BadRequestException(`Invalid destination folder. Allowed: ${allowedFolders.join(", ")}`);
      }

      // Generate a unique filename prefix
      const uniquePrefix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
      
      // Upload to Cloudinary via service
      const result = await cloudinaryService.uploadAsset(
        req.file.buffer,
        folder,
        uniquePrefix
      );

      return ApiResponse.success(res, "Asset uploaded successfully", result);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
