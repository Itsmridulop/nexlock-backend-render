import { env } from "./env";
import { logger } from "./logger";

export const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  apiBaseUrl: env.API_BASE_URL,
  database: {
    url: env.DATABASE_URL,
  },
  security: {
    jwtSecret: env.JWT_SECRET,
    // Parsed into an array once here; empty when unset. Device-token verification tries the
    // current secret first, then each of these. Scoped to device auth only (see
    // device-auth.middleware.ts) — deliberately not used by the admin/dealer-staff auth middleware.
    jwtSecretLegacy: (env.JWT_SECRET_LEGACY ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
    jwtExpiration: env.JWT_EXPIRATION,
    refreshTokenExpiryDays: env.REFRESH_TOKEN_EXPIRY_DAYS,
    refreshTokenRememberDays: env.REFRESH_TOKEN_REMEMBER_DAYS,
    corsOrigin: env.CORS_ORIGIN,
  },
  cloudinary: {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    apiSecret: env.CLOUDINARY_API_SECRET,
  },
  firebase: {
    adminKeyFile: env.FIREBASE_ADMIN_KEY_FILE,
  },
  agentRelease: {
    apkDownloadUrl: env.AGENT_APK_DOWNLOAD_URL,
    signatureChecksum: env.AGENT_APK_SIGNATURE_CHECKSUM,
    version: env.AGENT_APK_VERSION,
    foregroundServiceNotificationMinutes: env.FOREGROUND_SERVICE_NOTIFICATION_MINUTES,
  },
  bootstrapApk: {
    apkDownloadUrl: env.BOOTSTRAP_APK_DOWNLOAD_URL,
    signatureChecksum: env.BOOTSTRAP_APK_SIGNATURE_CHECKSUM,
    version: env.BOOTSTRAP_APK_VERSION,
  },
  agentReleaseRedmi: {
    apkDownloadUrl: env.AGENT_APK_REDMI_DOWNLOAD_URL,
    signatureChecksum: env.AGENT_APK_REDMI_SIGNATURE_CHECKSUM,
    version: env.AGENT_APK_REDMI_VERSION,
  },
  activationTool: {
    macUrl: env.ACTIVATION_TOOL_MAC_URL,
    windowsUrl: env.ACTIVATION_TOOL_WINDOWS_URL,
  },
  activatorApp: {
    downloadUrl: env.ACTIVATOR_APP_DOWNLOAD_URL,
  },
  appleMdm: {
    nanomdmBaseUrl: env.NANOMDM_BASE_URL,
    nanomdmApiKey: env.NANOMDM_API_KEY,
    webhookHmacKey: env.NANOMDM_WEBHOOK_HMAC_KEY,
    apnsTopic: env.MDM_APNS_TOPIC,
    mdmPublicUrl: env.MDM_PUBLIC_URL,
    scepUrl: env.SCEP_URL,
    scepChallengePassword: env.SCEP_CHALLENGE_PASSWORD,
    lockscreenAppBundleId: env.IOS_LOCKSCREEN_APP_BUNDLE_ID,
  },
  nanoDep: {
    baseUrl: env.NANODEP_BASE_URL,
    apiKey: env.NANODEP_API_KEY,
    name: env.NANODEP_NAME,
    profileUuid: env.NANODEP_PROFILE_UUID,
  },
  vpp: {
    sToken: env.VPP_S_TOKEN,
    lockscreenAppAdamId: env.IOS_LOCKSCREEN_APP_ADAM_ID,
  },
  rateLimit: {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
  },
  redis: {
    url: env.REDIS_URL,
  },
  features: {
    payment: env.FEATURE_PAYMENT,
    simDetection: env.FEATURE_SIM_DETECTION,
    eMandate: env.FEATURE_EMANDATE,
    reportExport: env.FEATURE_REPORT_EXPORT,
  },
};

export { logger };
