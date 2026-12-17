import { config } from "../../config";
import { logger } from "../../config/logger";
import { InternalServerError } from "../../utils/api-errors";

/**
 * Thin HTTP client for the NanoDEP sidecar's proxy API — mirrors nanomdm.client.ts's own
 * "this backend never speaks Apple's wire protocol directly" shape, just for the DEP/ABM side
 * instead of the MDM check-in side. depserver proxies these calls straight through to Apple's
 * real DEP API (see the endpoints' own doc links below); this client only ever talks to
 * depserver, never to Apple directly.
 *
 * Endpoint paths and request/response shapes are taken directly from NanoDEP's own
 * tools/dep-assign-profile.sh (github.com/micromdm/nanodep/blob/main/tools/dep-assign-profile.sh)
 * rather than reconstructed from general docs — in particular the Basic-auth username is
 * "depserver" (NOT "nanodep", easy to typo by analogy with NanoMdmClient's "nanomdm" username).
 */
export class NanoDepClient {
  private authHeader(): string {
    if (!config.nanoDep.apiKey) {
      throw new InternalServerError("NANODEP_API_KEY is not configured — cannot call the NanoDEP sidecar.");
    }
    return "Basic " + Buffer.from(`depserver:${config.nanoDep.apiKey}`).toString("base64");
  }

  private proxyUrl(depEndpoint: string): string {
    if (!config.nanoDep.baseUrl) {
      throw new InternalServerError("NANODEP_BASE_URL is not configured — cannot call the NanoDEP sidecar.");
    }
    if (!config.nanoDep.name) {
      throw new InternalServerError("NANODEP_NAME is not configured — cannot call the NanoDEP sidecar.");
    }
    return `${config.nanoDep.baseUrl.replace(/\/$/, "")}/proxy/${encodeURIComponent(config.nanoDep.name)}${depEndpoint}`;
  }

  /**
   * Assigns one device serial number to our already-defined DEP profile
   * (see https://developer.apple.com/documentation/devicemanagement/assign_a_profile).
   * NANODEP_PROFILE_UUID is the profile_uuid captured once from the one-time
   * `POST /proxy/{name}/profile` definition call (plan step 6, a manual setup action — not
   * something this client ever performs, since it only happens once, org-wide).
   *
   * Apple's response reports per-serial status individually (e.g. "SUCCESS", "NOT_ACCESSIBLE")
   * even for a single-serial request — a device not yet assigned to our MDM server in the
   * ABM/ASM portal, or not present in DEP at all, fails here with a real per-serial reason
   * rather than a generic HTTP error, so that's surfaced rather than swallowed.
   */
  async assignSerialToProfile(serialNumber: string): Promise<{ status: string }> {
    if (!config.nanoDep.profileUuid) {
      throw new InternalServerError(
        "NANODEP_PROFILE_UUID is not configured — the DEP profile must be defined once via " +
          "the dep-define-profile.sh tool before any device can be assigned to it."
      );
    }

    const url = this.proxyUrl("/profile/devices");
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: this.authHeader(),
        "Content-Type": "application/json;charset=UTF8",
      },
      body: JSON.stringify({ profile_uuid: config.nanoDep.profileUuid, devices: [serialNumber] }),
    });

    const bodyText = await response.text();

    if (!response.ok) {
      logger.error({ serialNumber, status: response.status, body: bodyText }, "[NanoDepClient] assignSerialToProfile failed");
      throw new InternalServerError(`NanoDEP rejected the profile assignment (HTTP ${response.status}): ${bodyText}`);
    }

    let parsed: any;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      throw new InternalServerError(`NanoDEP returned a non-JSON response for profile assignment: ${bodyText}`);
    }

    // Response shape per Apple's Assign a Profile spec: { devices: { "<serial>": "SUCCESS" | ... } }
    const status = parsed?.devices?.[serialNumber];
    if (!status) {
      throw new InternalServerError(`NanoDEP response did not include a status for serial ${serialNumber}: ${bodyText}`);
    }
    if (status !== "SUCCESS") {
      throw new InternalServerError(`Apple DEP rejected assigning serial ${serialNumber} to our profile: ${status}`);
    }

    return { status };
  }
}

export const nanoDepClient = new NanoDepClient();
