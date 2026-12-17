import { DealerRepository } from "./dealer.repository";
import { DealerCodeService } from "./dealer-code.service";
import { ConflictException, NotFoundException } from "../../utils/api-errors";
import { Prisma } from "@prisma/client";
import { eventDispatcher } from "../../events/event-dispatcher";
import { prisma } from "../../config/db";
import bcrypt from "bcryptjs";
import { DEALER_ADMIN_STAFF_PERMISSIONS } from "../dealer-staff/dealer-staff.constants";

// distributor -> connector -> sub-connector. Bump this if the business wants deeper chains —
// nothing else keys off this number; DistributorService's pool math and the enrollment-quota
// check in device.service.ts are already dealer-local and generalize to any depth unmodified.
const MAX_DISTRIBUTOR_DEPTH = 3;

export class DealerService {
  private dealerRepository = new DealerRepository();

  async createDealer(tenantId: string, operatorId: string, data: any) {
    // Check email uniqueness under same tenant
    const existingEmail = await this.dealerRepository.findDealerByEmail(tenantId, data.email);
    if (existingEmail) {
      throw new ConflictException("A dealer with this email address is already registered.");
    }

    // Check phone uniqueness under same tenant
    const existingPhone = await this.dealerRepository.findDealerByPhone(tenantId, data.phone);
    if (existingPhone) {
      throw new ConflictException("A dealer with this phone number is already registered.");
    }

    // Check the first login's email uniqueness too — DealerStaff.email is a separate
    // namespace from Dealer.email (a dealer's business email and their dealer-app login
    // email aren't required to match).
    const existingStaffEmail = await prisma.dealerStaff.findFirst({
      where: { tenantId, email: data.staffEmail, deletedAt: null },
    });
    if (existingStaffEmail) {
      throw new ConflictException("A dealer staff login with this email address already exists.");
    }

    const code = await DealerCodeService.generateCode();
    const staffPasswordHash = await bcrypt.hash(data.staffPassword, 10);

    // Onboarding a dealer creates their record AND their first dealer-app login atomically —
    // there is no separate "add staff" step in the trimmed admin panel, so a dealer with no
    // usable login would otherwise be a dead end.
    const result = await prisma.$transaction(async (tx) => {
      const dealer = await tx.dealer.create({
        data: {
          tenantId,
          code,
          name: data.name,
          contact: data.contact,
          email: data.email,
          phone: data.phone,
          city: data.city,
          state: data.state,
          logoUrl: data.logoUrl || null,
          creditLimit: data.creditLimit,
          availableCredit: data.creditLimit, // initially full credit
          androidEnrollmentLimit: data.androidEnrollmentLimit ?? 0,
          iosEnrollmentLimit: data.iosEnrollmentLimit ?? 0,
          status: data.status || "pending",
          version: 1,
          createdBy: operatorId,
          updatedBy: operatorId,
        },
      });

      const staff = await tx.dealerStaff.create({
        data: {
          dealerId: dealer.id,
          tenantId,
          name: data.contact,
          email: data.staffEmail,
          passwordHash: staffPasswordHash,
          status: "active",
          permissions: DEALER_ADMIN_STAFF_PERMISSIONS,
          createdBy: operatorId,
          updatedBy: operatorId,
        },
      });

      return { dealer, staff };
    });

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish("dealer.created", {
      tenantId,
      event: "dealer.created",
      module: "DEALER",
      category: "DEALER",
      data: result.dealer,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    // Password hash is never returned to the caller — only confirmation that a login exists.
    return {
      ...result.dealer,
      staffLogin: { id: result.staff.id, email: result.staff.email },
    };
  }

  async updateDealer(id: string, tenantId: string, operatorId: string, data: any) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    const updatePayload: Prisma.DealerUpdateInput = {};

    if (data.name !== undefined) updatePayload.name = data.name;
    if (data.contact !== undefined) updatePayload.contact = data.contact;
    if (data.city !== undefined) updatePayload.city = data.city;
    if (data.state !== undefined) updatePayload.state = data.state;
    if (data.status !== undefined) updatePayload.status = data.status;

    if (data.email !== undefined && data.email !== dealer.email) {
      const existingEmail = await this.dealerRepository.findDealerByEmail(tenantId, data.email);
      if (existingEmail) {
        throw new ConflictException("A dealer with this email address is already registered.");
      }
      updatePayload.email = data.email;
    }

    if (data.phone !== undefined && data.phone !== dealer.phone) {
      const existingPhone = await this.dealerRepository.findDealerByPhone(tenantId, data.phone);
      if (existingPhone) {
        throw new ConflictException("A dealer with this phone number is already registered.");
      }
      updatePayload.phone = data.phone;
    }

    if (data.creditLimit !== undefined) {
      const newLimit = new Prisma.Decimal(data.creditLimit);
      const diff = newLimit.minus(dealer.creditLimit);
      updatePayload.creditLimit = newLimit;
      updatePayload.availableCredit = dealer.availableCredit.plus(diff);
    }

    if (data.androidEnrollmentLimit !== undefined) {
      updatePayload.androidEnrollmentLimit = data.androidEnrollmentLimit;
    }
    if (data.iosEnrollmentLimit !== undefined) {
      updatePayload.iosEnrollmentLimit = data.iosEnrollmentLimit;
    }

    updatePayload.updatedBy = operatorId;

    const result = await this.dealerRepository.updateDealer(id, tenantId, updatePayload);

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish("dealer.updated", {
      tenantId,
      event: "dealer.updated",
      module: "DEALER",
      category: "DEALER",
      data: result,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    return result;
  }

  async getDealerById(id: string, tenantId: string) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }
    return dealer;
  }

  async listDealers(tenantId: string, query: any) {
    const { search, status, page, limit, sortBy, sortOrder } = query;

    const skip = (page - 1) * limit;
    const take = limit;

    const [dealers, total] = await Promise.all([
      this.dealerRepository.listDealers(tenantId, {
        search,
        status,
        skip,
        take,
        sortBy,
        sortOrder,
      }),
      this.dealerRepository.countDealers(tenantId, {
        search,
        status,
      }),
    ]);

    // Remaining-quota display on the admin list needs each dealer's currently-ENROLLED count
    // per platform — same definition device.service.ts's enrollment-limit check uses — fetched
    // as one grouped query instead of per-row counts.
    const dealerIds = dealers.map((d) => d.id);
    const grouped = dealerIds.length
      ? await prisma.device.groupBy({
          by: ["dealerId", "platform"],
          where: { tenantId, dealerId: { in: dealerIds }, OR: [{ enrollmentStatus: "ENROLLED" }, { status: "Released" }, { enrolledAt: { not: null } }], deletedAt: null },
          _count: { _all: true },
        })
      : [];
    const usageByDealer = new Map<string, { android: number; ios: number }>();
    for (const row of grouped) {
      const entry = usageByDealer.get(row.dealerId) ?? { android: 0, ios: 0 };
      if (row.platform === "IOS") entry.ios = row._count._all;
      else entry.android = row._count._all;
      usageByDealer.set(row.dealerId, entry);
    }

    // A distributor's own enrolled-device count (above) only reflects devices THEY enrolled
    // directly — it previously left out slots already handed to connector dealers, so e.g. a
    // distributor with a 500 limit who'd allocated 100 to a connector but enrolled 0 devices
    // themselves showed as "0/500 used" here, implying all 500 were still free. Mirrors
    // DistributorService.getPoolState's allocatedToConnectors sum, generalizes to any chain
    // depth the same way that method already does (each distributor row only sums its own
    // direct connectors, regardless of whether it is itself also a connector).
    const distributorIds = dealers.filter((d) => d.isDistributor).map((d) => d.id);
    const allocatedGrouped = distributorIds.length
      ? await prisma.dealer.groupBy({
          by: ["distributorId"],
          where: { distributorId: { in: distributorIds }, deletedAt: null },
          _sum: { androidEnrollmentLimit: true, iosEnrollmentLimit: true },
        })
      : [];
    const allocatedByDistributor = new Map<string, { android: number; ios: number }>();
    for (const row of allocatedGrouped) {
      if (!row.distributorId) continue;
      allocatedByDistributor.set(row.distributorId, {
        android: row._sum.androidEnrollmentLimit ?? 0,
        ios: row._sum.iosEnrollmentLimit ?? 0,
      });
    }

    const dealersWithUsage = dealers.map((d) => {
      const allocated = allocatedByDistributor.get(d.id);
      return {
        ...d,
        androidEnrolledCount: usageByDealer.get(d.id)?.android ?? 0,
        iosEnrolledCount: usageByDealer.get(d.id)?.ios ?? 0,
        androidAllocatedToConnectors: allocated?.android ?? 0,
        iosAllocatedToConnectors: allocated?.ios ?? 0,
      };
    });

    return {
      dealers: dealersWithUsage,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async suspendDealer(id: string, tenantId: string, operatorId: string) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    const result = await this.dealerRepository.updateDealer(id, tenantId, {
      status: "suspended",
      updatedBy: operatorId,
    });

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish("dealer.suspended", {
      tenantId,
      event: "dealer.suspended",
      module: "DEALER",
      category: "DEALER",
      data: result,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    return result;
  }

  async activateDealer(id: string, tenantId: string, operatorId: string) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    const result = await this.dealerRepository.updateDealer(id, tenantId, {
      status: "active",
      updatedBy: operatorId,
    });

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish("dealer.activated", {
      tenantId,
      event: "dealer.activated",
      module: "DEALER",
      category: "DEALER",
      data: result,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    return result;
  }

  /**
   * Promotes/demotes a dealer's distributor status (Dealer.isDistributor). Chains up to
   * MAX_DISTRIBUTOR_DEPTH levels deep (distributor -> connector -> sub-connector) — a connector
   * CAN become a sub-distributor and allocate from the slice they were given (real case: a
   * distributor's connector wants to share some of their own quota with their own connectors),
   * but a dealer already MAX_DISTRIBUTOR_DEPTH - 1 levels down the chain cannot go deeper than
   * that, to keep "who ultimately allocated this" traceable rather than an unbounded chain.
   * Demoting a distributor with existing connectors is allowed (those connectors keep operating
   * normally as ordinary dealers, just orphaned from further quota reallocation from this dealer).
   */
  async setDistributorStatus(id: string, tenantId: string, operatorId: string, isDistributor: boolean) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }
    if (isDistributor) {
      const depth = await this.getDistributorChainDepth(dealer.id, tenantId);
      if (depth >= MAX_DISTRIBUTOR_DEPTH - 1) {
        throw new ConflictException(
          `This dealer is already ${depth} level(s) deep in a distributor chain — the maximum allowed is ${MAX_DISTRIBUTOR_DEPTH}, so it cannot become a distributor itself.`
        );
      }
    }

    const result = await this.dealerRepository.updateDealer(id, tenantId, {
      isDistributor,
      updatedBy: operatorId,
    });

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish(isDistributor ? "dealer.distributor_enabled" : "dealer.distributor_disabled", {
      tenantId,
      event: isDistributor ? "dealer.distributor_enabled" : "dealer.distributor_disabled",
      module: "DEALER",
      category: "DEALER",
      data: result,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    return result;
  }

  /**
   * Sets the full list of opt-in feature keys this dealer has access to (Dealer.enabledFeatures
   * — see DEALER_FEATURE_KEYS in dealer.validator.ts). A plain replace, not a toggle-one-on/off
   * call, since the admin UI sends the complete desired set from its checklist each time.
   */
  async setDealerFeatures(id: string, tenantId: string, operatorId: string, enabledFeatures: string[]) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    const result = await this.dealerRepository.updateDealer(id, tenantId, {
      enabledFeatures,
      updatedBy: operatorId,
    });

    const operatorUser = await prisma.user.findUnique({ where: { id: operatorId } });
    await eventDispatcher.publish("dealer.features_updated", {
      tenantId,
      event: "dealer.features_updated",
      module: "DEALER",
      category: "DEALER",
      data: result,
      actor: {
        userId: operatorId,
        email: operatorUser?.email || "system@nexlock.io",
      },
    });

    return result;
  }

  /**
   * Marks/unmarks a dealer as an internal demo/test account (Dealer.isTestAccount) — Nexus
   * Testing, Nexus Ketan, and similar. The dealer keeps working completely normally (devices
   * still enroll, staff still log in); the only effect is that every tenant-wide device-count
   * aggregate (admin dashboard, Devices page, Analytics trends) excludes their devices — see the
   * isTestAccount exclusion in DeviceService.listDevices and BiService.getMinimalSummary/
   * getTrends.
   */
  async setTestAccountStatus(id: string, tenantId: string, operatorId: string, isTestAccount: boolean) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    return this.dealerRepository.updateDealer(id, tenantId, {
      isTestAccount,
      updatedBy: operatorId,
    });
  }

  /**
   * Links (or unlinks, if distributorId is null) an EXISTING, already-operating dealer under a
   * distributor's quota pool as a connector — distinct from DistributorService.createConnector,
   * which only ever creates a brand-new dealer. Real case this was built for: 4 already-active
   * "Top 10" stores that Dev Marketing brought into its network after they'd already been
   * onboarded as plain dealers, rather than being created fresh through the distributor's own
   * portal.
   *
   * Same MAX_DISTRIBUTOR_DEPTH enforcement as setDistributorStatus, applied in the other
   * direction: the resulting depth (distributor's own depth + 1) must stay within the cap, and
   * if the dealer being linked is itself a distributor (so its own connectors would sit one
   * level deeper still), it's required to land with at least one level of headroom left —
   * mirrors the same "already too deep to become a distributor" guard, just evaluated from the
   * dealer's new position instead of its current one.
   */
  async setDealerDistributorLink(id: string, tenantId: string, operatorId: string, distributorId: string | null) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }
    if (id === distributorId) {
      throw new ConflictException("A dealer cannot be linked under itself.");
    }

    if (distributorId) {
      const distributor = await this.dealerRepository.findDealerById(distributorId, tenantId);
      if (!distributor) {
        throw new NotFoundException("Target distributor not found.");
      }
      if (!distributor.isDistributor) {
        throw new ConflictException("Target dealer is not a distributor.");
      }

      const distributorDepth = await this.getDistributorChainDepth(distributorId, tenantId);
      const newDepth = distributorDepth + 1;
      const depthCeiling = dealer.isDistributor ? MAX_DISTRIBUTOR_DEPTH - 1 : MAX_DISTRIBUTOR_DEPTH;
      if (newDepth > depthCeiling) {
        throw new ConflictException(
          `Linking here would put this dealer ${newDepth} level(s) deep — the maximum allowed is ${MAX_DISTRIBUTOR_DEPTH}` +
            (dealer.isDistributor ? ", and this dealer is itself a distributor, so it needs at least one level of headroom for its own connectors." : ".")
        );
      }
    }

    return this.dealerRepository.updateDealer(id, tenantId, {
      distributor: distributorId ? { connect: { id: distributorId } } : { disconnect: true },
      // The moment this dealer actually joined (or left) this distributor's network — see the
      // schema comment on Dealer.distributorLinkedAt. Billing keys off this, not createdAt, so
      // an already-operating dealer linked in later never gets its pre-existing enrollment
      // history billed to a distributor it had nothing to do with at the time.
      distributorLinkedAt: distributorId ? new Date() : null,
      updatedBy: operatorId,
    });
  }

  /**
   * Toggles whether a connector dealer's pre-existing androidEnrollmentLimit/iosEnrollmentLimit
   * and already-enrolled devices count against its distributor's pool. Built for the same "Top
   * 10" case as setDealerDistributorLink above — those 4 dealers had their own quota and real
   * enrollments long before Dev Marketing linked them, so that quota/usage is theirs, not
   * something Dev Marketing allocated. Setting this true makes DistributorService.getPoolState
   * and listConnectors treat this dealer's allocated+used quota as 0/0 on the distributor side;
   * the dealer's real limit/usage is untouched everywhere else. Meant to be cleared once the
   * admin assigns this dealer fresh quota out of the distributor's own pool going forward.
   */
  async setDistributorQuotaExclusion(id: string, tenantId: string, operatorId: string, excludeFromDistributorQuota: boolean) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    return this.dealerRepository.updateDealer(id, tenantId, {
      excludeFromDistributorQuota,
      updatedBy: operatorId,
    });
  }

