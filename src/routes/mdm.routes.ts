import { Router } from "express";
import { mdmController } from "../modules/mdm/mdm.controller";
import { commandController } from "../modules/mdm/command.controller";
import { forceCommandController } from "../modules/mdm/force-command.controller";
import { mdmCatalogController } from "../modules/mdm/mdm.catalog.controller";
import { validateRequest } from "../middlewares/validation.middleware";
import { handshakeSchema, heartbeatSchema } from "../modules/mdm/mdm.validator";
import { queueCommandSchema, ackCommandSchema } from "../modules/mdm/command.validator";
import { queueForceCommandSchema, ackForceCommandSchema } from "../modules/mdm/force-command.validator";
import {
  createBrandSchema,
  updateBrandSchema,
  createModelSchema,
  updateModelSchema,
  createVariantSchema,
  updateVariantSchema,
} from "../modules/mdm/mdm.catalog.validator";
import { deviceAuthMiddleware } from "../middlewares/device-auth.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { requirePermissions, requireCommandPermission } from "../middlewares/rbac.middleware";
import { asyncWrapper } from "../utils/async-wrapper";
import { ApiResponse } from "../utils/api-response";
import { prisma } from "../config/db";
import { listOrphanDevices } from "../modules/mdm/orphan-device.registry";

const router = Router();

// TEMPORARY — see mdmController.debugListEnrollmentSessions. Remove once the OTP-collision
// incident this was added for is fully traced.
router.get(
  "/debug/enrollment-sessions",
  authenticate as any,
  asyncWrapper(mdmController.debugListEnrollmentSessions as any)
);

// ==========================================
// CATALOG MASTER DATA (Brands / Models / Variants)
// Requires Dealer JWT / device.read /device.write permission — reuses the existing
// device-inventory permission group rather than introducing a new one.
// ==========================================
router.get(
  "/brands",
  authenticate as any,
  requirePermissions(["device.read"]) as any,
  asyncWrapper(mdmCatalogController.listBrands as any)
);
router.post(
  "/brands",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: createBrandSchema }),
  asyncWrapper(mdmCatalogController.createBrand as any)
);
router.put(
  "/brands/:id",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: updateBrandSchema }),
  asyncWrapper(mdmCatalogController.updateBrand as any)
);
router.post(
  "/brands/:id/archive",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  asyncWrapper(mdmCatalogController.archiveBrand as any)
);

router.get(
  "/models",
  authenticate as any,
  requirePermissions(["device.read"]) as any,
  asyncWrapper(mdmCatalogController.listModels as any)
);
router.post(
  "/models",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: createModelSchema }),
  asyncWrapper(mdmCatalogController.createModel as any)
);
router.put(
  "/models/:id",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: updateModelSchema }),
  asyncWrapper(mdmCatalogController.updateModel as any)
);
router.post(
  "/models/:id/archive",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  asyncWrapper(mdmCatalogController.archiveModel as any)
);

router.get(
  "/variants",
  authenticate as any,
  requirePermissions(["device.read"]) as any,
  asyncWrapper(mdmCatalogController.listVariants as any)
);
router.post(
  "/variants",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: createVariantSchema }),
  asyncWrapper(mdmCatalogController.createVariant as any)
);
router.put(
  "/variants/:id",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  validateRequest({ body: updateVariantSchema }),
  asyncWrapper(mdmCatalogController.updateVariant as any)
);
router.post(
  "/variants/:id/archive",
  authenticate as any,
  requirePermissions(["device.write"]) as any,
  asyncWrapper(mdmCatalogController.archiveVariant as any)
);

// Public Handshake (Agent sends EnrollmentToken/OTP to exchange for DeviceToken)
router.post(
  "/enroll/handshake",
  validateRequest({ body: handshakeSchema }),
  asyncWrapper(mdmController.performHandshake)
);

// Redmi/Poco bootstrap flow only — unauthenticated for the same reason /agent-apk is: called by
// nexlock-agent right after transferOwnership(), before it has any DeviceToken.
router.post("/bootstrap-claim", asyncWrapper(mdmController.claimBootstrapEnrollment));

// Public APK download redirect — the stable URL embedded in the AOSP provisioning QR
// (PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION). Setup Wizard fetches this on a
// factory-reset device before any authentication exists, so this must stay unauthenticated.
router.get("/agent-apk", asyncWrapper(mdmController.downloadAgentApk));

// Same reasoning as /agent-apk above, unauthenticated for the same reason — the Redmi/Poco-only
// bootstrap DPC (Google's TestDPC) download location embedded in that brand's provisioning QR.
router.get("/bootstrap-apk", asyncWrapper(mdmController.downloadBootstrapApk));

