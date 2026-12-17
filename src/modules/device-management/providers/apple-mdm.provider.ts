import { randomUUID } from "node:crypto";
import plist from "plist";
import { config } from "../../../config";
import { logger } from "../../../config/logger";
import { InternalServerError } from "../../../utils/api-errors";
import {
  DeviceManagementProvider,
  DevicePolicyState,
  EnrollmentPayload,
  GenerateEnrollmentParams,
  ProvisioningStatus,
} from "../device-management.types";

/**
 * The iOS equivalent of CurrentMdmProvider (Android) — mechanism-proof only, no ABM/DEP. This
 * provider builds a manually-installed .mobileconfig (SCEP + MDM payloads), the standard
 * BYOD/profile enrollment path. The actual MDM protocol (check-in, APNs push, command
 * delivery) is handled entirely by the NanoMDM sidecar service, not by this process — see
 * src/modules/mdm-ios/nanomdm.client.ts. This file only ever produces the enrollment profile;
 * it never talks to the device or to NanoMDM directly.
 *
 * Structure below closely mirrors NanoMDM's own reference profile
 * (github.com/micromdm/nanomdm/blob/main/docs/enroll.mobileconfig) rather than being
 * reconstructed from general Apple documentation — plist key names here (including the
 * space-containing "Key Type"/"Key Usage" inside the SCEP payload) are exact, easy-to-typo
 * protocol details, not stylistic choices.
 */
/**
 * The outer Configuration profile's own PayloadIdentifier — deliberately a constant, not scoped
 * by deviceId or a random UUID the way the SCEP/MDM payload identifiers still are. A profile
 * identifier only needs to be unique *within one device's installed profiles*, not globally
 * across devices, so there's no reason for this one to vary — and RELEASE_DEVICE's RemoveProfile
 * command (mdm-command-plist.builder.ts) needs a stable, known-in-advance identifier to target.
 * Before this, the manual flow used `com.nexlock.mdm.profile.${deviceId}` and the DEP flow used
 * a random UUID thrown away after the one-time response — neither was ever retrievable later,
 * so there was no way to build a correct RemoveProfile for the enrollment profile itself.
 */
const ENROLLMENT_PROFILE_IDENTIFIER = "com.nexlock.mdm.enrollment-profile";

