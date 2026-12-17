import { config } from "../../config";
import { logger } from "../../config/logger";
import { InternalServerError } from "../../utils/api-errors";

/**
 * Client for Apple's classic VPP (Volume Purchase Program) License Management API — a
 * completely separate integration from NanoDEP/NanoMDM, talked to directly at
 * vpp.itunes.apple.com. Confirmed nanodep only proxies mdmenrollment.apple.com (the DEP API);
 * VPP has never been part of that sidecar's scope.
 *
 * Request/response shapes here are taken directly from micromdm's own VPP client
 * (github.com/micromdm/micromdm/tree/main/vpp — client.go, vppserviceconfigsrv.go,
 * getvppassetssrv.go, managevpplicensesbyadamidsrv.go), a real, currently-maintained
 * implementation, rather than reconstructed from Apple's own JS-rendered developer docs (which
 * don't expose their request/response schemas to a plain fetch). Three-step dance, all POSTs
 * with the sToken embedded in the JSON body (never an Authorization header — this API predates
 * that convention):
 *
 * 1. GET the base VPPServiceConfigSrv URL — returns the actual operation URLs for everything
 *    else (a service-discovery pattern, not a fixed set of paths).
 * 2. POST GetVPPAssetsSrvURL with {sToken} — returns every VPP asset this token's account has,
 *    each with its own pricingParam. Find the one matching our app's adamId.
 * 3. POST ManageVPPLicensesByAdamIdSrvURL with {sToken, adamIdStr, pricingParam,
 *    associateSerialNumbers: [serial]} — the actual assignment. Response reports success/failure
 *    per serial individually, same pattern as NanoDepClient's DEP profile assignment.
 */

const VPP_BASE_URL = "https://vpp.itunes.apple.com/WebObjects/MZFinance.woa/wa/VPPServiceConfigSrv";

interface VppServiceConfig {
  getVPPAssetsSrvUrl: string;
  manageVPPLicensesByAdamIdSrvUrl: string;
}

interface VppAsset {
  adamIdStr: string;
  pricingParam: string;
  deviceAssignable: boolean;
}

interface VppAssociation {
  serialNumber: string;
  errorMessage?: string;
  errorNumber?: number;
  licenseIdStr?: string;
}

export class VppClient {
  private sToken(): string {
    if (!config.vpp.sToken) {
      throw new InternalServerError("VPP_S_TOKEN is not configured — cannot call Apple's VPP API.");
    }
    return config.vpp.sToken;
  }

  private async postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=UTF8", Accept: "application/json;charset=UTF8" },
      body: JSON.stringify(body),
    });
    const bodyText = await response.text();
    if (!response.ok) {
      throw new InternalServerError(`VPP API request to ${url} failed (HTTP ${response.status}): ${bodyText}`);
    }
    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new InternalServerError(`VPP API returned a non-JSON response from ${url}: ${bodyText}`);
    }
  }

  private async getServiceConfig(): Promise<VppServiceConfig> {
    const response = await fetch(VPP_BASE_URL, {
      method: "GET",
      headers: { Accept: "application/json;charset=UTF8" },
    });
    const bodyText = await response.text();
    if (!response.ok) {
      throw new InternalServerError(`VPPServiceConfigSrv request failed (HTTP ${response.status}): ${bodyText}`);
    }
    return JSON.parse(bodyText) as VppServiceConfig;
  }

  private async getPricingParam(assetsUrl: string, adamId: string): Promise<string> {
    const response = await this.postJson<{ assets: VppAsset[] }>(assetsUrl, { sToken: this.sToken() });
    const asset = response.assets?.find((a) => a.adamIdStr === adamId);
    if (!asset) {
      throw new InternalServerError(
        `No VPP asset found for adamId ${adamId} — confirm IOS_LOCKSCREEN_APP_ADAM_ID matches ` +
          "the Custom App's Apple ID and that VPP licenses have actually been obtained for it in ABM."
      );
    }
    if (!asset.deviceAssignable) {
      throw new InternalServerError(`VPP asset ${adamId} is not device-assignable — check the license assignment mode in ABM.`);
    }
    return asset.pricingParam;
  }

  /**
   * Associates one device serial number with the lock-screen app's VPP license, so a subsequent
   * InstallApplication command (Options.PurchaseMethod: 1) can succeed without any Apple ID or
   * App Store login on the device itself. Idempotent in practice — re-associating an
   * already-licensed serial is a normal Apple-side no-op, not an error.
   */
  async assignAppToSerial(serialNumber: string): Promise<{ status: "SUCCESS"; licenseId?: string }> {
    if (!config.vpp.lockscreenAppAdamId) {
      throw new InternalServerError("IOS_LOCKSCREEN_APP_ADAM_ID is not configured — cannot assign a VPP license.");
    }

    const serviceConfig = await this.getServiceConfig();
    const pricingParam = await this.getPricingParam(serviceConfig.getVPPAssetsSrvUrl, config.vpp.lockscreenAppAdamId);

    const response = await this.postJson<{ associations: VppAssociation[] }>(serviceConfig.manageVPPLicensesByAdamIdSrvUrl, {
      sToken: this.sToken(),
      adamIdStr: config.vpp.lockscreenAppAdamId,
      pricingParam,
      associateSerialNumbers: [serialNumber],
    });

    const association = response.associations?.find((a) => a.serialNumber === serialNumber);
    if (!association) {
      throw new InternalServerError(`VPP response did not include a result for serial ${serialNumber}.`);
    }
    if (association.errorMessage) {
      throw new InternalServerError(`Apple VPP rejected assigning a license to serial ${serialNumber}: ${association.errorMessage}`);
    }

    logger.info({ serialNumber, licenseId: association.licenseIdStr }, "[VppClient] Assigned VPP license");
    return { status: "SUCCESS", licenseId: association.licenseIdStr };
  }
}

export const vppClient = new VppClient();
