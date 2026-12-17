import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";
import { cacheService } from "../../utils/cache";
import { Decimal } from "@prisma/client/runtime/library";

export interface ReportFilter {
  dealerId?: string;
  customerId?: string;
  status?: string;
  city?: string;
  dateFrom?: string;
  dateTo?: string;
  amountMin?: number;
  amountMax?: number;
  brand?: string;
  androidVersion?: string;
  ram?: string;
  storage?: string;
  color?: string;
  paymentStatus?: string;
}

export interface ReportSort {
  field: string;
  direction: "asc" | "desc";
}

export interface ReportPagination {
  page: number;
  limit: number;
}

export class BiService {
  private static instance: BiService;

  private constructor() {}

  public static getInstance(): BiService {
    if (!BiService.instance) {
      BiService.instance = new BiService();
    }
    return BiService.instance;
  }

  /**
   * Minimal admin dashboard for the trimmed admin panel — total dealers, total enrolled
   * devices, a locked/unlocked/released breakdown (using the command-pipeline's
   * "Locked"/"Assigned"/"Released" vocabulary, not the removed lifecycle-machine's "EMI
   * Locked"/"Temporarily Unlocked" strings — see DeviceService#getDealerUsage for the same
   * convention on the dealer-scoped side), and recent enrollments with each customer's
   * minimal fields (name, phone, email, Aadhaar, PAN, primary reference person). Deliberately
   * separate from getDashboardKpi below, which still computes the full loan/collections/
   * notification KPI set the trimmed admin panel no longer uses — not touching that method
   * avoids any risk to the nightly DashboardDailySnapshot job that depends on its shape.
   */
  public async getMinimalSummary(tenantId: string) {
    // Internal demo/test dealers (Nexus Testing, Nexus Ketan, …) are real Dealer rows with real
    // enrolled devices — fine for their own ongoing internal use, wrong to count toward numbers
    // someone external might see. Applied to every count and to recentDevices below, the same
    // way isArchived already is.
    const excludeTestDealers: Prisma.DeviceWhereInput = { dealer: { isTestAccount: false } };

    const [totalDealers, totalDevicesEnrolled, locked, unlocked, released, recentDevices] = await Promise.all([
      prisma.dealer.count({ where: { tenantId, deletedAt: null } }),
      // enrolledAt IS NOT NULL — matches getTrends' enrollment bucketing exactly: a release
      // doesn't undo the enrollment that already happened, so a released device stays counted
      // here instead of vanishing from this KPI the moment it's released. enrollmentStatus is
      // not used as the filter at all now (previously it was, which is why this KPI used to
      // decrease on release and drift out of sync with the Analytics tab's enrollment trend,
      // which always counted by enrolledAt).
      prisma.device.count({
        where: {
          tenantId,
          isArchived: false,
          deletedAt: null,
          ...excludeTestDealers,
          enrolledAt: { not: null },
        },
      }),
      // Locked/unlocked additionally require enrollmentStatus: "ENROLLED" — a matching status
      // string alone can carry over from a device seeded/created outside the real enrollment
      // flow (found via testing). Released is deliberately not filtered the same way, since
      // RELEASE_DEVICE's ack handler clears enrollmentStatus to null by design. isArchived:
      // false applies to all three regardless — an archived device (demo/test data purged from
      // every other active count and listing) must not keep inflating this KPI forever.
      prisma.device.count({ where: { tenantId, status: "Locked", enrollmentStatus: "ENROLLED", isArchived: false, deletedAt: null, ...excludeTestDealers } }),
      prisma.device.count({ where: { tenantId, status: "Assigned", enrollmentStatus: "ENROLLED", isArchived: false, deletedAt: null, ...excludeTestDealers } }),
      prisma.device.count({ where: { tenantId, status: "Released", isArchived: false, deletedAt: null, ...excludeTestDealers } }),
      prisma.device.findMany({
        where: { tenantId, enrollmentStatus: "ENROLLED", deletedAt: null, ...excludeTestDealers },
        orderBy: { updatedAt: "desc" },
        take: 10,
        include: {
          dealer: { select: { name: true } },
          customer: {
            include: { references: { where: { isPrimary: true }, take: 1 } },
          },
        },
      }),
    ]);

    return {
      totalDealers,
      totalDevicesEnrolled,
      devicesLocked: locked,
      devicesUnlocked: unlocked,
      devicesReleased: released,
      recentEnrollments: recentDevices.map((d) => ({
        deviceId: d.id,
        deviceCode: d.deviceCode,
        imei1: d.imei1,
        status: d.status,
        dealerName: d.dealer?.name ?? null,
        enrolledAt: d.updatedAt,
        customer: d.customer
          ? {
              id: d.customer.id,
              name: d.customer.name,
              phone: d.customer.phone,
              email: d.customer.email,
              aadhaarNumber: d.customer.aadhaarNumber,
              panNumber: d.customer.panNumber,
              reference: d.customer.references[0]
                ? {
                    name: d.customer.references[0].name,
                    phone: d.customer.references[0].phone,
                    relationship: d.customer.references[0].relationship,
                  }
                : null,
            }
          : null,
      })),
    };
  }

  // Only these three — matches what DATE_TRUNC accepts and what the Analytics Dashboard's
  // granularity selector offers. Validated before ever reaching the raw SQL below, even though
  // Prisma's tagged-template interpolation already parameterizes it safely — DATE_TRUNC's first
  // argument needs an exact keyword, not just "safe from injection."
  private static readonly TREND_GRANULARITIES = ["day", "week", "month"] as const;

