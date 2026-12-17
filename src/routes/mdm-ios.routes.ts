import path from "path";
import { Router } from "express";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions, requireAnyPermission } from "../middlewares/rbac.middleware";
import { validateRequest } from "../middlewares/validation.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import { iosEnrollmentController } from "../modules/mdm-ios/ios-enrollment.controller";
import { createIosEnrollmentSessionSchema } from "../modules/mdm-ios/ios-enrollment.validator";
import { mdmIosWebhookController } from "../modules/mdm-ios/mdm-ios.webhook.controller";

const router = Router();

// Temporary stakeholder-demo OTA install (itms-services) for the lock-screen app, since Custom
// App/VPP distribution is still pending Apple review. Public, no auth — same reasoning as every
// other device-facing download route on this file: Safari's itms-services fetch carries no
// session. Remove once real Custom App distribution is live and this is no longer needed.
router.get("/lockscreen-demo/manifest.plist", (_req, res) => {
  const ipaUrl = "https://nexlock-backend.onrender.com/api/v1/mdm-ios/lockscreen-demo/app.ipa";
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>items</key>
  <array>
    <dict>
      <key>assets</key>
      <array>
        <dict>
          <key>kind</key>
          <string>software-package</string>
          <key>url</key>
          <string>${ipaUrl}</string>
        </dict>
      </array>
      <key>metadata</key>
      <dict>
        <key>bundle-identifier</key>
        <string>com.nexusdigital.nexlock.lockscreen</string>
        <key>bundle-version</key>
        <string>1.0</string>
        <key>kind</key>
        <string>software</string>
        <key>title</key>
        <string>NexLock Lock Screen</string>
      </dict>
    </dict>
  </array>
</dict>
</plist>`;
  res.setHeader("Content-Type", "application/xml");
  res.send(manifest);
});

router.get("/lockscreen-demo/app.ipa", (_req, res) => {
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", 'attachment; filename="NexLockLockScreen.ipa"');
  // Resolved from process.cwd(), not __dirname: tsc only compiles .ts into dist/, it doesn't
  // copy binary assets alongside — src/ itself still exists at runtime next to dist/ in this
  // deploy, so this stays correct regardless of which compiled file ends up serving it.
  res.sendFile(path.join(process.cwd(), "src/modules/mdm-ios/demo-assets/NexLockLockScreen.ipa"));
});

// Test-only manual enrollment flow (Dealer/admin JWT, device.write) — see the iOS MDM phase
// plan's explicit non-goal on dealer-app UI. Generates one .mobileconfig for one already-known
// Device+Loan+UDID.
router.post(
  "/enrollment-sessions",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: createIosEnrollmentSessionSchema }),
  asyncWrapper(iosEnrollmentController.createSession as any)
);

// Public — a fresh iPhone's Safari has no auth context when opening this link to install the
// profile, same reasoning as GET /mdm/agent-apk for Android.
router.get("/enrollment-sessions/:id/mobileconfig", asyncWrapper(iosEnrollmentController.downloadMobileConfig));

// Public, no session id — DEP/Setup Assistant on a factory-fresh, zero-touch-enrolling device
// fetches this generically the moment it's assigned to our DEP profile and powered on. See the
// iOS MDM phase plan's Revision 3.
//
// Apple's device sends a POST here (a CMS-signed request carrying its identity certificate),
// not a GET — a GET-only route silently 404s on the real device while a manual `curl` GET still
// "works", which is exactly what masked this. GET is kept alongside it purely so manual
// diagnostic checks (e.g. `curl .../dep-enroll`) keep working; downloadDepMobileConfig never
// reads the request itself either way, so there's no behavior difference between the two verbs.
router.get("/dep-enroll", asyncWrapper(iosEnrollmentController.downloadDepMobileConfig));
router.post("/dep-enroll", asyncWrapper(iosEnrollmentController.downloadDepMobileConfig));

// Assigns an already-stocked device's serial number to our DEP profile in ABM — the zero-touch
// enrollment trigger. Dealer/admin JWT, device.write, same permission tier as creating a manual
// enrollment session. Not yet wired to any dealer-app UI (deferred, separate discussion).
router.post(
  "/devices/:id/assign-dep",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  asyncWrapper(iosEnrollmentController.assignDep as any)
);

// Re-sends the current APPLY_RESTRICTIONS profile to an already-enrolled device — for when the
// restrictions payload itself changes after a device already enrolled under the old version
// (e.g. the allowHostPairing fix). Same permission tier as assign-dep.
router.post(
  "/devices/:id/resync-restrictions",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  asyncWrapper(iosEnrollmentController.resyncRestrictions as any)
);

// One-time, tenant-wide backfill — trigger once right after Custom App/VPP approval to push the
// app to every device that enrolled during the gap before VPP existed (the live auto-install
// only ever fires once, exactly at first enrollment). settings.write since this is an org-wide
// bulk action, not a per-device dealer one.
router.post(
  "/backfill-app-install",
  authenticate as any,
  requirePermissions(["settings.write"]) as any,
  asyncWrapper(iosEnrollmentController.backfillAppInstall as any)
);

// Read-only org-wide config status for the admin Settings page's "iOS MDM" panel — same
// settings.read/settings.write permission gate as GET /settings itself, since this is
// conceptually the same "who can see org configuration" boundary.
router.get(
  "/status",
  authenticate as any,
  requireAnyPermission(["settings.read", "settings.write"]) as any,
  asyncWrapper(iosEnrollmentController.getStatus as any)
);

// Public but HMAC-verified inside the controller (X-Hmac-Signature) — NanoMDM itself calls
// this, it can't carry a dealer/device JWT. Verification happens in the controller/service, not
// route middleware, because it needs the raw request body captured by app.ts's express.json()
// verify hook, not anything Express's auth middlewares deal with.
router.post("/webhook", asyncWrapper(mdmIosWebhookController.receive as any));

export default router;
