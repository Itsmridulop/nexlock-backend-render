import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const boolCoerce = z.preprocess((val) => {
  if (val === "true" || val === true || val === "1") return true;
  if (val === "false" || val === false || val === "0") return false;
  return undefined;
}, z.boolean());

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid connection string"),
  JWT_SECRET: z.string().min(8, "JWT_SECRET must be at least 8 characters long"),
  // Previous JWT_SECRET value(s), accepted ONLY as a fallback when verifying device tokens (not
  // admin/dealer-staff tokens — those re-login). Device tokens are 365-day and the agent has no
  // re-auth/rotation path, so a JWT_SECRET rotation silently locks out every already-enrolled
  // device until its old signature is accepted again here. Comma-separated to allow more than one
  // historical secret. Leave unset in normal operation; set it only to recover a cohort stranded
  // by a secret rotation. See device-auth.middleware.ts.
  JWT_SECRET_LEGACY: z.string().optional(),
  JWT_EXPIRATION: z.coerce.number().default(1800),
  REFRESH_TOKEN_EXPIRY_DAYS: z.coerce.number().default(7),
  REFRESH_TOKEN_REMEMBER_DAYS: z.coerce.number().default(30),
  CORS_ORIGIN: z.string().default("*"),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
  RATE_LIMIT_MAX: z.coerce.number().default(5000),
  REDIS_URL: z.string().url().optional(),

  // The backend's own externally-reachable base URL. Was already read directly via
  // process.env in current-mdm.provider.ts (bypassing this schema) before Phase 3 — now
  // load-bearing there too: embedded as the QR's serverUrl and used to build the
  // /mdm/agent-apk download location, so an unset value silently producing a wrong-but-
  // valid-looking QR is a real failure mode, not just a missing default.
  API_BASE_URL: z.string().url().default("https://api.nexlock.io"),

  // Cloudinary Storage Configuration
  CLOUDINARY_CLOUD_NAME: z.string().min(1, "CLOUDINARY_CLOUD_NAME is required"),
  CLOUDINARY_API_KEY: z.string().min(1, "CLOUDINARY_API_KEY is required"),
  CLOUDINARY_API_SECRET: z.string().min(1, "CLOUDINARY_API_SECRET is required"),

  // Firebase Cloud Messaging (push-based command delivery to the Agent) — a separate Google
  // product from Android Enterprise/AMAPI (retired, see device-management.provider.ts), used
  // only to wake the Agent so it polls the REST API; it never carries policy or commands.
  FIREBASE_ADMIN_KEY_FILE: z.string().optional(),
  MDM_PUBLIC_URL: z.string().url().optional(),

  // Native Device Owner provisioning (Phase 3). AGENT_APK_DOWNLOAD_URL and
  // AGENT_APK_SIGNATURE_CHECKSUM are what CurrentMdmProvider embeds in the real AOSP QR
  // provisioning payload so Setup Wizard can download and verify the signed Agent APK on a
  // factory-reset device with nothing pre-installed. Optional so the server can still boot
  // before a release APK exists; enrollment QR generation fails loudly if these are unset.
  AGENT_APK_DOWNLOAD_URL: z.string().optional(),
  AGENT_APK_SIGNATURE_CHECKSUM: z.string().optional(),
  // Plain version string (e.g. "1.0.22"), not used by AOSP QR provisioning — only by
  // GET /get-app-info, which the dealer app polls to decide whether its locally cached copy of
  // the Agent APK is stale before using it for in-app wireless activation (see
  // AdbActivationModule.activate() in nexlock-dealer-rn). Keeps that app from needing a rebuild
  // every time a new Agent build ships.
  AGENT_APK_VERSION: z.string().optional(),

  // Separately-versioned nexlock-agent build for Redmi/Poco devices only — these come online via
  // the TestDPC bootstrap + ownership-transfer flow (see bootstrap-apk.config.ts and
  // RedmiDeviceOwnerTransferScreen in nexlock-dealer-rn), not direct QR provisioning like every
  // other brand. Deliberately a SEPARATE version/URL/checksum from AGENT_APK_* above, not a
  // shared one: bumping the shared AGENT_APK_VERSION silently self-updates every currently
  // active device in the field on every brand (see AgentSelfUpdater.kt / processHeartbeat's
  // updateAvailable check) — this track lets the Redmi/Poco fix ship and self-update
  // independently without touching any other brand's already-enrolled devices or the ADB
  // activation flow, both of which read AGENT_APK_* exclusively.
  AGENT_APK_REDMI_DOWNLOAD_URL: z.string().optional(),
  AGENT_APK_REDMI_SIGNATURE_CHECKSUM: z.string().optional(),
  AGENT_APK_REDMI_VERSION: z.string().optional(),

  // Redmi/Poco-only bootstrap DPC (Google's own official, Google-signed "TestDPC" release —
  // see github.com/googlesamples/android-testdpc releases). MIUI/HyperOS blocks QR-based Device
  // Owner provisioning for NexLock's own agent APK on these sub-brands specifically; TestDPC
  // clears it, confirmed against real dealer devices. Used only as a disposable bootstrap —
  // installs the real nexlock-agent APK alongside itself, then DevicePolicyManager.
  // transferOwnership() hands Device Owner to nexlock-agent and TestDPC uninstalls itself. Same
  // optional/fails-loudly-at-QR-generation-time pattern as AGENT_APK_* above.
  BOOTSTRAP_APK_DOWNLOAD_URL: z.string().optional(),
  BOOTSTRAP_APK_SIGNATURE_CHECKSUM: z.string().optional(),
  BOOTSTRAP_APK_VERSION: z.string().optional(),

  // How long the Agent keeps HeartbeatForegroundService (and its mandatory persistent
  // notification) running after enrollment before stopping it permanently — the dealer's own
  // post-activation lock/unlock test needs fast, reliable command delivery, but once the
  // customer actually has the phone (which the real-world flow has happening almost
  // immediately — see the dealer app's "give this OTP to the customer now" step) a slower
  // FCM/WorkManager-only fallback is an acceptable trade for not showing a permanent
  // notification. Backend-configured rather than hardcoded into the APK so it can be tuned
  // without a new Agent release. Returned once, at enrollment (HandshakeData), not on every
  // heartbeat — the Agent schedules its own one-time WorkManager stop task off this value and
  // never needs to ask again.
  FOREGROUND_SERVICE_NOTIFICATION_MINUTES: z.coerce.number().positive().default(120),

  // Where the dealer-facing "Activation Tool" zips live (GitHub release assets) — the /tool/mac
  // and /tool/win short-link routes redirect here. Dealers type these short URLs directly into
  // a laptop browser during manual (QR-failed) enrollment, so keeping them off the long GitHub
  // release path matters in practice.
  ACTIVATION_TOOL_MAC_URL: z.string().optional(),
  ACTIVATION_TOOL_WINDOWS_URL: z.string().optional(),

  // Where the "NexLock Activator" Android app APK lives (GitHub release asset) — the /tool/app
  // short-link redirects here. This is the phone-as-host companion app a dealer installs on a
  // spare Android phone to activate a customer's device over USB-OTG, no laptop required.
  ACTIVATOR_APP_DOWNLOAD_URL: z.string().optional(),

  // iOS MDM (Phase 4, mechanism-proof only — no ABM). NanoMDM is a separate sidecar service
  // (not embedded in this Node process) that speaks Apple's actual MDM protocol; this backend
  // only talks to its HTTP API. Deliberately no push-certificate PATH/KEY var here — the
  // private key is uploaded directly into NanoMDM's own storage by a one-time seed script
  // (scripts/seed-nanomdm-pushcert.sh) and never needs to be read by this process at runtime.
  // All optional so the server still boots fine with iOS untouched (Android-only deployments).
  NANOMDM_BASE_URL: z.string().url().optional(),
  NANOMDM_API_KEY: z.string().optional(),
  // Verifies X-Signature on inbound NanoMDM webhook calls (check-in / command-result events)
  // — must match the -webhook-hmac-key NanoMDM was started with. An unset value here would
  // mean silently trusting unauthenticated webhook calls, so the webhook handler refuses to
  // process events at all if this isn't configured, rather than accepting them unverified.
  NANOMDM_WEBHOOK_HMAC_KEY: z.string().optional(),
  // The APNs topic embedded in push_certificate.pem (extract via `openssl x509 -noout -subject
  // -in push_certificate.pem`, the UID= field) — embedded in every .mobileconfig MDM payload so
  // the device knows which APNs topic to listen on for our wake pushes.
  MDM_APNS_TOPIC: z.string().optional(),
  // SCEP sidecar (micromdm/scep) — issues the device identity certificate every enrolling
  // iPhone needs before it can MDM check in. SCEP_CHALLENGE_PASSWORD must match the static
  // challenge scep was started with (-challenge flag); embedded in the .mobileconfig's SCEP
  // payload so Setup Wizard can present it automatically, no user prompt.
  SCEP_URL: z.string().url().optional(),
  SCEP_CHALLENGE_PASSWORD: z.string().optional(),
  // Bundle identifier of the NexLock lock-screen app (nexlock-lockscreen-ios) — embedded in the
  // AppLock payload's App.Identifier when LOCK installs it (see mdm-command-plist.builder.ts).
  // Single App Mode requires this app to already be installed on the device (via Apple
  // Configurator for interim testing, ABM Custom App distribution in production) before the
  // AppLock profile referencing it can take effect.
  IOS_LOCKSCREEN_APP_BUNDLE_ID: z.string().optional(),

  // NanoDEP sidecar (github.com/micromdm/nanodep) — proxies Apple's real DEP/ABM API so this
  // backend can assign a device serial number to our DEP profile (zero-touch enrollment
  // trigger). NANODEP_NAME is the DEP "name" depserver was configured with for our ABM token
  // (matches the -name flag/config depserver was started with, e.g. "nexlock"), used to address
  // the right proxied account in depserver's multi-tenant URL scheme
  // (/proxy/{name}/profile/devices). All optional, same reasoning as the NANOMDM_* vars — the
  // server still boots fine with iOS/DEP untouched.
  NANODEP_BASE_URL: z.string().url().optional(),
  NANODEP_API_KEY: z.string().optional(),
  NANODEP_NAME: z.string().optional(),
  // The DEP profile_uuid returned once by the one-time `POST /proxy/{name}/profile` definition
  // call (see the iOS MDM phase plan's step 6 — a prepared dep-profile.json run through that
  // endpoint by hand, not backend code). Every per-device assignment
  // (NanoDepClient.assignSerialToProfile) references this same profile — it's an org-wide
  // constant, not something that varies per device or per call.
  NANODEP_PROFILE_UUID: z.string().optional(),

  // Apple's classic VPP (Volume Purchase Program) API — a completely separate integration from
  // NanoDEP/NanoMDM, talked to directly (no sidecar; confirmed nanodep only proxies the DEP API,
  // not VPP). VPP_S_TOKEN is downloaded from ABM's Apps & Services page (a different token from
  // the DEP OAuth tokens, its own renewal cycle). IOS_LOCKSCREEN_APP_ADAM_ID is the Custom App's
  // numeric Apple ID from App Store Connect (visible on the app's App Information page) — needed
  // to look up its VPP pricingParam and to send as InstallApplication's iTunesStoreID.
  VPP_S_TOKEN: z.string().optional(),
  IOS_LOCKSCREEN_APP_ADAM_ID: z.string().optional(),

  // Enterprise Feature Flags
  FEATURE_PAYMENT: boolCoerce.default(false),
  FEATURE_SIM_DETECTION: boolCoerce.default(false),
  FEATURE_EMANDATE: boolCoerce.default(false),
  FEATURE_REPORT_EXPORT: boolCoerce.default(true),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("❌ Invalid environment variables:", JSON.stringify(parsed.error.format(), null, 2));
  process.exit(1);
}

export const env = parsed.data;