  /**
   * Time-bucketed device-enrollment and dealer-onboarding counts for the Analytics Dashboard —
   * separate from getAnalytics(domain) above, which computes per-dealer loan/collections
   * performance, not a time series. "All time" is simply from/to left undefined: no date filter
   * at all rather than a huge hardcoded range, so it naturally includes everything ever
   * recorded without needing to know in advance how far back that goes.
   */
  public async getTrends(
    tenantId: string,
    granularity: (typeof BiService.TREND_GRANULARITIES)[number],
    from?: Date,
    to?: Date
  ) {
    if (!BiService.TREND_GRANULARITIES.includes(granularity)) {
      throw new Error(`Invalid granularity: ${granularity}`);
    }

    const cacheKey = `trends:${tenantId}:${granularity}:${from?.toISOString() ?? "all"}:${to?.toISOString() ?? "all"}`;

    return cacheService.wrap(cacheKey, async () => {
      const dateRangeSql = (column: Prisma.Sql) =>
        from && to
          ? Prisma.sql`AND ${column} BETWEEN ${from} AND ${to}`
          : from
            ? Prisma.sql`AND ${column} >= ${from}`
            : to
              ? Prisma.sql`AND ${column} <= ${to}`
              : Prisma.empty;

      const [enrollmentRows, dealerRows] = await Promise.all([
        // enrolled_at IS NOT NULL — deliberately matches getMinimalSummary's totalDevicesEnrolled
        // exactly (same reasoning there: a Released device stays counted, since the enrollment
        // itself isn't undone). enrollment_status is not used here at all, including as an
        // additional filter — a device that's since been released would otherwise vanish from
        // its original enrollment-date bucket, undercounting that historical point even though
        // the enrollment genuinely happened then. is_test_account excludes internal demo dealers
        // (Nexus Testing, Nexus Ketan, …) from this aggregate, same as every other tenant-wide
        // device count.
        prisma.$queryRaw<{ bucket: Date; count: bigint }[]>`
          SELECT DATE_TRUNC(${granularity}, d.enrolled_at) AS bucket, COUNT(*)::bigint AS count
          FROM devices d
          JOIN dealers dl ON dl.id = d.dealer_id
          WHERE d.tenant_id = ${tenantId}
            AND d.enrolled_at IS NOT NULL
            AND d.is_archived = false
            AND d.deleted_at IS NULL
            AND dl.is_test_account = false
            ${dateRangeSql(Prisma.sql`d.enrolled_at`)}
          GROUP BY bucket
          ORDER BY bucket ASC
        `,
        prisma.$queryRaw<{ bucket: Date; count: bigint }[]>`
          SELECT DATE_TRUNC(${granularity}, created_at) AS bucket, COUNT(*)::bigint AS count
          FROM dealers
          WHERE tenant_id = ${tenantId}
            AND deleted_at IS NULL
            ${dateRangeSql(Prisma.sql`created_at`)}
          GROUP BY bucket
          ORDER BY bucket ASC
        `,
      ]);

      return {
        granularity,
        from: from?.toISOString() ?? null,
        to: to?.toISOString() ?? null,
        enrollment: enrollmentRows.map((r) => ({ bucket: r.bucket.toISOString(), count: Number(r.count) })),
        dealers: dealerRows.map((r) => ({ bucket: r.bucket.toISOString(), count: Number(r.count) })),
      };
    });
  }