// Same reasoning as /agent-apk, but serves the separately-versioned Redmi/Poco track — see
// agent-release-redmi.config.ts doc comment for why this isn't just /agent-apk.
router.get("/agent-apk-redmi", asyncWrapper(mdmController.downloadAgentApkRedmi));

// Protected Device Heartbeat (Requires Bearer DeviceToken)
router.post(
  "/devices/heartbeat",
  deviceAuthMiddleware as any,
  validateRequest({ body: heartbeatSchema }),
  asyncWrapper(mdmController.processHeartbeat as any)
);

// Device fetches its own lock-info (reason + dealer/support contact) when a LOCK command
// executes, so the kiosk screen can show it (Requires Bearer DeviceToken)
router.get(
  "/devices/me/lock-info",
  deviceAuthMiddleware as any,
  asyncWrapper(mdmController.getLockInfo as any)
);

// Device Agent Submit Restriction-Application Diagnostics (Requires Bearer DeviceToken) — see
// mdmController.submitDiagnostics's own comment.
router.post(
  "/devices/me/diagnostics",
  deviceAuthMiddleware as any,
  asyncWrapper(mdmController.submitDiagnostics as any)
);

// Dealer Queue MDM Command (Requires Dealer JWT / device.lock for LOCK+UNLOCK, device.write for
// RELEASE_DEVICE — see requireCommandPermission)
router.post(
  "/commands",
  authenticate as any,
  requireCommandPermission as any,
  validateRequest({ body: queueCommandSchema }),
  asyncWrapper(commandController.queueCommand as any)
);

// Device Agent Poll Pending Commands (Requires Bearer DeviceToken)
router.get(
  "/commands/pending",
  deviceAuthMiddleware as any,
  asyncWrapper(commandController.getPendingCommands as any)
);

// Device Agent Submit Command Execution ACK (Requires Bearer DeviceToken)
router.post(
  "/commands/:id/ack",
  deviceAuthMiddleware as any,
  validateRequest({ body: ackCommandSchema }),
  asyncWrapper(commandController.acknowledgeCommand as any)
);

// Dealer Fetch Device Command History (Requires Dealer JWT / device.read permission)
router.get(
  "/commands/history",
  authenticate as any,
  requirePermissions(["device.read"]) as any,
  asyncWrapper(commandController.getDeviceCommandHistory as any)
);

// Emergency remediation for a device unreachable via the normal command pipeline above (dead
// JWT — see ForceCommand's schema comment). Admin-only (device.dev_mode, same tier as the
// Developer Mode toggle — this is a comparable support/override capability, not a day-to-day
// dealer action).
router.post(
  "/force-commands",
  authenticate as any,
  requirePermissions(["device.dev_mode"]) as any,
  validateRequest({ body: queueForceCommandSchema }),
  asyncWrapper(forceCommandController.queueForceCommand as any)
);

// Deliberately unauthenticated — see ForceCommandController.acknowledgeForceCommand's doc
// comment. The one-time ackToken embedded in the push is the authentication.
router.post(
  "/force-commands/ack",
  validateRequest({ body: ackForceCommandSchema }),
  asyncWrapper(forceCommandController.acknowledgeForceCommand as any)
);

// AWS-outage recovery (see orphan-device.registry.ts): agents whose device row isn't in this
// database. Admin-only, read-only.
router.get(
  "/orphan-devices",
  authenticate as any,
  requirePermissions(["device.dev_mode"]) as any,
  asyncWrapper(async (_req: any, res: any) => {
    const orphans = await listOrphanDevices();
    const dealerIds = [...new Set(orphans.map((o) => o.dealerId).filter((id): id is string => !!id))];
    const deviceIds = orphans.map((o) => o.deviceId);
    const [dealers, existing] = await Promise.all([
      prisma.dealer.findMany({ where: { id: { in: dealerIds } }, select: { id: true, name: true, deletedAt: true } }),
      // A soft-deleted (released/revoked) row also yields "not found" at auth — flag those apart.
      prisma.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, deviceCode: true, deletedAt: true } }),
    ]);
    const dealerById = new Map(dealers.map((d) => [d.id, d]));
    const deviceById = new Map(existing.map((d) => [d.id, d]));
    const items = orphans.map((o) => ({
      ...o,
      dealerName: (o.dealerId && dealerById.get(o.dealerId)?.name) || null,
      dealerExistsHere: !!(o.dealerId && dealerById.has(o.dealerId)),
      deletedRowHere: deviceById.get(o.deviceId)?.deviceCode ?? null,
    }));
    ApiResponse.success(res, "Orphan devices", {
      total: items.length,
      verified: items.filter((i) => i.tokenVerified).length,
      missingHere: items.filter((i) => !i.deletedRowHere).length,
      items,
    });
  })
);

export default router;