  /**
   * Opt-in, per-dealer special case — see the schema comment on
   * Dealer.countPendingAssignedAsQuotaUsed. Off by default; every other dealer's quota counting
   * is completely unaffected by this toggle.
   */
  async setCountPendingAssignedAsQuotaUsed(id: string, tenantId: string, operatorId: string, countPendingAssignedAsQuotaUsed: boolean) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    return this.dealerRepository.updateDealer(id, tenantId, {
      countPendingAssignedAsQuotaUsed,
      updatedBy: operatorId,
    });
  }

  /**
   * Counts how many distributorId hops separate this dealer from the root of its chain (0 for a
   * dealer with no distributorId at all). Used only to enforce MAX_DISTRIBUTOR_DEPTH above —
   * everything else in the distributor feature (pool math, connector creation, the enrollment
   * quota check) is dealer-local and doesn't need to know its position in the chain.
   *
   * The iteration cap is defensive, not expected to trigger: distributorId is only ever set once,
   * at connector-creation time, and never reassigned afterward, so a cycle shouldn't be reachable
   * through normal use of this API. If one somehow existed anyway, this returns MAX_DISTRIBUTOR_DEPTH
   * (i.e. "already at the cap") rather than looping forever.
   */
  private async getDistributorChainDepth(dealerId: string, tenantId: string): Promise<number> {
    let depth = 0;
    let currentId: string | null = dealerId;
    const visited = new Set<string>();
    while (depth <= MAX_DISTRIBUTOR_DEPTH) {
      if (!currentId || visited.has(currentId)) break;
      visited.add(currentId);
      const current: { distributorId: string | null } | null = await prisma.dealer.findFirst({
        where: { id: currentId, tenantId },
        select: { distributorId: true },
      });
      if (!current?.distributorId) break;
      depth += 1;
      currentId = current.distributorId;
    }
    return depth;
  }

  async softDeleteDealer(id: string, tenantId: string, operatorId: string) {
    const dealer = await this.dealerRepository.findDealerById(id, tenantId);
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    return this.dealerRepository.updateDealer(id, tenantId, {
      deletedAt: new Date(),
      updatedBy: operatorId,
    });
  }

  /**
   * Undoes softDeleteDealer — there was previously no way back from a soft-delete at all
   * (devices have archive/unarchive, dealers only ever had delete). Looked up without
   * DealerRepository.findDealerById's deletedAt: null filter deliberately, since that filter is
   * exactly what makes an already-deleted dealer invisible to it; dealerRepository.updateDealer
   * itself has no such filter, so the actual write back through it is unaffected.
   */
  async restoreDealer(id: string, tenantId: string, operatorId: string) {
    const dealer = await prisma.dealer.findFirst({ where: { id, tenantId } });
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }
    if (!dealer.deletedAt) {
      throw new ConflictException("Dealer is not deleted.");
    }

    return this.dealerRepository.updateDealer(id, tenantId, {
      deletedAt: null,
      updatedBy: operatorId,
    });
  }
}
