import { config } from "../../config";

/**
 * Separately-versioned nexlock-agent build for Redmi/Poco devices only — see
 * AGENT_APK_REDMI_* doc comment in config/env.ts for why this is independent from
 * agent-release.config.ts rather than sharing it.
 */
export const agentReleaseRedmiConfig = {
  apkDownloadUrl: config.agentReleaseRedmi.apkDownloadUrl,
  signatureChecksum: config.agentReleaseRedmi.signatureChecksum,
  version: config.agentReleaseRedmi.version,
};

export function isAgentReleaseRedmiConfigured(): boolean {
  return Boolean(agentReleaseRedmiConfig.apkDownloadUrl && agentReleaseRedmiConfig.signatureChecksum);
}
