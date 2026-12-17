import multer from "multer";
import { Request, Response, NextFunction } from "express";
import { BadRequestException } from "../utils/api-errors";
import { ApiResponse } from "../utils/api-response";

const storage = multer.memoryStorage();

const allowedMimeTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

const fileFilter = (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (!allowedMimeTypes.includes(file.mimetype.toLowerCase())) {
    return cb(new BadRequestException("Only JPEG, PNG, and WEBP images are allowed"));
  }
  cb(null, true);
};

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  },
  fileFilter,
});

export const uploadSingleAsset = (fieldName: string) => {
  return (req: Request, res: Response, next: NextFunction) => {
    upload.single(fieldName)(req, res, (err: any) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            return ApiResponse.failure(res, "File size exceeds the 5MB limit.", [], 400);
          }
          return ApiResponse.failure(res, `Upload error: ${err.message}`, [], 400);
        }
        if (err instanceof BadRequestException) {
          return ApiResponse.failure(res, err.message, [], 400);
        }
        return ApiResponse.failure(res, err.message || "File upload failed", [], 400);
      }
      next();
    });
  };
};
