import { config } from "../../config";
import { logger } from "../../config/logger";
import { InternalServerError } from "../../utils/api-errors";

/**
 * Thin HTTP client for the NanoMDM sidecar's own API — this backend never implements the
 * Apple MDM wire protocol itself, it only asks NanoMDM to do so. See Decision 1/2 in the iOS
 * MDM phase plan for why NanoMDM was adopted rather than built.
 */
export class NanoMdmClient {
  private authHeader(): string {
    if (!config.appleMdm.nanomdmApiKey) {
      throw new InternalServerError("NANOMDM_API_KEY is not configured — cannot call the NanoMDM sidecar.");
    }
    // NanoMDM's API auth is HTTP Basic with a fixed "nanomdm" username and the configured key
    // as the password (see nanomdm/docs/quickstart.md).
    return "Basic " + Buffer.from(`nanomdm:${config.appleMdm.nanomdmApiKey}`).toString("base64");
  }

  private baseUrl(): string {
    if (!config.appleMdm.nanomdmBaseUrl) {
      throw new InternalServerError("NANOMDM_BASE_URL is not configured — cannot call the NanoMDM sidecar.");
    }
    return config.appleMdm.nanomdmBaseUrl.replace(/\/$/, "");
  }

  /**
   * PUTs a raw MDM command plist to NanoMDM's enqueue endpoint for one enrollment (our
   * Device.udid). NanoMDM durably queues it and sends the APNs wake push itself — this call
   * returning success only means "NanoMDM accepted and queued it," not that the device has
   * received or executed it; that confirmation comes later via the webhook.
   */
  async enqueueCommand(udid: string, commandPlistXml: string): Promise<{ commandUuid: string | null }> {
    const url = `${this.baseUrl()}/v1/enqueue/${encodeURIComponent(udid)}`;

    const response = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: this.authHeader(),
        "Content-Type": "application/xml",
      },
      body: commandPlistXml,
    });

    const bodyText = await response.text();

    if (!response.ok) {
      logger.error({ udid, status: response.status, body: bodyText }, "[NanoMdmClient] enqueueCommand failed");
      throw new InternalServerError(`NanoMDM rejected the command enqueue (HTTP ${response.status}): ${bodyText}`);
    }

    let commandUuid: string | null = null;
    try {
      const parsed = JSON.parse(bodyText);
      // NanoMDM's enqueue response is keyed by UDID; the value carries command_uuid/status per
      // https://github.com/micromdm/nanomdm/blob/main/docs/quickstart.md.
      commandUuid = parsed?.[udid]?.command_uuid ?? parsed?.command_uuid ?? null;
    } catch {
      // Non-JSON response body — not fatal, we already control CommandUUID ourselves (see
      // mdm-command-plist.builder.ts), so this is only used for logging/diagnostics.
      logger.debug({ udid, body: bodyText }, "[NanoMdmClient] enqueueCommand response was not JSON");
    }

    return { commandUuid };
  }
}

export const nanoMdmClient = new NanoMdmClient();