export class AppleMdmProvider implements DeviceManagementProvider {
  /**
   * Shared SCEP+MDM profile structure for both the manual (session-based) and DEP
   * (serial-matched) enrollment flows — the two differ only in what identifies the enrollment
   * attempt (a known deviceId vs. nothing at all) and in a couple of DEP-only top-level keys
   * (is_supervised/is_mdm_removable don't apply to a plain Configuration profile, they're set
   * by the separate DEP profile *definition*, not this .mobileconfig — see
   * generateDepEnrollmentPayload's doc comment). Pulled out so a change to the SCEP/MDM payload
   * shape (a protocol detail, easy to typo) only ever needs to happen in one place.
   */
  private buildMobileConfigXml(identityCn: string, payloadKeyPrefix: string): string {
    const { nanomdmBaseUrl, apnsTopic, mdmPublicUrl,scepUrl, scepChallengePassword } = config.appleMdm;

    if (!nanomdmBaseUrl ||!mdmPublicUrl || !apnsTopic || !scepUrl || !scepChallengePassword) {
      throw new InternalServerError(
        "Cannot generate an iOS enrollment profile: NANOMDM_BASE_URL, MDM_APNS_TOPIC, " +
          "SCEP_URL and SCEP_CHALLENGE_PASSWORD must all be configured. The NanoMDM/scep " +
          "sidecars must be running and reachable (via a public HTTPS tunnel for real-device " +
          "testing) before an enrollment profile can be issued."
      );
    }

    const scepPayloadUuid = randomUUID();
    const mdmPayloadUuid = randomUUID();
    const profileUuid = randomUUID();

    const profile = {
      PayloadContent: [
        {
          PayloadContent: {
            URL: scepUrl,
            "Key Type": "RSA",
            "Key Usage": 5, // digital signature (1) + key encipherment (4) — matches NanoMDM's own reference profile
            Keysize: 2048,
            Challenge: scepChallengePassword,
            Subject: [[["CN", identityCn]]],
          },
          PayloadIdentifier: `com.nexlock.mdm.scep.${payloadKeyPrefix}`,
          PayloadType: "com.apple.security.scep",
          PayloadUUID: scepPayloadUuid,
          PayloadVersion: 1,
          PayloadDisplayName: "NexLock Device Identity Certificate",
        },
        {
          AccessRights: 8191, // full documented MDM v1 access-right bitmask — see NanoMDM reference profile
          CheckOutWhenRemoved: true,
          IdentityCertificateUUID: scepPayloadUuid,
          PayloadIdentifier: `com.nexlock.mdm.${payloadKeyPrefix}`,
          PayloadType: "com.apple.mdm",
          PayloadUUID: mdmPayloadUuid,
          PayloadVersion: 1,
          ServerCapabilities: ["com.apple.mdm.per-user-connections", "com.apple.mdm.bootstraptoken", "com.apple.mdm.token"],
          ServerURL: `${mdmPublicUrl || nanomdmBaseUrl}/mdm`,
          SignMessage: true,
          Topic: apnsTopic,
        },
      ],
      PayloadDisplayName: "NexLock MDM Enrollment",
      PayloadIdentifier: ENROLLMENT_PROFILE_IDENTIFIER,
      PayloadOrganization: "Nexus Digital",
      PayloadType: "Configuration",
      PayloadUUID: profileUuid,
      PayloadVersion: 1,
      // No PayloadRemovalDisallowed here — confirmed on real hardware ("a profile containing an
      // MDM payload must be removable") that iOS unconditionally rejects installing a manually
      // enrolled profile carrying com.apple.mdm if it's marked non-removable, even paired with
      // PayloadRemovalPassword. This is a hard OS rule, not a bug to work around: a
      // manually-installed (non-DEP) MDM enrollment profile is ALWAYS user-removable by design.
      // Only genuine ADE/DEP enrollment (real zero-touch ABM) can ever make the enrollment
      // profile itself non-removable — and only via the separate DEP profile definition's own
      // is_mdm_removable:false key (not anything in this .mobileconfig), and only after a
      // 30-day provisional period. allowAppRemoval (APPLY_RESTRICTIONS) still protects the
      // lock-screen app specifically for as long as this profile remains installed either way.
    };

    // Cast: the two PayloadContent array elements have genuinely different shapes (SCEP vs MDM
    // payload dicts), which plist's PlistValue type isn't set up to express as a union — this
    // is a type-system limitation, not an indication the structure itself is wrong.
    return plist.build(profile as any);
  }

  async generateEnrollmentPayload(params: GenerateEnrollmentParams): Promise<EnrollmentPayload> {
    // The real UDID is deliberately NOT required up front — it turns out not to be readable
    // from iOS Settings at all (only Serial/IMEI are), and getting it any other way requires
    // exactly the USB/Finder/Xcode connection this profile-based flow exists to avoid needing.
    // The SCEP payload's Subject just needs *some* identifying CN, not the real UDID — scep
    // doesn't validate it matches the enrolling device. The actual UDID is learned later, for
    // free, from NanoMDM's TokenUpdate webhook event (see
    // mdm-ios.webhook.service.ts#handleTokenUpdate), which is the only point in the whole
    // protocol Apple actually tells us the device's real UDID.
    // 24 hours — NOT the Android QR's 30-minute TTL. Android enrollment is one QR scan at the
    // counter, finished in seconds; iOS's manual profile install is several steps (Safari
    // download -> Settings -> General -> VPN & Device Management -> Install -> passcode ->
    // confirm the warning screen), often done later/at home rather than in the shop. A 30-minute
    // window (confirmed live on DEV-2026-000667/DEV-2026-000828, both already dead within a day)
    // silently expired before the customer finished, and nothing ever told the dealer why the
    // device stayed stuck on "In Stock" — the device simply never reaches the TokenUpdate
    // webhook that would flip it to "Assigned", since the link was already dead by then.
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    // Deliberately NOT params.deviceId alone — scep's depot refuses to re-issue a certificate
    // for a Subject DN it's already signed once (confirmed on real hardware: "DN /CN=<deviceId>
    // already exists"). A device legitimately re-enrolls more than once over its life (a
    // released device reassigned to a new loan, a factory-reset retest), so the SCEP identity
    // must be unique per enrollment ATTEMPT, not stable per device. Keeping deviceId as a
    // prefix only for human traceability in scep's own logs.
    const scepSubjectCn = `${params.deviceId}.${randomUUID()}`;

    return {
      type: "IOS_MOBILECONFIG",
      mobileConfigXml: this.buildMobileConfigXml(scepSubjectCn, params.deviceId),
      expiresAt,
    };
  }