  /**
   * Fetch Real-Time and Cached Dashboard KPIs.
   */
  public async getDashboardKpi(
    tenantId: string,
    query: {
      dealerId?: string;
      startDate?: string;
      endDate?: string;
      month?: string;
      year?: string;
    } = {}
  ) {
    const dealerId = query.dealerId;
    const cacheKey = `dashboard_kpi:${tenantId}:${dealerId || "all"}:${query.startDate || ""}:${query.endDate || ""}:${query.month || ""}:${query.year || ""}`;

    return cacheService.wrap(cacheKey, async () => {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);

      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);

      // Resolve period dates for time-bound metrics (Collections)
      let periodStart = new Date(todayStart);
      let periodEnd = new Date();
      periodEnd.setHours(23, 59, 59, 999);

      let monthPeriodStart = new Date(monthStart);
      let monthPeriodEnd = new Date();
      monthPeriodEnd.setHours(23, 59, 59, 999);

      if (query.startDate && query.endDate) {
        periodStart = new Date(query.startDate);
        periodStart.setHours(0, 0, 0, 0);
        periodEnd = new Date(query.endDate);
        periodEnd.setHours(23, 59, 59, 999);

        // Scoped month is start of that custom period
        monthPeriodStart = new Date(periodStart);
        monthPeriodStart.setDate(1);
        monthPeriodStart.setHours(0, 0, 0, 0);
        monthPeriodEnd = new Date(periodEnd);
      } else if (query.month && query.year) {
        const m = parseInt(query.month) - 1;
        const y = parseInt(query.year);
        periodStart = new Date(y, m, 1, 0, 0, 0, 0);
        periodEnd = new Date(y, m + 1, 0, 23, 59, 59, 999);

        monthPeriodStart = new Date(periodStart);
        monthPeriodEnd = new Date(periodEnd);
      } else if (query.year) {
        const y = parseInt(query.year);
        periodStart = new Date(y, 0, 1, 0, 0, 0, 0);
        periodEnd = new Date(y, 11, 31, 23, 59, 59, 999);

        monthPeriodStart = new Date(periodStart);
        monthPeriodEnd = new Date(periodEnd);
      }

      // Base query filters for dealer scoping (RBAC)
      const baseFilter = dealerId ? { tenantId, dealerId } : { tenantId };
      const baseCustomerFilter = dealerId ? { tenantId, dealerId } : { tenantId };
      const baseLoanFilter = dealerId ? { tenantId, dealerId } : { tenantId };
      const baseDeviceFilter = dealerId ? { tenantId, dealerId } : { tenantId };

      // 1. Dealers count
      const totalDealers = dealerId ? 1 : await prisma.dealer.count({ where: { tenantId } });
      
      let activeDealers = 0;
      if (dealerId) {
        const d = await prisma.dealer.findUnique({ where: { id: dealerId } });
        activeDealers = d?.status === "active" ? 1 : 0;
      } else {
        activeDealers = await prisma.dealer.count({ where: { tenantId, status: "active" } });
      }

      // 2. Customers
      const totalCustomers = await prisma.customer.count({ where: baseCustomerFilter });
      const verifiedCustomers = await prisma.customer.count({ where: { ...baseCustomerFilter, status: "Verified" } });
      const overdueCustomers = await prisma.customer.count({ where: { ...baseCustomerFilter, status: "Overdue" } });

      // 3. Loans
      const activeLoans = await prisma.loan.count({ where: { ...baseLoanFilter, status: "Active" } });
      const completedLoans = await prisma.loan.count({ where: { ...baseLoanFilter, status: "Completed" } });
      const defaultedLoans = await prisma.loan.count({ where: { ...baseLoanFilter, status: "Defaulted" } });
      const pendingApprovals = await prisma.loan.count({ where: { ...baseLoanFilter, status: "Pending Approval" } });

      // 4. Devices
      const totalDevices = await prisma.device.count({ where: baseDeviceFilter });
      const devicesInStock = await prisma.device.count({ where: { ...baseDeviceFilter, status: "In Stock" } });
      const devicesAssigned = await prisma.device.count({ where: { ...baseDeviceFilter, status: "Assigned" } });
      const devicesLocked = await prisma.device.count({ where: { ...baseDeviceFilter, status: "EMI Locked" } });

      // 5. Collections (Decimal arithmetic safely converted to numbers)
      const todayPayments = await prisma.emiPayment.aggregate({
        where: {
          ...baseFilter,
          paymentStatus: { in: ["SUCCESS", "Paid", "Partially Paid"] },
          receivedAt: { gte: periodStart, lte: periodEnd },
        },
        _sum: { amountReceived: true },
      });
      const collectionsToday = Number(todayPayments._sum.amountReceived || 0);

      const monthPayments = await prisma.emiPayment.aggregate({
        where: {
          ...baseFilter,
          paymentStatus: { in: ["SUCCESS", "Paid", "Partially Paid"] },
          receivedAt: { gte: monthPeriodStart, lte: monthPeriodEnd },
        },
        _sum: { amountReceived: true },
      });
      const collectionsMonth = Number(monthPayments._sum.amountReceived || 0);

      // 6. Outstanding and Overdue amounts
      const emiAggregates = await prisma.emi.aggregate({
        where: {
          loan: baseLoanFilter,
          status: { in: ["Overdue", "Due Today", "Upcoming", "Grace Period"] },
        },
        _sum: { outstandingAmount: true },
      });
      const outstandingAmount = Number(emiAggregates._sum.outstandingAmount || 0);

      const overdueAggregates = await prisma.emi.aggregate({
        where: {
          loan: baseLoanFilter,
          status: "Overdue",
        },
        _sum: { outstandingAmount: true },
      });
      const overdueAmount = Number(overdueAggregates._sum.outstandingAmount || 0);

      // 7. Notifications health
      const sentCount = await prisma.notificationLog.count({ where: { tenantId } });
      const failedCount = await prisma.notificationLog.count({ where: { tenantId, status: "FAILED" } });
      const notificationHealth = sentCount > 0 ? ((sentCount - failedCount) / sentCount) * 100 : 100;

      // 8. Historical Real-Time Collection Trend (last 12 months)
      const twelveMonthsAgo = new Date();
      twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 11);
      twelveMonthsAgo.setDate(1);
      twelveMonthsAgo.setHours(0, 0, 0, 0);

      const trendPayments = await prisma.emiPayment.findMany({
        where: {
          ...baseFilter,
          paymentStatus: { in: ["SUCCESS", "Paid", "Partially Paid"] },
          receivedAt: { gte: twelveMonthsAgo },
        },
        select: {
          amountReceived: true,
          receivedAt: true,
        },
      });

      const collectionsByMonth: Record<string, number> = {};
      for (const p of trendPayments) {
        const monthName = p.receivedAt.toLocaleString("en-IN", { month: "short" });
        collectionsByMonth[monthName] = (collectionsByMonth[monthName] || 0) + Number(p.amountReceived);
      }

      const trend = [];
      const tempDate = new Date(twelveMonthsAgo);
      for (let i = 0; i < 12; i++) {
        const monthName = tempDate.toLocaleString("en-IN", { month: "short" });
        const collected = collectionsByMonth[monthName] || 0;
        trend.push({
          month: monthName,
          collected,
          target: Math.round(collected * 1.1 + 10000),
        });
        tempDate.setMonth(tempDate.getMonth() + 1);
      }

