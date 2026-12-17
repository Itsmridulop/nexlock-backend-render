/**
 * Free dealer-typed text (Device.brandName, not a controlled catalog) — matched
 * case-insensitively on substring since dealers type brand names inconsistently ("Redmi",
 * "redmi note", "POCO", etc). MIUI/HyperOS blocks QR-based Device Owner provisioning for our own
 * agent on these two sub-brands specifically, confirmed against real dealer devices — they run a
 * separately-versioned agent build (see agent-release-redmi.config.ts) obtained via a TestDPC
 * bootstrap + ownership-transfer flow rather than direct provisioning. Shared between
 * CurrentMdmProvider (QR generation) and MdmService (heartbeat self-update) so both agree on
 * which devices are on that track.
 */
export function isRedmiOrPoco(brandName: string | null | undefined): boolean {
  if (!brandName) return false;
  const normalized = brandName.toLowerCase();
  return normalized.includes("redmi") || normalized.includes("poco");
}
