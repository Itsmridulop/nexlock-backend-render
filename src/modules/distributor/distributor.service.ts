import { prisma } from "../../config/db";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "../../utils/api-errors";
import { DealerCodeService } from "../dealer/dealer-code.service";
import { DEALER_ADMIN_STAFF_PERMISSIONS } from "../dealer-staff/dealer-staff.constants";
import bcrypt from "bcryptjs";

// What Dev Marketing (today's only distributor) charges its OWN connectors per device, set by
// the distributor themselves — unrelated to what NexLock charges the distributor
// (Dealer.androidEnrollmentLimit/iosEnrollmentLimit's own ₹150/₹250 pricing). Flat per-tenant
// constant for now since there's one distributor and one rate; if a second distributor ever
// needs its own rate this is the one place to turn it into a per-dealer column.
const CONNECTOR_BILLING_RATE_ANDROID = 99;
const CONNECTOR_BILLING_RATE_IOS = 350;

const QUOTA_ENROLLED_FILTER = { OR: [{ enrollmentStatus: "ENROLLED" }, { status: "Released" }, { enrolledAt: { not: null } }] };

/**
 * Everything a distributor does with their own quota pool — see Dealer.isDistributor /
 * Dealer.connectors in schema.prisma. A distributor's androidEnrollmentLimit/iosEnrollmentLimit
 * (the same fields every dealer has) IS their total pool; connector dealers are ordinary Dealer
 * rows with distributorId set, and their own androidEnrollmentLimit/iosEnrollmentLimit IS what
 * was allocated to them. No separate "used"/"allocated" counters exist anywhere — everything here
 * is computed live, matching how DeviceService.getDealerUsage already works.
 */
export class DistributorService {
  /**
   * "Used" per connector, correctly time-bounded for one flagged excludeFromDistributorQuota
   * (a dealer linked in after already operating independently — see
   * Dealer.distributorLinkedAt): a device it enrolled BEFORE joining doesn't count (that
   * history is its own, not this distributor's), but one it enrolls AFTER joining is real new
   * usage and must count same as any other connector's. Getting this wrong is exactly what
   * caused getPoolState/listConnectors to disagree with getBilling (which already did this
   * correctly) — those two used to zero out a flagged connector's usage unconditionally,
   * silently dropping any device it enrolled after linking instead of only the ones from
   * before. Raw rows, not a groupBy, for the same reason getBilling isn't one: the floor is
   * per-dealer, not a single shared value a WHERE clause can express.
   */
  private async getConnectorUsage(
    tenantId: string,
    connectors: { id: string; distributorLinkedAt: Date | null }[]
  ): Promise<Map<string, { android: number; ios: number }>> {
    const linkedAtByDealer = new Map(connectors.map((c) => [c.id, c.distributorLinkedAt]));
    const usedByDealer = new Map<string, { android: number; ios: number }>();
    if (connectors.length === 0) return usedByDealer;

    const devices = await prisma.device.findMany({
      where: { tenantId, dealerId: { in: connectors.map((c) => c.id) }, deletedAt: null, ...QUOTA_ENROLLED_FILTER },
      select: { dealerId: true, platform: true, enrolledAt: true },
    });

    for (const row of devices) {
      if (!row.dealerId) continue;
      const linkedAt = linkedAtByDealer.get(row.dealerId);
      if (linkedAt && row.enrolledAt && row.enrolledAt < linkedAt) continue;
      const entry = usedByDealer.get(row.dealerId) ?? { android: 0, ios: 0 };
      if (row.platform === "ANDROID") entry.android += 1;
      else if (row.platform === "IOS") entry.ios += 1;
      usedByDealer.set(row.dealerId, entry);
    }
    return usedByDealer;
  }