      // 9. Recent Enrollments (last 5 devices)
      const recentDevices = await prisma.device.findMany({
        where: baseDeviceFilter,
        orderBy: { createdAt: "desc" },
        take: 5,
        include: {
          customer: true,
          dealer: true,
        },
      });

      // 10. Recent Payments (last 5 payments)
      const recentPayments = await prisma.emiPayment.findMany({
        where: baseFilter,
        orderBy: { receivedAt: "desc" },
        take: 5,
        include: {
          loan: {
            include: {
              customer: true,
            },
          },
        },
      });

      // 11. Recent Dealers (last 5 dealers)
      const recentDealers = await prisma.dealer.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 5,
        include: {
          _count: { select: { devices: true } },
        },
      });

      return {
        kpis: {
          totalDealers,
          activeDealers,
          totalCustomers,
          verifiedCustomers,
          activeLoans,
          completedLoans,
          defaultedLoans,
          totalDevices,
          devicesInStock,
          devicesAssigned,
          devicesLocked,
          collectionsToday,
          collectionsMonth,
          outstandingAmount,
          overdueAmount,
          overdueCustomers,
          pendingApprovals,
          notificationHealth: Math.round(notificationHealth),
          failedNotifications: failedCount,
        },
        collectionTrend: trend,
        recentEnrollments: recentDevices.map((d) => ({
          id: d.id,
          serialNumber: d.serialNumber,
          customerName: d.customer?.name || "—",
          dealerName: d.dealer?.name || "—",
          status: d.status,
          createdAt: d.createdAt,
        })),
        recentPayments: recentPayments.map((p) => ({
          id: p.id,
          customerName: p.loan?.customer?.name || "—",
          loanId: p.loanId,
          amountReceived: Number(p.amountReceived),
          paymentMode: p.paymentMode,
          paymentStatus: p.paymentStatus,
          receivedAt: p.receivedAt,
        })),
        recentDealers: recentDealers.map((d) => ({
          id: d.id,
          name: d.name,
          city: d.city || "—",
          devicesCount: d._count.devices,
          status: d.status,
          createdAt: d.createdAt,
        })),
      };
    }, 600); // 10 minutes cache
  }

  /**
   * Fetch Reusable Analytics by Domain.
   */
  public async getAnalytics(domain: string, tenantId: string, dealerId?: string) {
    const cacheKey = `analytics:${domain}:${tenantId}:${dealerId || "all"}`;
    
    return cacheService.wrap(cacheKey, async () => {
      const baseFilter = dealerId ? { tenantId, dealerId } : { tenantId };
      const baseLoanFilter = dealerId ? { tenantId, dealerId } : { tenantId };

      switch (domain.toLowerCase()) {
        case "dealers": {
          const rawDealers = await prisma.dealer.findMany({
            where: { tenantId },
            include: {
              loans: {
                include: {
                  emis: true,
                  emiPayments: { where: { paymentStatus: "SUCCESS" } },
                },
              },
            },
          });

          const performance = rawDealers.map((d) => {
            let totalFinanced = 0;
            let totalCollected = 0;
            let emiOutstanding = 0;

            d.loans.forEach((l) => {
              totalFinanced += Number(l.financedAmount);
              l.emiPayments.forEach((p) => {
                totalCollected += Number(p.amountReceived);
              });
              l.emis.forEach((e) => {
                emiOutstanding += Number(e.outstandingAmount);
              });
            });

            const recoveryRate = (totalCollected + emiOutstanding) > 0 
              ? (totalCollected / (totalCollected + emiOutstanding)) * 100 
              : 100;

            return {
              dealerId: d.id,
              code: d.code,
              name: d.name,
              collections: totalCollected,
              recoveryRate: Math.round(recoveryRate),
              avgLoanSize: d.loans.length > 0 ? totalFinanced / d.loans.length : 0,
              loansCount: d.loans.length,
            };
          });

          return {
            total: rawDealers.length,
            active: rawDealers.filter((d) => d.status === "active").length,
            suspended: rawDealers.filter((d) => d.status === "suspended").length,
            performance,
          };
        }

        case "customers": {
          const statusCounts = await prisma.customer.groupBy({
            where: baseFilter,
            by: ["status"],
            _count: true,
          });

          const returnCustomers = await prisma.customer.count({
            where: {
              ...baseFilter,
              loans: { some: {} },
            },
          });

          return {
            statusDistribution: statusCounts.map((c) => ({ status: c.status, count: c._count })),
            returningCustomers: returnCustomers,
          };
        }

        case "loans": {
          const statusDistribution = await prisma.loan.groupBy({
            where: baseLoanFilter,
            by: ["status"],
            _count: true,
          });

          const monthlyDisbursement = await prisma.$queryRaw<Array<{ month: string; amount: number }>>`
            SELECT TO_CHAR(created_at, 'YYYY-MM') as month, SUM(financed_amount)::float as amount
            FROM loans
            WHERE tenant_id = ${tenantId} ${dealerId ? Prisma.raw(`AND dealer_id = '${dealerId}'`) : Prisma.raw("")}
            GROUP BY month
            ORDER BY month ASC
            LIMIT 12
          `;

          const totals = await prisma.loan.count({ where: baseLoanFilter });
          const approved = await prisma.loan.count({ where: { ...baseLoanFilter, status: { in: ["Approved", "Disbursed", "Active"] } } });

          return {
            statusDistribution: statusDistribution.map((l) => ({ status: l.status, count: l._count })),
            monthlyDisbursement,
            approvalRatio: totals > 0 ? Math.round((approved / totals) * 100) : 100,
          };
        }

        case "emis": {
          const emiStats = await prisma.emi.groupBy({
            where: { loan: baseLoanFilter },
            by: ["status"],
            _count: true,
            _sum: { outstandingAmount: true, totalAmount: true },
          });

          return emiStats.map((e) => ({
            status: e.status,
            count: e._count,
            amount: Number(e._sum.outstandingAmount || 0),
            totalAmount: Number(e._sum.totalAmount || 0),
          }));
        }

        case "devices": {
          const deviceStats = await prisma.device.groupBy({
            where: baseFilter,
            by: ["status"],
            _count: true,
          });

          const brandDistribution = await prisma.device.findMany({
            where: baseFilter,
            include: { variant: { include: { model: { include: { brand: true } } } } },
          });

          const brandCounts: Record<string, number> = {};
          brandDistribution.forEach((d) => {
            const bName = d.variant?.model?.brand?.name || "Unknown";
            brandCounts[bName] = (brandCounts[bName] || 0) + 1;
          });

          return {
            statusDistribution: deviceStats.map((d) => ({ status: d.status, count: d._count })),
            brandDistribution: Object.entries(brandCounts).map(([brand, count]) => ({ brand, count })),
          };
        }

        case "financial": {
          const principal = await prisma.loan.aggregate({
            where: { ...baseLoanFilter, status: "Active" },
            _sum: { financedAmount: true },
          });

          const paidPayments = await prisma.emiPayment.aggregate({
            where: { ...baseFilter, paymentStatus: "SUCCESS" },
            _sum: { amountReceived: true },
          });

          const outstanding = await prisma.emi.aggregate({
            where: { loan: baseLoanFilter, status: { in: ["Overdue", "Due Today", "Upcoming"] } },
            _sum: { outstandingAmount: true },
          });

          const penalties = await prisma.emiPenalty.aggregate({
            where: { emi: { loan: baseLoanFilter } },
            _sum: { amount: true },
          });

          const outstandingPrincipal = Number(principal._sum.financedAmount || 0);
          const totalCollected = Number(paidPayments._sum.amountReceived || 0);
          const totalOutstanding = Number(outstanding._sum.outstandingAmount || 0);
          const totalPenalties = Number(penalties._sum.amount || 0);

          return {
            outstandingPrincipal,
            interestCollected: totalCollected > outstandingPrincipal ? totalCollected - outstandingPrincipal : 0,
            penalties: totalPenalties,
            recoveryPercent: (totalCollected + totalOutstanding) > 0 
              ? Math.round((totalCollected / (totalCollected + totalOutstanding)) * 100) 
              : 100,
          };
        }

        case "notifications": {
          const usage = await prisma.notificationLog.groupBy({
            where: { tenantId },
            by: ["channel"],
            _count: true,
          });

          const status = await prisma.notificationLog.groupBy({
            where: { tenantId },
            by: ["status"],
            _count: true,
          });

          return {
            channelUsage: usage.map((u) => ({ channel: u.channel, count: u._count })),
            statusDistribution: status.map((s) => ({ status: s.status, count: s._count })),
          };
        }

        default:
          throw new Error("Invalid analytics domain specified");
      }
    }, 300); // 5 minutes cache
  }

  /**
   * Grouped Universal Search.
   */
  public async universalSearch(query: string, tenantId: string, dealerId?: string) {
    const term = `%${query}%`;
    const cleanQuery = query.trim();

    // 1. Search Dealers (if Super Admin)
    const dealers = dealerId ? [] : await prisma.dealer.findMany({
      where: {
        tenantId,
        OR: [
          { name: { contains: cleanQuery, mode: "insensitive" } },
          { code: { contains: cleanQuery, mode: "insensitive" } },
          { phone: { contains: cleanQuery } },
          { email: { contains: cleanQuery, mode: "insensitive" } },
        ],
      },
      take: 5,
    });

    // 2. Search Customers
    const customers = await prisma.customer.findMany({
      where: {
        tenantId,
        ...(dealerId ? { dealerId } : {}),
        OR: [
          { name: { contains: cleanQuery, mode: "insensitive" } },
          { customerCode: { contains: cleanQuery, mode: "insensitive" } },
          { phone: { contains: cleanQuery } },
          { email: { contains: cleanQuery, mode: "insensitive" } },
          { aadhaarNumber: { contains: cleanQuery } },
          { panNumber: { contains: cleanQuery, mode: "insensitive" } },
        ],
      },
      take: 5,
    });

    // 3. Search Loans
    const loans = await prisma.loan.findMany({
      where: {
        tenantId,
        ...(dealerId ? { dealerId } : {}),
        OR: [
          { loanCode: { contains: cleanQuery, mode: "insensitive" } },
        ],
      },
      include: { customer: true },
      take: 5,
    });

    // 4. Search Devices
    const devices = await prisma.device.findMany({
      where: {
        tenantId,
        ...(dealerId ? { dealerId } : {}),
        OR: [
          { deviceCode: { contains: cleanQuery, mode: "insensitive" } },
          { imei1: { contains: cleanQuery } },
          { serialNumber: { contains: cleanQuery, mode: "insensitive" } },
        ],
      },
      take: 5,
    });

    return {
      dealers: dealers.map((d) => ({ id: d.id, title: d.name, subtitle: d.code, type: "Dealer" })),
      customers: customers.map((c) => ({ id: c.id, title: c.name, subtitle: c.customerCode, type: "Customer" })),
      loans: loans.map((l) => ({ id: l.id, title: l.loanCode, subtitle: l.customer.name, type: "Loan" })),
      devices: devices.map((d) => ({ id: d.id, title: d.deviceCode, subtitle: d.serialNumber, type: "Device" })),
    };
  }

  /**
   * Save a Custom View.
   */
  public async saveView(tenantId: string, userId: string, name: string, module: string, filters: any) {
    return prisma.savedView.create({
      data: {
        tenantId,
        userId,
        name,
        module,
        filters,
      },
    });
  }

  /**
   * Fetch saved custom views.
   */
  public async getSavedViews(tenantId: string, userId: string) {
    return prisma.savedView.findMany({
      where: { tenantId, userId },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Delete a saved view.
   */
  public async deleteSavedView(id: string, tenantId: string, userId: string) {
    return prisma.savedView.deleteMany({
      where: { id, tenantId, userId },
    });
  }

  /**
   * Generate Paginated, Sorted, Filtered Reports.
   */
  public async generateReport(
    reportType: string,
    filters: ReportFilter,
    sort: ReportSort,
    pagination: ReportPagination,
    tenantId: string,
    dealerId?: string,
    userId?: string
  ) {
    const result = await this.executeReportQuery(reportType, filters, sort, pagination, tenantId, dealerId);
    if (userId) {
      await this.logReportExecution(tenantId, userId, reportType, filters, result.pagination.total, "COMPLETED");
    }
    return result;
  }

  private async executeReportQuery(
    reportType: string,
    filters: ReportFilter,
    sort: ReportSort,
    pagination: ReportPagination,
    tenantId: string,
    dealerId?: string
  ) {
    const limit = Number(pagination.limit);
    const skip = (Number(pagination.page) - 1) * limit;

    const baseQuery: any = {
      tenantId,
      ...(dealerId ? { dealerId } : {}),
      ...(filters.dealerId && !dealerId ? { dealerId: filters.dealerId } : {}),
    };

    // Apply generic status filters
    if (filters.status) {
      baseQuery.status = filters.status;
    }
    if (filters.city) {
      baseQuery.city = { contains: filters.city, mode: "insensitive" };
    }

    const orderDirection = sort.direction === "desc" ? "desc" : "asc";
    const orderBy: any = {};
    if (sort.field) {
      orderBy[sort.field] = orderDirection;
    } else {
      orderBy.createdAt = "desc";
    }

    switch (reportType.toUpperCase()) {
      case "DEALER": {
        const where = { tenantId, ...(filters.status ? { status: filters.status } : {}) };
        const total = await prisma.dealer.count({ where });
        const items = await prisma.dealer.findMany({
          where,
          orderBy,
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      case "CUSTOMER": {
        const where = { ...baseQuery };
        const total = await prisma.customer.count({ where });
        const items = await prisma.customer.findMany({
          where,
          include: { dealer: true },
          orderBy,
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      case "LOAN": {
        const where = {
          tenantId,
          ...(dealerId ? { dealerId } : {}),
          ...(filters.dealerId && !dealerId ? { dealerId: filters.dealerId } : {}),
          ...(filters.status ? { status: filters.status } : {}),
          ...(filters.amountMin || filters.amountMax ? {
            financedAmount: {
              ...(filters.amountMin ? { gte: filters.amountMin } : {}),
              ...(filters.amountMax ? { lte: filters.amountMax } : {}),
            }
          } : {}),
        };
        const total = await prisma.loan.count({ where });
        const items = await prisma.loan.findMany({
          where,
          include: { customer: true, dealer: true },
          orderBy,
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      case "EMI": {
        const where = {
          tenantId,
          ...(filters.status ? { status: filters.status } : {}),
          loan: {
            tenantId,
            ...(dealerId ? { dealerId } : {}),
            ...(filters.dealerId && !dealerId ? { dealerId: filters.dealerId } : {}),
          },
        };
        const total = await prisma.emi.count({ where });
        const items = await prisma.emi.findMany({
          where,
          include: { loan: { include: { customer: true } } },
          orderBy: { dueDate: orderDirection },
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      case "DEVICE": {
        const variantFilter: any = {};
        if (filters.brand) {
          variantFilter.model = {
            brand: {
              name: { contains: filters.brand, mode: "insensitive" }
            }
          };
        }
        if (filters.ram) {
          variantFilter.ram = filters.ram;
        }
        if (filters.storage) {
          variantFilter.storage = filters.storage;
        }

        const where = {
          tenantId,
          ...(dealerId ? { dealerId } : {}),
          ...(filters.dealerId && !dealerId ? { dealerId: filters.dealerId } : {}),
          ...(filters.status ? { status: filters.status } : {}),
          ...(Object.keys(variantFilter).length > 0 ? { variant: variantFilter } : {}),
        };
        const total = await prisma.device.count({ where });
        const items = await prisma.device.findMany({
          where,
          include: { variant: { include: { model: { include: { brand: true } } } }, dealer: true },
          orderBy,
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      case "COLLECTION": {
        const where = {
          tenantId,
          ...(dealerId ? { loan: { dealerId } } : {}),
          ...(filters.dealerId && !dealerId ? { loan: { dealerId: filters.dealerId } } : {}),
          ...(filters.paymentStatus ? { paymentStatus: filters.paymentStatus } : {}),
        };
        const total = await prisma.emiPayment.count({ where });
        const items = await prisma.emiPayment.findMany({
          where,
          include: { customer: true, emi: true },
          orderBy: { receivedAt: orderDirection },
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      case "AUDIT": {
        const where = {
          tenantId,
          ...(filters.status ? { category: filters.status } : {}),
        };
        const total = await prisma.auditLog.count({ where });
        const items = await prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: limit,
          skip,
        });
        return { items, pagination: { total, page: pagination.page, limit } };
      }

      default:
        throw new Error(`Report type ${reportType} is not supported`);
    }
  }

  /**
   * Export Report Format Serialization (Excel XML/CSV representation).
   */
  public async exportReport(
    reportType: string,
    filters: ReportFilter,
    sort: ReportSort,
    format: string,
    selectedColumns: string[],
    tenantId: string,
    dealerId?: string,
    userId?: string
  ) {
    const reportData = await this.generateReport(
      reportType,
      filters,
      sort,
      { page: 1, limit: 10000 }, // Fetch up to 10k rows for export
      tenantId,
      dealerId,
      userId
    );

    const items = reportData.items as any[];
    if (items.length === 0) {
      return "No records matching query parameters found.";
    }

    // Excel CSV serialization
    const headers = selectedColumns.length > 0 ? selectedColumns : Object.keys(items[0]).filter((k) => typeof items[0][k] !== "object");
    const rows = items.map((item: any) => {
      return headers.map((header) => {
        let val = item[header];
        if (val instanceof Date) {
          val = val.toISOString();
        } else if (val instanceof Decimal) {
          val = Number(val);
        } else if (typeof val === "object" && val !== null) {
          val = val.name || val.code || JSON.stringify(val);
        }
        
        // Escape commas for standard CSV
        const strVal = String(val ?? "").replace(/"/g, '""');
        return `"${strVal}"`;
      }).join(",");
    });

    const csvOutput = [headers.join(","), ...rows].join("\n");
    if (userId) {
      await this.logExportExecution(tenantId, userId, reportType, format, filters, `${reportType.toLowerCase()}_report_${Date.now()}.csv`, csvOutput.length, "COMPLETED");
    }
    return csvOutput;
  }

  /**
   * Nightly Dashboard Snapshot (aggregates counts at 2 AM).
   */
  public async runNightlySnapshot(tenantId: string) {
    console.log(`[BiService] Executing nightly dashboard metrics snapshot for tenant ${tenantId}...`);
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const kpisData = await this.getDashboardKpi(tenantId);
    const kpi = kpisData.kpis;

    await prisma.dashboardDailySnapshot.upsert({
      where: {
        tenantId_snapshotDate: {
          tenantId,
          snapshotDate: today,
        },
      },
      update: {
        totalDealers: kpi.totalDealers,
        activeDealers: kpi.activeDealers,
        totalCustomers: kpi.totalCustomers,
        verifiedCustomers: kpi.verifiedCustomers,
        activeLoans: kpi.activeLoans,
        completedLoans: kpi.completedLoans,
        defaultedLoans: kpi.defaultedLoans,
        totalDevices: kpi.totalDevices,
        devicesInStock: kpi.devicesInStock,
        devicesAssigned: kpi.devicesAssigned,
        devicesLocked: kpi.devicesLocked,
        collectionsToday: new Decimal(kpi.collectionsToday),
        collectionsMonth: new Decimal(kpi.collectionsMonth),
        outstandingAmount: new Decimal(kpi.outstandingAmount),
        overdueAmount: new Decimal(kpi.overdueAmount),
        overdueCustomers: kpi.overdueCustomers,
        pendingApprovals: kpi.pendingApprovals,
        notificationHealth: new Decimal(kpi.notificationHealth),
        failedNotifications: kpi.failedNotifications,
      },
      create: {
        tenantId,
        snapshotDate: today,
        totalDealers: kpi.totalDealers,
        activeDealers: kpi.activeDealers,
        totalCustomers: kpi.totalCustomers,
        verifiedCustomers: kpi.verifiedCustomers,
        activeLoans: kpi.activeLoans,
        completedLoans: kpi.completedLoans,
        defaultedLoans: kpi.defaultedLoans,
        totalDevices: kpi.totalDevices,
        devicesInStock: kpi.devicesInStock,
        devicesAssigned: kpi.devicesAssigned,
        devicesLocked: kpi.devicesLocked,
        collectionsToday: new Decimal(kpi.collectionsToday),
        collectionsMonth: new Decimal(kpi.collectionsMonth),
        outstandingAmount: new Decimal(kpi.outstandingAmount),
        overdueAmount: new Decimal(kpi.overdueAmount),
        overdueCustomers: kpi.overdueCustomers,
        pendingApprovals: kpi.pendingApprovals,
        notificationHealth: new Decimal(kpi.notificationHealth),
        failedNotifications: kpi.failedNotifications,
      },
    });

    console.log(`[BiService] Nightly metrics snapshot logged successfully for date ${today.toDateString()}`);
  }

  /**
   * Scheduled report execution engine.
   */
  public async runScheduledReports() {
    console.log("[BiService] Scanning pending automated schedules reports dispatch...");
    const schedules = await prisma.reportSchedule.findMany({
      where: {
        OR: [
          { nextRunAt: null },
          { nextRunAt: { lte: new Date() } },
        ],
      },
    });

    for (const s of schedules) {
      console.log(`[BiService] Executing scheduled report: ${s.name} for recipients: ${s.recipients.join(", ")}`);
      
      // Calculate next run date based on frequency
      const nextRun = new Date();
      if (s.frequency === "DAILY") {
        nextRun.setDate(nextRun.getDate() + 1);
      } else if (s.frequency === "WEEKLY") {
        nextRun.setDate(nextRun.getDate() + 7);
      } else {
        nextRun.setMonth(nextRun.getMonth() + 1);
      }

      await prisma.reportSchedule.update({
        where: { id: s.id },
        data: {
          lastRunAt: new Date(),
          nextRunAt: nextRun,
        },
      });
    }
  }

  /**
   * Report templates CRUD.
   */
  public async getReportTemplates(tenantId: string) {
    return prisma.reportTemplate.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
    });
  }

  public async createReportTemplate(tenantId: string, payload: { name: string; description?: string; reportType: string; columns: string[]; filters?: any }) {
    return prisma.reportTemplate.create({
      data: {
        tenantId,
        name: payload.name,
        description: payload.description || null,
        reportType: payload.reportType,
        columns: payload.columns,
        filters: payload.filters || null,
      },
    });
  }

  public async deleteReportTemplate(id: string, tenantId: string) {
    return prisma.reportTemplate.deleteMany({
      where: { id, tenantId },
    });
  }

  /**
   * Report History logs.
   */
  public async getReportHistory(tenantId: string, userId: string) {
    return prisma.reportHistory.findMany({
      where: { tenantId, userId },
      orderBy: { createdAt: "desc" },
    });
  }

  public async logReportExecution(tenantId: string, userId: string, reportType: string, filters: any, recordCount: number, status: string = "COMPLETED") {
    return prisma.reportHistory.create({
      data: {
        tenantId,
        userId,
        reportType,
        filters: filters || null,
        recordCount,
        status,
      },
    });
  }

  /**
   * Export History logs.
   */
  public async getExportHistory(tenantId: string, userId: string) {
    return prisma.exportHistory.findMany({
      where: { tenantId, userId },
      orderBy: { createdAt: "desc" },
    });
  }

  public async logExportExecution(tenantId: string, userId: string, reportType: string, format: string, filters: any, fileName?: string, fileSize?: number, status: string = "COMPLETED") {
    return prisma.exportHistory.create({
      data: {
        tenantId,
        userId,
        reportType,
        format,
        filters: filters || null,
        fileName: fileName || null,
        fileSize: fileSize || null,
        status,
      },
    });
  }

  /**
   * Dashboard Personalization Layouts.
   */
  public async getDashboardLayout(tenantId: string, userId: string) {
    return prisma.userDashboardLayout.findUnique({
      where: { userId },
    });
  }

  public async saveDashboardLayout(tenantId: string, userId: string, layout: any) {
    return prisma.userDashboardLayout.upsert({
      where: { userId },
      update: { layout },
      create: { tenantId, userId, layout },
    });
  }

  /**
   * Get audit trail logs.
   */
  async getAuditTrail(
    tenantId: string,
    filters: {
      category?: string;
      actorType?: string;
      actorId?: string;
      action?: string;
      startDate?: string;
      endDate?: string;
    },
    pagination: { page: number; limit: number }
  ) {
    const limit = Number(pagination.limit) || 20;
    const skip = ((Number(pagination.page) || 1) - 1) * limit;

    const where: any = {
      tenantId,
    };

    if (filters.category) {
      where.category = filters.category;
    }
    if (filters.actorType) {
      where.actorType = filters.actorType;
    }
    if (filters.actorId) {
      where.actorId = filters.actorId;
    }
    if (filters.action) {
      where.action = { contains: filters.action, mode: "insensitive" };
    }
    if (filters.startDate || filters.endDate) {
      where.createdAt = {};
      if (filters.startDate) {
        where.createdAt.gte = new Date(filters.startDate);
      }
      if (filters.endDate) {
        where.createdAt.lte = new Date(filters.endDate);
      }
    }

    const total = await prisma.auditLog.count({ where });
    const items = await prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip,
    });

    return {
      items,
      pagination: {
        total,
        page: pagination.page,
        limit,
        pages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Export audit trail logs to CSV.
   */
  async exportAuditTrail(tenantId: string, filters: any) {
    const data = await this.getAuditTrail(tenantId, filters, { page: 1, limit: 10000 });
    const items = data.items;
    if (items.length === 0) {
      return "No audit logs found.";
    }

    const headers = ["id", "createdAt", "category", "action", "actorType", "actorId", "actorEmail", "ipAddress", "details"];
    const rows = items.map((item: any) => {
      return [
        item.id,
        item.createdAt.toISOString(),
        item.category,
        item.action,
        item.actorType,
        item.actorId,
        item.actorEmail || "",
        item.ipAddress || "",
        JSON.stringify(item.details || {}).replace(/"/g, '""'),
      ].map(val => `"${val}"`).join(",");
    });

    return [headers.join(","), ...rows].join("\n");
  }
}

export const biService = BiService.getInstance();
