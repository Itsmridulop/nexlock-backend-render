import { getFirebaseApp, resetFirebaseApp } from "./firebase.config";
import { logger } from "../../config/logger";

export class FirebaseService {
  /**
   * Wakes a specific Agent so it re-polls for pending commands immediately, instead of
   * waiting for its periodic background check. Data-only (no visible notification) — the
   * Agent reacts to any push by re-fetching from the authenticated REST API as the source
   * of truth, rather than trusting anything in the push payload itself.
   *
   * Fails soft: a push failure never blocks command queuing — the command is already
   * persisted in DeviceCommand and will still be picked up by the Agent's own periodic poll.
   */
  async wakeDeviceForCommands(fcmToken: string | null | undefined, deviceId: string): Promise<void> {
    if (!fcmToken) return;

    try {
      const app = getFirebaseApp();
      await app.messaging().send({
        token: fcmToken,
        data: {
          type: "COMMAND_AVAILABLE",
          deviceId,
        },
        android: {
          priority: "high",
        },
      });
    } catch (err: any) {
      logger.warn(
        { code: err?.code, message: err?.message, deviceId },
        "[FirebaseService] Failed to send FCM wake push"
      );
      await resetFirebaseApp();
    }
  }

  /**
   * Emergency remediation push — bypasses the normal DeviceCommand pipeline entirely (that
   * requires the device's own JWT to fetch/ack, which is exactly what's dead for a device this
   * is meant to reach). The device executes locally on receipt and confirms by echoing ackToken
   * back to an unauthenticated endpoint; the token itself is the authentication, since it's
   * generated fresh here and never depends on the device's own broken credential. See
   * ForceCommand's schema comment for the full incident this exists for.
   */
  async sendForceCommand(
    fcmToken: string | null | undefined,
    deviceId: string,
    commandType: "FORCE_LOCK" | "FORCE_UNLOCK" | "FORCE_RELEASE" | "FORCE_REENROLL",
    ackToken: string
  ): Promise<boolean> {
    if (!fcmToken) return false;

    try {
      const app = getFirebaseApp();
      await app.messaging().send({
        token: fcmToken,
        data: {
          type: commandType,
          deviceId,
          ackToken,
        },
        android: {
          priority: "high",
        },
      });
      return true;
    } catch (err: any) {
      logger.warn(
        { code: err?.code, message: err?.message, deviceId, commandType },
        "[FirebaseService] Failed to send force command push"
      );
      await resetFirebaseApp();
      return false;
    }
  }

  /**
   * Dealer-initiated payment reminder, shown as a real, user-visible notification on the
   * customer's own financed device (via the Agent app's FcmService). Data-only (not FCM's
   * "notification" payload) so display is fully controlled by the Agent and delivery is
   * consistent whether it's foregrounded or not — same reasoning as wakeDeviceForCommands.
   *
   * Unlike the command-wake push, there's no independent fallback path if this fails (no
   * DeviceCommand queued, nothing else will pick it up), so the caller is told whether it
   * actually sent rather than this failing silently.
   */
  async sendPaymentReminder(fcmToken: string | null | undefined, deviceId: string): Promise<boolean> {
    if (!fcmToken) return false;

    try {
      const app = getFirebaseApp();
      await app.messaging().send({
        token: fcmToken,
        data: {
          type: "PAYMENT_REMINDER",
          deviceId,
          title: "Payment Reminder — NexLock",
          body: "Your EMI payment is due. Please pay within the grace period to avoid your device being locked.",
        },
        android: {
          priority: "high",
        },
      });
      return true;
    } catch (err: any) {
      logger.warn(
        { code: err?.code, message: err?.message, deviceId },
        "[FirebaseService] Failed to send payment reminder push"
      );
      await resetFirebaseApp();
      return false;
    }
  }

  /**
   * Pushes a Super Admin-composed broadcast (see NotificationService#broadcast) to dealer
   * staff. Unlike the Agent-facing methods above, this uses FCM's real `notification` payload
   * (not data-only) — the dealer app has no custom background message handler/display logic of
   * its own, so this relies entirely on the OS auto-displaying it in the system tray, which only
   * `notification` payloads do when the app isn't in the foreground. Batches via
   * sendEachForMulticast rather than one send() per token — a broadcast can realistically target
   * hundreds of staff at once. Best-effort per the broadcast as a whole: the in-app Notification
   * rows are the source of truth and already committed by the time this runs, so a partial or
   * total push failure here is logged, not thrown.
   */
  async sendDealerBroadcast(fcmTokens: string[], title: string, body: string): Promise<{ successCount: number; failureCount: number }> {
    if (fcmTokens.length === 0) return { successCount: 0, failureCount: 0 };

    try {
      const app = getFirebaseApp();
      const result = await app.messaging().sendEachForMulticast({
        tokens: fcmTokens,
        notification: { title, body },
        android: { priority: "high" },
      });
      if (result.failureCount > 0) {
        logger.warn(
          { successCount: result.successCount, failureCount: result.failureCount },
          "[FirebaseService] Some dealer broadcast pushes failed (likely stale/unregistered tokens)"
        );
      }
      return { successCount: result.successCount, failureCount: result.failureCount };
    } catch (err: any) {
      logger.warn({ code: err?.code, message: err?.message }, "[FirebaseService] Failed to send dealer broadcast push");
      await resetFirebaseApp();
      return { successCount: 0, failureCount: fcmTokens.length };
    }
  }
}

export const firebaseService = new FirebaseService();