  private async getPoolState(tenantId: string, distributorId: string) {
    const distributor = await prisma.dealer.findFirst({
      where: { id: distributorId, tenantId, deletedAt: null },
    });
    if (!distributor) throw new NotFoundException("Dealer not found.");
    if (!distributor.isDistributor) throw new ForbiddenException("This dealer is not a distributor.");

    // A connector flagged excludeFromDistributorQuota (linked to this distributor after already
    // operating independently) contributes 0 to "allocated" below — its pre-existing quota is
    // its own, not something this distributor handed out. "Used by connectors" is NOT filtered
    // the same way — see getConnectorUsage — a flagged connector's usage from BEFORE it joined
    // is excluded there, per-device, but anything it enrolls after joining still counts.
    const [connectors, ownAndroidUsed, ownIosUsed, allocated] = await Promise.all([
      prisma.dealer.findMany({
        where: { distributorId, deletedAt: null },
        select: { id: true, distributorLinkedAt: true },
      }),
      prisma.device.count({
        where: { tenantId, dealerId: distributorId, platform: "ANDROID", ...QUOTA_ENROLLED_FILTER, deletedAt: null },
      }),
      prisma.device.count({
        where: { tenantId, dealerId: distributorId, platform: "IOS", ...QUOTA_ENROLLED_FILTER, deletedAt: null },
      }),
      prisma.dealer.aggregate({
        where: { distributorId, deletedAt: null, excludeFromDistributorQuota: false },
        _sum: { androidEnrollmentLimit: true, iosEnrollmentLimit: true },
      }),
    ]);

    const usedByConnectorsPerDealer = await this.getConnectorUsage(tenantId, connectors);
    const allocatedAndroid = allocated._sum.androidEnrollmentLimit ?? 0;
    const allocatedIos = allocated._sum.iosEnrollmentLimit ?? 0;
    let usedByConnectorsAndroid = 0;
    let usedByConnectorsIos = 0;
    for (const usage of usedByConnectorsPerDealer.values()) {
      usedByConnectorsAndroid += usage.android;
      usedByConnectorsIos += usage.ios;
    }

    return {
      distributor,
      android: {
        pool: distributor.androidEnrollmentLimit,
        ownUsed: ownAndroidUsed,
        allocatedToConnectors: allocatedAndroid,
        usedByConnectors: usedByConnectorsAndroid,
        remaining: distributor.androidEnrollmentLimit - ownAndroidUsed - allocatedAndroid,
      },
      ios: {
        pool: distributor.iosEnrollmentLimit,
        ownUsed: ownIosUsed,
        allocatedToConnectors: allocatedIos,
        usedByConnectors: usedByConnectorsIos,
        remaining: distributor.iosEnrollmentLimit - ownIosUsed - allocatedIos,
      },
    };
  }

  async getSummary(tenantId: string, distributorId: string) {
    const { distributor, android, ios } = await this.getPoolState(tenantId, distributorId);
    return {
      id: distributor.id,
      name: distributor.name,
      code: distributor.code,
      android,
      ios,
    };
  }

