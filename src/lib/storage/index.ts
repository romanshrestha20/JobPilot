import { createLocalStorage } from "./local";
import { createS3Storage } from "./s3";
import { createCloudinaryStorage } from "./cloudinary";
import type { StorageProvider } from "./types";

export type StorageSettings = {
  STORAGE_PROVIDER?: "local" | "s3" | "cloudinary";
  STORAGE_LOCAL_DIR: string;
  S3_ENDPOINT?: string;
  S3_REGION?: string;
  S3_BUCKET?: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
  CLOUDINARY_CLOUD_NAME?: string;
  CLOUDINARY_API_KEY?: string;
  CLOUDINARY_API_SECRET?: string;
};

/**
 * The configured storage, or null when none is configured (CV import is then switched off). The
 * environment schema has already checked that an `s3` configuration is complete.
 */
export function createConfiguredStorage(settings: StorageSettings): StorageProvider | null {
  if (settings.STORAGE_PROVIDER === "local") return createLocalStorage(settings.STORAGE_LOCAL_DIR);
  if (
    settings.STORAGE_PROVIDER === "s3" &&
    settings.S3_ENDPOINT &&
    settings.S3_REGION &&
    settings.S3_BUCKET &&
    settings.S3_ACCESS_KEY_ID &&
    settings.S3_SECRET_ACCESS_KEY
  ) {
    return createS3Storage({
      endpoint: settings.S3_ENDPOINT,
      region: settings.S3_REGION,
      bucket: settings.S3_BUCKET,
      accessKeyId: settings.S3_ACCESS_KEY_ID,
      secretAccessKey: settings.S3_SECRET_ACCESS_KEY,
    });
  }
  if (
    settings.STORAGE_PROVIDER === "cloudinary" &&
    settings.CLOUDINARY_CLOUD_NAME &&
    settings.CLOUDINARY_API_KEY &&
    settings.CLOUDINARY_API_SECRET
  ) {
    return createCloudinaryStorage({
      cloudName: settings.CLOUDINARY_CLOUD_NAME,
      apiKey: settings.CLOUDINARY_API_KEY,
      apiSecret: settings.CLOUDINARY_API_SECRET,
    });
  }
  return null;
}

export { StorageError, isValidObjectKey } from "./types";
export type { StorageProvider } from "./types";