  /**
   * The DEP/zero-touch counterpart to generateEnrollmentPayload — same SCEP+MDM structure, but
   * with no pre-known deviceId: Apple's Setup Assistant fetches this URL generically for
   * *any* device assigned to our DEP profile, there's no per-device session to key off. Every
   * call mints a fresh, anonymous identity (a random UUID standing in for what deviceId played
   * above); the enrolling device is matched to its real NexLock Device row afterwards, by
   * serial number, from the Authenticate check-in event
   * (mdm-ios.webhook.service.ts#handleAuthenticate) — not from anything in this profile itself.
   * This endpoint is otherwise stateless: it doesn't create an EnrollmentSession or touch any
   * Device row, unlike the manual flow's createEnrollmentSession.
   */
  async generateDepEnrollmentPayload(): Promise<EnrollmentPayload> {
    const anonymousId = randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    return {
      type: "IOS_MOBILECONFIG",
      mobileConfigXml: this.buildMobileConfigXml(anonymousId, anonymousId),
      expiresAt,
    };
  }

  async syncDevicePolicy(tenantId: string, deviceId: string, desiredState: DevicePolicyState): Promise<void> {
    // No server-to-device policy push exists in the standard MDM protocol either (same
    // reasoning as CurrentMdmProvider) — restrictions this phase cares about (lock/unlock) are
    // driven entirely by the DeviceCommand pipeline via NanoMDM's command queue, not a
    // provider-level policy API. Declarative Device Management (a real push-policy mechanism)
    // is out of scope for this phase.
    logger.debug(
      { tenantId, deviceId, desiredState },
      "[AppleMdmProvider] syncDevicePolicy — no-op, iOS restriction application happens via MDM commands, not a policy push"
    );
  }

  async getProvisioningStatus(tenantId: string, deviceId: string): Promise<ProvisioningStatus> {
    // Not implemented in this phase — mirrors CurrentMdmProvider's own placeholder for the
    // same method. Real status would mean querying NanoMDM's storage for this UDID's last
    // check-in; unnecessary to prove the LOCK/UNLOCK mechanism itself.
    return { isManaged: false, ownerMode: "NONE", lastCheckIn: null };
  }

  async releaseDevice(tenantId: string, deviceId: string): Promise<void> {
    // Nothing to release at this provider-level policy method — same as CurrentMdmProvider's
    // own no-op. RELEASE_DEVICE is now real for iOS (RemoveProfile targeting
    // ENROLLMENT_PROFILE_IDENTIFIER, full unenrollment), but delivery happens entirely through
    // the DeviceCommand pipeline (mdm-command-plist.builder.ts, dispatched via
    // CommandService/iosCommandService), not from this method.
    logger.debug({ tenantId, deviceId }, "[AppleMdmProvider] releaseDevice no-op — actual unenrollment happens via the DeviceCommand pipeline");
  }
}
