import admin from "firebase-admin";
import { config } from "../../config";

let app: admin.app.App | null = null;

/** Lazily initialized — mirrors android-management.config.ts's deferred-init pattern, since
 * this module may be touched before config.firebase.adminKeyFile is guaranteed to be set. */
export function getFirebaseApp(): admin.app.App {
  if (app) return app;

  if (!config.firebase.adminKeyFile) {
    throw new Error("FIREBASE_ADMIN_KEY_FILE is not set");
  }

  app = admin.initializeApp({
    credential: admin.credential.cert(config.firebase.adminKeyFile),
  });
  return app;
}

/** Drops the cached app so the next getFirebaseApp() call re-initializes from scratch. The
 * Admin SDK caches an OAuth2 token internally on the credential for the app's lifetime — if a
 * refresh silently breaks (network blip, clock skew) every send fails until the process
 * restarts. Called after a failed send so the service self-heals without a manual redeploy. */
export async function resetFirebaseApp(): Promise<void> {
  if (app) {
    await app.delete().catch(() => {});
    app = null;
  }
}
