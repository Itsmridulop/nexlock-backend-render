import { Readable } from "stream";
import { cloudinary } from "./cloudinary.config";
import { BadRequestError, InternalServerError } from "../../utils/api-errors";

export interface CloudinaryUploadResult {
  secure_url: string;
  public_id: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

export class CloudinaryService {
  /**
   * Uploads an asset buffer to Cloudinary in a specific folder.
   */
  async uploadAsset(
    buffer: Buffer,
    folder: string,
    filenameWithoutExtension: string
  ): Promise<CloudinaryUploadResult> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: `NexLock/${folder}`,
          public_id: filenameWithoutExtension,
          resource_type: "auto",
        },
        (error, result) => {
          if (error) {
            console.error("[Cloudinary Service] Upload Error:", error);
            return reject(new InternalServerError(`Cloudinary upload failed: ${error.message}`));
          }
          if (!result) {
            return reject(new InternalServerError("Cloudinary upload failed: No result returned"));
          }
          resolve({
            secure_url: result.secure_url,
            public_id: result.public_id,
            width: result.width,
            height: result.height,
            format: result.format,
            bytes: result.bytes,
          });
        }
      );

      Readable.from(buffer).pipe(uploadStream);
    });
  }

  /**
   * Deletes an asset from Cloudinary using its public_id.
   */
  async deleteAsset(publicId: string): Promise<any> {
    return new Promise((resolve, reject) => {
      cloudinary.uploader.destroy(publicId, (error, result) => {
        if (error) {
          console.error("[Cloudinary Service] Delete Error:", error);
          return reject(new InternalServerError(`Cloudinary deletion failed: ${error.message}`));
        }
        resolve(result);
      });
    });
  }

  /**
   * Replaces an asset by deleting the old one (if it exists) and uploading the new one.
   */
  async replaceAsset(
    oldPublicId: string | null | undefined,
    newBuffer: Buffer,
    folder: string,
    filenameWithoutExtension: string
  ): Promise<CloudinaryUploadResult> {
    if (oldPublicId) {
      try {
        await this.deleteAsset(oldPublicId);
      } catch (err) {
        console.warn(`[Cloudinary Service] Failed to delete old asset ${oldPublicId}:`, err);
      }
    }
    return this.uploadAsset(newBuffer, folder, filenameWithoutExtension);
  }
}
export const cloudinaryService = new CloudinaryService();
