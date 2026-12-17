export const DEVICE_STATUSES = [
  "In Stock",
  "Reserved",
  "Assigned",
  "Ready For Enrollment",
  "Enrolled",
  "Active",
  "EMI Locked",
  "Temporarily Unlocked",
  "Released",
  "Returned",
  "Lost",
  "Damaged"
] as const;

export type DeviceStatus = typeof DEVICE_STATUSES[number];

export const VALID_TRANSITIONS: Record<DeviceStatus, DeviceStatus[]> = {
  "In Stock": ["Reserved", "Assigned", "Ready For Enrollment", "Damaged", "Lost"],
  "Reserved": ["In Stock", "Assigned", "Ready For Enrollment"],
  "Assigned": ["Ready For Enrollment", "Returned", "Damaged", "Lost"],
  "Ready For Enrollment": ["Enrolled", "Returned", "Damaged", "Lost"],
  "Enrolled": ["Active", "EMI Locked", "Temporarily Unlocked", "Released", "Returned", "Damaged", "Lost"],
  "Active": ["EMI Locked", "Temporarily Unlocked", "Released", "Returned", "Damaged", "Lost"],
  "EMI Locked": ["Active", "Temporarily Unlocked", "Released", "Returned", "Damaged", "Lost"],
  "Temporarily Unlocked": ["Active", "EMI Locked", "Released", "Returned", "Damaged", "Lost"],
  "Released": ["In Stock", "Returned", "Damaged", "Lost"],
  "Returned": ["In Stock", "Damaged", "Lost"],
  "Lost": ["In Stock", "Returned", "Damaged"],
  "Damaged": ["In Stock", "Returned", "Lost"]
};

export function isValidTransition(current: DeviceStatus, target: DeviceStatus): boolean {
  const allowed = VALID_TRANSITIONS[current];
  return allowed ? allowed.includes(target) : false;
}