  async listConnectors(tenantId: string, distributorId: string) {
    const connectors = await prisma.dealer.findMany({
      where: { tenantId, distributorId, deletedAt: null },
      select: {
        id: true,
        code: true,
        name: true,
        contact: true,
        email: true,
        phone: true,
        city: true,
        state: true,
        androidEnrollmentLimit: true,
        iosEnrollmentLimit: true,
        excludeFromDistributorQuota: true,
        distributorLinkedAt: true,
        status: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    if (connectors.length === 0) return connectors;

    // Per-connector, time-bounded — see getConnectorUsage. A flagged connector's usage from
    // BEFORE it joined this distributor is excluded; anything it's enrolled since joining
    // still counts, same as any other connector.
    const usedByDealer = await this.getConnectorUsage(tenantId, connectors);

    // A connector flagged excludeFromDistributorQuota keeps its real limit everywhere else
    // (device inventory, dealer app) but shows 0 here for allocated quota — its quota predates
    // this distributor link and isn't something the distributor assigned. Lifted once the admin
    // assigns this connector fresh quota from the distributor.
    return connectors.map((c) => ({
      ...c,
      androidEnrollmentLimit: c.excludeFromDistributorQuota ? 0 : c.androidEnrollmentLimit,
      iosEnrollmentLimit: c.excludeFromDistributorQuota ? 0 : c.iosEnrollmentLimit,
      androidUsed: usedByDealer.get(c.id)?.android ?? 0,
      iosUsed: usedByDealer.get(c.id)?.ios ?? 0,
    }));
  }

  async createConnector(tenantId: string, distributorId: string, operatorStaffId: string, data: any) {
    const { distributor, android, ios } = await this.getPoolState(tenantId, distributorId);
    const requestedAndroid = data.androidEnrollmentLimit ?? 0;
    const requestedIos = data.iosEnrollmentLimit ?? 0;

    // Only block when actually requesting a positive amount that exceeds availability —
    // `remaining` can legitimately be negative already (a dealer over quota from before this
    // platform's pool existed, e.g. iosEnrollmentLimit defaulted to 0 historically), and asking
    // for zero more of a platform must never be treated as "not enough room."
    if (requestedAndroid > 0 && requestedAndroid > android.remaining) {
      throw new ConflictException(
        `Only ${android.remaining} Android slots remain in your pool — cannot allocate ${requestedAndroid}.`
      );
    }
    if (requestedIos > 0 && requestedIos > ios.remaining) {
      throw new ConflictException(`Only ${ios.remaining} iOS slots remain in your pool — cannot allocate ${requestedIos}.`);
    }

    const existingEmail = await prisma.dealer.findFirst({ where: { tenantId, email: data.email, deletedAt: null } });
    if (existingEmail) throw new ConflictException("A dealer with this email address is already registered.");
    const existingPhone = await prisma.dealer.findFirst({ where: { tenantId, phone: data.phone, deletedAt: null } });
    if (existingPhone) throw new ConflictException("A dealer with this phone number is already registered.");
    const existingStaffEmail = await prisma.dealerStaff.findFirst({
      where: { tenantId, email: data.staffEmail, deletedAt: null },
    });
    if (existingStaffEmail) throw new ConflictException("A dealer staff login with this email address already exists.");

    const code = await DealerCodeService.generateCode();
    const staffPasswordHash = await bcrypt.hash(data.staffPassword, 10);

    const result = await prisma.$transaction(async (tx) => {
      const connector = await tx.dealer.create({
        data: {
          tenantId,
          code,
          name: data.name,
          contact: data.contact,
          email: data.email,
          phone: data.phone,
          city: data.city,
          state: data.state,
          androidEnrollmentLimit: requestedAndroid,
          iosEnrollmentLimit: requestedIos,
          status: "active",
          distributorId,
          distributorLinkedAt: new Date(),
          // A connector starts with whatever opt-in features (WALLPAPER_OVERLAY, ALARM, etc.)
          // the distributor itself currently has — admin grants features to the distributor,
          // the distributor hands quota AND feature access down to connectors they create. A
          // one-time copy at creation time, same as every other field here; admin can still
          // adjust a connector's features independently afterwards via Manage Features.
          enabledFeatures: distributor.enabledFeatures,
          createdBy: operatorStaffId,
          updatedBy: operatorStaffId,
        },
      });

      const staff = await tx.dealerStaff.create({
        data: {
          dealerId: connector.id,
          tenantId,
          name: data.contact,
          email: data.staffEmail,
          passwordHash: staffPasswordHash,
          status: "active",
          permissions: DEALER_ADMIN_STAFF_PERMISSIONS,
          createdBy: operatorStaffId,
          updatedBy: operatorStaffId,
        },
      });

      return { connector, staff };
    });

    return { ...result.connector, staffLogin: { id: result.staff.id, email: result.staff.email } };
  }

  async adjustConnectorQuota(tenantId: string, distributorId: string, connectorId: string, data: any) {
    const connector = await prisma.dealer.findFirst({
      where: { id: connectorId, tenantId, distributorId, deletedAt: null },
    });
    if (!connector) throw new NotFoundException("Connector dealer not found under this distributor.");

    const { android, ios } = await this.getPoolState(tenantId, distributorId);

    const updates: { androidEnrollmentLimit?: number; iosEnrollmentLimit?: number } = {};

    if (data.androidEnrollmentLimit !== undefined) {
      const delta = data.androidEnrollmentLimit - connector.androidEnrollmentLimit;
      if (delta > 0 && delta > android.remaining) {
        throw new ConflictException(`Only ${android.remaining} additional Android slots are available to allocate.`);
      }
      if (data.androidEnrollmentLimit < connector.androidEnrollmentLimit) {
        const connectorUsed = await prisma.device.count({
          where: { tenantId, dealerId: connectorId, platform: "ANDROID", OR: [{ enrollmentStatus: "ENROLLED" }, { status: "Released" }, { enrolledAt: { not: null } }], deletedAt: null },
        });
        if (data.androidEnrollmentLimit < connectorUsed) {
          throw new BadRequestException(
            `Cannot reduce this dealer's Android quota below ${connectorUsed} — they already have that many devices enrolled.`
          );
        }
      }
      updates.androidEnrollmentLimit = data.androidEnrollmentLimit;
    }

    if (data.iosEnrollmentLimit !== undefined) {
      const delta = data.iosEnrollmentLimit - connector.iosEnrollmentLimit;
      if (delta > 0 && delta > ios.remaining) {
        throw new ConflictException(`Only ${ios.remaining} additional iOS slots are available to allocate.`);
      }
      if (data.iosEnrollmentLimit < connector.iosEnrollmentLimit) {
        const connectorUsed = await prisma.device.count({
          where: { tenantId, dealerId: connectorId, platform: "IOS", OR: [{ enrollmentStatus: "ENROLLED" }, { status: "Released" }, { enrolledAt: { not: null } }], deletedAt: null },
        });
        if (data.iosEnrollmentLimit < connectorUsed) {
          throw new BadRequestException(
            `Cannot reduce this dealer's iOS quota below ${connectorUsed} — they already have that many devices enrolled.`
          );
        }
      }
      updates.iosEnrollmentLimit = data.iosEnrollmentLimit;
    }

    return prisma.dealer.update({ where: { id: connectorId }, data: updates });
  }

  /**
   * Overview numbers for the distributor's own Analytics tab — total connector count (every
   * connector, regardless of excludeFromDistributorQuota — that flag only hides pre-existing
   * quota/usage from pool math, it doesn't make a dealer stop being a connector) plus
   * android/ios enrollment totals and a monthly trend, both scoped the same way
   * getPoolState/listConnectors already are (excludeFromDistributorQuota: false), so these
   * numbers never contradict the connector list a distributor is already looking at. No date
   * filter by design — this is a standing "where do we stand right now" view, not a report.
   */
  async getAnalytics(tenantId: string, distributorId: string) {
    const distributor = await prisma.dealer.findFirst({
      where: { id: distributorId, tenantId, deletedAt: null },
    });
    if (!distributor) throw new NotFoundException("Dealer not found.");
    if (!distributor.isDistributor) throw new ForbiddenException("This dealer is not a distributor.");

    const totalConnectors = await prisma.dealer.count({ where: { distributorId, deletedAt: null } });

    const quotaCountedConnectorIds = (
      await prisma.dealer.findMany({
        where: { distributorId, deletedAt: null, excludeFromDistributorQuota: false },
        select: { id: true },
      })
    ).map((d) => d.id);

    if (quotaCountedConnectorIds.length === 0) {
      return {
        totalConnectors,
        android: { totalEnrolled: 0, trend: [] },
        ios: { totalEnrolled: 0, trend: [] },
      };
    }

    const enrolledFilter = { OR: [{ enrollmentStatus: "ENROLLED" }, { status: "Released" }, { enrolledAt: { not: null } }] };

    const [androidTotal, iosTotal, trendRows] = await Promise.all([
      prisma.device.count({
        where: { tenantId, dealerId: { in: quotaCountedConnectorIds }, platform: "ANDROID", deletedAt: null, ...enrolledFilter },
      }),
      prisma.device.count({
        where: { tenantId, dealerId: { in: quotaCountedConnectorIds }, platform: "IOS", deletedAt: null, ...enrolledFilter },
      }),
      // Last 6 calendar months, by the month a device actually enrolled — raw SQL since Prisma's
      // groupBy can't bucket by date truncation.
      prisma.$queryRaw<{ month: string; platform: string; count: bigint }[]>`
        SELECT to_char("enrolled_at", 'YYYY-MM') as month, platform, COUNT(*)::bigint as count
        FROM devices
        WHERE tenant_id = ${tenantId}
          AND dealer_id = ANY(${quotaCountedConnectorIds})
          AND deleted_at IS NULL
          AND enrolled_at IS NOT NULL
          AND enrolled_at >= date_trunc('month', now()) - interval '5 months'
        GROUP BY month, platform
        ORDER BY month ASC
      `,
    ]);

    const months: string[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setUTCMonth(d.getUTCMonth() - i);
      months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
    }
    const buildTrend = (platform: string) =>
      months.map((month) => ({
        month,
        count: Number(trendRows.find((r) => r.month === month && r.platform === platform)?.count ?? 0),
      }));

    return {
      totalConnectors,
      android: { totalEnrolled: androidTotal, trend: buildTrend("ANDROID") },
      ios: { totalEnrolled: iosTotal, trend: buildTrend("IOS") },
    };
  }

  /**
   * Per-connector billing for the distributor's Billing tab — "usage" here means devices a
   * connector newly enrolled inside [from, to] (by enrolledAt), not their total enrolled base,
   * so the same device is never billed twice across two different periods. Every connector is
   * included regardless of excludeFromDistributorQuota: that flag only hides a connector's
   * PRE-EXISTING quota/usage from pool math — any device enrolled inside the selected range is,
   * by definition, new usage, and the distributor still resells it to that connector at their
   * own rate. Rates (CONNECTOR_BILLING_RATE_ANDROID/IOS) are what the distributor charges their
   * OWN connectors, unrelated to what NexLock charges the distributor.
   */
  async getBilling(tenantId: string, distributorId: string, from: Date, to: Date) {
    const distributor = await prisma.dealer.findFirst({
      where: { id: distributorId, tenantId, deletedAt: null },
    });
    if (!distributor) throw new NotFoundException("Dealer not found.");
    if (!distributor.isDistributor) throw new ForbiddenException("This dealer is not a distributor.");

    const connectors = await prisma.dealer.findMany({
      where: { distributorId, deletedAt: null },
      select: { id: true, code: true, name: true, contact: true, city: true, state: true, distributorLinkedAt: true },
      orderBy: { name: "asc" },
    });

    if (connectors.length === 0) {
      return { from, to, rates: { android: CONNECTOR_BILLING_RATE_ANDROID, ios: CONNECTOR_BILLING_RATE_IOS }, connectors: [], totals: { androidUsed: 0, iosUsed: 0, amount: 0 } };
    }

    // Fetched as raw rows, not a groupBy, because the lower bound isn't the same `from` for
    // every connector: a dealer linked to this distributor partway through the range (or one
    // retroactively linked after already operating independently — see
    // Dealer.distributorLinkedAt) must not be billed for anything it enrolled before that link
    // existed, even if that enrollment falls inside [from, to]. A plain `enrolledAt: {gte:from}`
    // groupBy can't express a different floor per dealer, so the per-connector max(from,
    // distributorLinkedAt) clamp happens here in JS instead.
    const devicesInRange = await prisma.device.findMany({
      where: {
        tenantId,
        dealerId: { in: connectors.map((c) => c.id) },
        enrolledAt: { gte: from, lte: to },
        deletedAt: null,
      },
      select: { dealerId: true, platform: true, enrolledAt: true },
    });

    const linkedAtByDealer = new Map(connectors.map((c) => [c.id, c.distributorLinkedAt]));
    const usageByDealer = new Map<string, { android: number; ios: number }>();
    for (const row of devicesInRange) {
      if (!row.dealerId || !row.enrolledAt) continue;
      const linkedAt = linkedAtByDealer.get(row.dealerId);
      if (linkedAt && row.enrolledAt < linkedAt) continue;
      const entry = usageByDealer.get(row.dealerId) ?? { android: 0, ios: 0 };
      if (row.platform === "ANDROID") entry.android += 1;
      else if (row.platform === "IOS") entry.ios += 1;
      usageByDealer.set(row.dealerId, entry);
    }

    let totalAndroidUsed = 0;
    let totalIosUsed = 0;
    let totalAmount = 0;

    const rows = connectors.map((c) => {
      const usage = usageByDealer.get(c.id) ?? { android: 0, ios: 0 };
      const androidAmount = usage.android * CONNECTOR_BILLING_RATE_ANDROID;
      const iosAmount = usage.ios * CONNECTOR_BILLING_RATE_IOS;
      totalAndroidUsed += usage.android;
      totalIosUsed += usage.ios;
      totalAmount += androidAmount + iosAmount;
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        contact: c.contact,
        city: c.city,
        state: c.state,
        androidUsed: usage.android,
        iosUsed: usage.ios,
        androidAmount,
        iosAmount,
        amount: androidAmount + iosAmount,
      };
    });

    return {
      from,
      to,
      rates: { android: CONNECTOR_BILLING_RATE_ANDROID, ios: CONNECTOR_BILLING_RATE_IOS },
      connectors: rows,
      totals: { androidUsed: totalAndroidUsed, iosUsed: totalIosUsed, amount: totalAmount },
    };
  }

  /**
   * One-time, tenant-wide backfill for Dealer.distributorLinkedAt — every dealer that already
   * had distributorId set before this field existed has it null, which getBilling treats as "no
   * floor" (bills their entire history). For a dealer created directly as a connector
   * (createConnector sets distributorId and distributorLinkedAt together), createdAt IS its
   * real join date. For one retroactively linked after already operating independently (an
   * older createdAt than the distributor it's now under — setDealerDistributorLink didn't set
   * this field before today), createdAt predates the relationship entirely, so updatedAt (the
   * most recent write to the row, which for these dealers was the link/exclusion-flag calls
   * made around the same time) is the best available proxy. Super-Admin-only, same tier as
   * ios-enrollment's backfillAppInstall; safe to re-run — it only ever touches rows still null.
   */
  async backfillDistributorLinkedAt(tenantId: string) {
    const linked = await prisma.dealer.findMany({
      where: { tenantId, distributorId: { not: null }, distributorLinkedAt: null, deletedAt: null },
      select: { id: true, createdAt: true, updatedAt: true, distributorId: true },
    });

    if (linked.length === 0) {
      return { updated: 0 };
    }

    const distributorIds = [...new Set(linked.map((d) => d.distributorId!))];
    const distributors = await prisma.dealer.findMany({
      where: { id: { in: distributorIds } },
      select: { id: true, createdAt: true },
    });
    const distributorCreatedAt = new Map(distributors.map((d) => [d.id, d.createdAt]));

    await prisma.$transaction(
      linked.map((d) => {
        const ownerCreatedAt = distributorCreatedAt.get(d.distributorId!);
        const linkedAt = ownerCreatedAt && d.createdAt >= ownerCreatedAt ? d.createdAt : d.updatedAt;
        return prisma.dealer.update({ where: { id: d.id }, data: { distributorLinkedAt: linkedAt } });
      })
    );

    return { updated: linked.length };
  }
}
