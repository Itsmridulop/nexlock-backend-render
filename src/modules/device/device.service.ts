import { prisma } from "../../config/db";
import {
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  InternalServerError,
} from "../../utils/api-errors";
import { Prisma } from "@prisma/client";
import { isValidTransition, type DeviceStatus } from "./device.model";
import { eventDispatcher } from "../../events/event-dispatcher";
import { deviceManagementProvider } from "../device-management/device-management.provider";
import { AppleMdmProvider } from "../device-management/providers/apple-mdm.provider";
import { firebaseService } from "../../services/firebase/firebase.service";

const appleMdmProvider = new AppleMdmProvider();

export class DeviceService {
  private async generateDeviceCode(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `DEV-${year}-`;

    const lastDevice = await prisma.device.findFirst({
      where: {
        tenantId,
        deviceCode: { startsWith: prefix },
      },
      orderBy: { deviceCode: "desc" },
    });

    let nextNumber = 1;
    if (lastDevice) {
      const parts = lastDevice.deviceCode.split("-");
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) {
        nextNumber = lastSeq + 1;
      }
    }

    return `${prefix}${String(nextNumber).padStart(6, "0")}`;
  }

  // Mirrors LoanService's own (private) loan-code generation — duplicated rather than
  // exported cross-module, since this is an internal, invisible loan record with no UI or
  // business logic depending on it beyond satisfying EnrollmentSession's required relation.
  private async generateInternalLoanCode(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `LON-${year}-`;

    const lastLoan = await prisma.loan.findFirst({
      where: { tenantId, loanCode: { startsWith: prefix } },
      orderBy: { loanCode: "desc" },
    });

    let nextNumber = 1;
    if (lastLoan) {
      const parts = lastLoan.loanCode.split("-");
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) {
        nextNumber = lastSeq + 1;
      }
    }

    return `${prefix}${String(nextNumber).padStart(6, "0")}`;
  }

  private async addTimelineEvent(
    deviceId: string,
    action: string,
    description: string,
    category: string,
    actor: { userId: string; email: string },
    details?: any
  ) {
    await prisma.deviceTimeline.create({
      data: {
        deviceId,
        action,
        description,
        category: category || "SYSTEM",
        actorEmail: actor.email,
        actorId: actor.userId,
        details: details || {},
      },
    });
  }

  // ==========================================
  // INVENTORY STOCKING FLOW (Simplified)
  // ==========================================
  async stockDevices(
    tenantId: string,
    data: {
      variantId: string;
      dealerId: string;
      sellingPrice: number;
      financePrice: number;
      gstPercent: number;
      devices: Array<{ imei1: string; imei2?: string | null; serialNumber: string }>;
    },
    actor: { userId: string; email: string }
  ) {
    // Verify dealer exists
    const dealer = await prisma.dealer.findFirst({
      where: { id: data.dealerId, tenantId },
    });
    if (!dealer) {
      throw new NotFoundException("Dealer store not found.");
    }

    // Verify variant exists
    const variant = await prisma.deviceVariant.findFirst({
      where: { id: data.variantId, tenantId, isArchived: false },
      include: { model: { include: { brand: true } } },
    });
    if (!variant) {
      throw new NotFoundException("Master catalog device variant spec not found.");
    }

    const createdDevices = [];

    for (const item of data.devices) {
      // Check duplicates
      const dupImei = await prisma.device.findFirst({
        where: { tenantId, imei1: item.imei1, deletedAt: null },
      });
      if (dupImei) {
        throw new ConflictException(`IMEI 1 "${item.imei1}" is already registered in inventory.`);
      }

      const dupSerial = await prisma.device.findFirst({
        where: { tenantId, serialNumber: item.serialNumber, deletedAt: null },
      });
      if (dupSerial) {
        throw new ConflictException(`Serial number "${item.serialNumber}" is already registered.`);
      }

      const deviceCode = await this.generateDeviceCode(tenantId);

      const device = await prisma.device.create({
        data: {
          tenantId,
          deviceCode,
          variantId: variant.id,
          imei1: item.imei1,
          imei2: item.imei2 || null,
          serialNumber: item.serialNumber,
          androidVersion: "14",
          status: "In Stock",
          dealerId: dealer.id,
          sellingPrice: new Prisma.Decimal(data.sellingPrice),
          financePrice: new Prisma.Decimal(data.financePrice),
          gstPercent: new Prisma.Decimal(data.gstPercent),
          createdBy: actor.userId,
        },
      });

      // Write History logs
      await prisma.deviceStatusHistory.create({
        data: {
          deviceId: device.id,
          previousStatus: null,
          newStatus: "In Stock",
          changedBy: actor.email,
          reason: "Stocking",
          remarks: "Registered in catalog inventory.",
        },
      });

      await this.addTimelineEvent(
        device.id,
        "Device Added",
        `Stock entry: registered specs ${variant.model.brand.name} ${variant.model.modelName} (${variant.ram}/${variant.storage}) at pricing Selling: ₹${data.sellingPrice}, Finance: ₹${data.financePrice}.`,
        "INVENTORY",
        actor
      );

      await prisma.deviceInventoryLog.create({
        data: {
          deviceId: device.id,
          logType: "Stock In",
          description: `Asset stocked at store: ${dealer.name}.`,
          loggedBy: actor.email,
        },
      });

      createdDevices.push(device);

      await eventDispatcher.publish("device.added", {
        tenantId,
        event: "device.added",
        module: "DEVICE",
        category: "DEVICE",
        data: device,
        actor,
      });
    }

    return createdDevices;
  }

  // ==========================================
  // DEVICES OPERATIONS
  // ==========================================
  async getDevice(id: string, tenantId: string, userDealerId?: string) {
    const device = await prisma.device.findFirst({
      where: { id, tenantId, deletedAt: null },
      include: {
        dealer: true,
        // Only the Live Photo document, not the customer's full KYC document set (Aadhaar/PAN
        // scans etc.) — this endpoint is consumed by both the dealer app's and admin's device
        // detail screens to show the customer's photo next to the device, not a document viewer.
        customer: { include: { documents: { where: { documentType: "Live Photo" } } } },
        loan: true,
        variant: {
          include: {
            model: { include: { brand: true } },
          },
        },
        assignments: {
          include: { customer: true, loan: true },
          orderBy: { assignedAt: "desc" },
        },
        timelineEvents: { orderBy: { createdAt: "desc" } },
        notes: { where: { deletedAt: null }, orderBy: { createdAt: "desc" } },
        documents: { orderBy: { uploadedAt: "desc" } },
        statusHistory: { orderBy: { createdAt: "desc" } },
        inventoryLogs: { orderBy: { createdAt: "desc" } },
        commands: { orderBy: { createdAt: "desc" } },
      },
    });

    if (!device) {
      throw new NotFoundException("Device not found.");
    }

    if (userDealerId && device.dealerId !== userDealerId) {
      throw new ForbiddenException("Unauthorized access to this device.");
    }

    // Flattened onto the response the same way CustomerService.getCustomer already does it,
    // rather than making every caller dig through customer.documents themselves.
    const livePhoto = device.customer?.documents?.find((d) => d.documentType === "Live Photo");

    return {
      ...device,
      customer: device.customer ? { ...device.customer, photoUrl: livePhoto?.fileUrl || null } : null,
    };
  }

  /**
   * Dealer-initiated payment reminder — a real, user-visible push to the customer's own
   * financed device (see FirebaseService#sendPaymentReminder). Fully manual/on-demand: the
   * dealer decides when to send it, there's no due-date tracking behind this.
   */
  async sendPaymentReminder(
    tenantId: string,
    userDealerId: string | undefined,
    id: string,
    actor: { userId: string; email: string }
  ) {
    const device = await prisma.device.findFirst({
      where: { id, tenantId, deletedAt: null },
    });

    if (!device) {
      throw new NotFoundException("Device not found.");
    }
    if (userDealerId && device.dealerId !== userDealerId) {
      throw new ForbiddenException("Unauthorized access to this device.");
    }
    if (device.enrollmentStatus !== "ENROLLED") {
      throw new BadRequestException("Device must be enrolled before a reminder can be sent.");
    }

    const sent = await firebaseService.sendPaymentReminder(device.fcmToken, device.id);
    if (!sent) {
      throw new BadRequestException("Failed to send reminder — the device may be offline or its push token is stale.");
    }

    await this.addTimelineEvent(
      device.id,
      "payment.reminder_sent",
      `Payment reminder sent by ${actor.email}`,
      "PAYMENT",
      actor
    );

    return { sent: true };
  }

  async updateDevice(
    id: string,
    tenantId: string,
    data: any,
    userDealerId: string | undefined,
    actor: { userId: string; email: string },
    isSuperAdmin: boolean = false
  ) {
    const device = await this.getDevice(id, tenantId, userDealerId);

    // serialNumber is Super-Admin-only for iOS devices — a wrong serial typed at stock-in
    // breaks DEP/ABM assignment and the .mobileconfig's device matching, and this was the one
    // field a dealer kept mistyping, needing a direct fix every time. Android is untouched:
    // its serial isn't load-bearing for anything in the enrollment flow the way iOS's is, so
    // there's no reason to lock dealers out of correcting it there. Silently dropped rather
    // than rejecting the whole request, same as customerId/loanId below.
    if (device.platform === "IOS" && !isSuperAdmin) {
      delete data.serialNumber;
    }

    // IMEI/serial are only safe to change while the device hasn't been handed to a customer —
    // once enrollment has happened, these values are the join key MDM/heartbeat/DEP flows use
    // to recognize the device, and rewriting them out from under an active enrollment would
    // desync the agent app from the backend. Mirrors archiveDevice()'s own "In Stock" gate.
    const editingIdentifiers =
      data.imei1 !== undefined ||
      data.imei2 !== undefined ||
      data.serialNumber !== undefined ||
      data.platform !== undefined;
    if (editingIdentifiers && device.status !== "In Stock" && !isSuperAdmin) {
      throw new BadRequestException(
        `IMEI / serial number / platform can only be edited while the device is "In Stock" — this device is ${device.status}.`
      );
    }

    // iOS devices must keep a serial number — it's the only identifier ABM/DEP can match on.
    // Block a switch to iOS (via data.platform) or a serial clear that would leave an iOS row
    // without one. data.serialNumber may already have been dropped above for a dealer editing an
    // existing iOS device, so fall back to the stored value when deciding.
    const resultingPlatform = data.platform ?? device.platform;
    const resultingSerial = data.serialNumber ?? device.serialNumber;
    if (resultingPlatform === "IOS" && !resultingSerial) {
      throw new BadRequestException("A serial number is required for iPhone (iOS) devices.");
    }

    // status/isArchived were accepted by updateDeviceSchema but silently dropped here — the
    // validator promised more than this ever applied. Plain field writes, not gated through
    // changeStatus()'s transition graph: that graph is the older 12-state lifecycle machine
    // (see getDealerUsage's own comment on it being superseded), inapplicable to the real
    // "In Stock"/"Assigned"/"Locked"/"Released" vocabulary the command pipeline actually uses.
    const updateData: Prisma.DeviceUpdateInput = {
      imei1: data.imei1,
      imei2: data.imei2,
      serialNumber: data.serialNumber,
      platform: data.platform,
      androidVersion: data.androidVersion,
      status: data.status,
      isArchived: data.isArchived,
      enrollmentStatus: data.enrollmentStatus,
      udid: data.udid,
      enrolledAt: data.enrolledAt,
      updatedBy: actor.userId,
      // Incident-correction only — see updateDeviceSchema's comment on customerId/loanId.
      ...(data.customerId ? { customer: { connect: { id: data.customerId } } } : {}),
      ...(data.loanId !== undefined
        ? { loan: data.loanId ? { connect: { id: data.loanId } } : { disconnect: true } }
        : {}),
    };

    return prisma.device.update({
      where: { id },
      data: updateData,
    });
  }

  async changeStatus(
    id: string,
    tenantId: string,
    newStatus: string,
    reason: string,
    remarks: string | undefined | null,
    userDealerId: string | undefined,
    actor: { userId: string; email: string }
  ) {
    const device = await this.getDevice(id, tenantId, userDealerId);
    const oldStatus = device.status as DeviceStatus;
    const targetStatus = newStatus as DeviceStatus;

    if (oldStatus === targetStatus) {
      throw new BadRequestException(`Device is already in ${targetStatus} status.`);
    }

    if (!isValidTransition(oldStatus, targetStatus)) {
      throw new BadRequestException(
        `Invalid status transition: cannot change status from "${oldStatus}" directly to "${targetStatus}".`
      );
    }

    const updateData: Prisma.DeviceUpdateInput = {
      status: targetStatus,
      updatedBy: actor.userId,
    };

    if (targetStatus === "In Stock" && (oldStatus === "Assigned" || oldStatus === "Enrolled" || oldStatus === "Active" || oldStatus === "EMI Locked")) {
      updateData.customer = { disconnect: true };
      updateData.loan = { disconnect: true };

      const activeAssignment = await prisma.deviceAssignment.findFirst({
        where: { deviceId: id, status: "Active" },
      });
      if (activeAssignment) {
        await prisma.deviceAssignment.update({
          where: { id: activeAssignment.id },
          data: {
            releasedAt: new Date(),
            status: "Released",
            remarks: remarks || `Status changed to In Stock via ${reason}.`,
          },
        });
      }
    }

    const updated = await prisma.device.update({
      where: { id },
      data: updateData,
    });

    await prisma.deviceStatusHistory.create({
      data: {
        deviceId: id,
        previousStatus: oldStatus,
        newStatus: targetStatus,
        changedBy: actor.email,
        reason,
        remarks: remarks || null,
      },
    });

    let category = "INVENTORY";
    if (targetStatus === "Assigned" || targetStatus === "Released" || targetStatus === "Returned") {
      category = "ASSIGNMENT";
    } else if (targetStatus === "EMI Locked" || targetStatus === "Temporarily Unlocked") {
      category = "SECURITY";
    } else if (targetStatus === "Enrolled" || targetStatus === "Active") {
      category = "ANDROID";
    }

    await this.addTimelineEvent(
      id,
      "Status Changed",
      `Status transitioned from "${oldStatus}" to "${targetStatus}" due to: ${reason}.`,
      category,
      actor,
      { reason, remarks }
    );

    await prisma.auditLog.create({
      data: {
        tenantId,
        actorType: "user",
        actorId: actor.userId,
        actorEmail: actor.email,
        action: "device.status_changed",
        targetId: id,
        category: "device",
        ipAddress: "127.0.0.1",
        details: { oldStatus, targetStatus, reason },
      },
    });

    await eventDispatcher.publish("device.status_changed", {
      tenantId,
      event: "device.status_changed",
      module: "DEVICE",
      category: "DEVICE",
      data: {
        id,
        deviceCode: updated.deviceCode,
        serialNumber: updated.serialNumber,
        previousStatus: oldStatus,
        status: targetStatus,
        reason,
        remarks,
      },
      actor,
    });

    if (targetStatus === "In Stock" && (oldStatus === "Assigned" || oldStatus === "Enrolled" || oldStatus === "Active" || oldStatus === "EMI Locked")) {
      await eventDispatcher.publish("device.released", {
        tenantId,
        event: "device.released",
        module: "DEVICE",
        category: "DEVICE",
        data: updated,
        actor,
      });
    }

    return updated;
  }

  async assignDevice(
    id: string,
    tenantId: string,
    payload: { customerId: string; loanId?: string | null; remarks?: string },
    userDealerId: string | undefined,
    actor: { userId: string; email: string }
  ) {
    const device = await this.getDevice(id, tenantId, userDealerId);

    if (device.status !== "In Stock" && device.status !== "Reserved") {
      throw new BadRequestException(`Cannot assign device from status ${device.status}.`);
    }

    const customer = await prisma.customer.findFirst({
      where: { id: payload.customerId, tenantId, deletedAt: null },
    });
    if (!customer) {
      throw new NotFoundException("Customer profile not found.");
    }

    let loan = null;
    if (payload.loanId) {
      loan = await prisma.loan.findFirst({
        where: { id: payload.loanId, customerId: customer.id, tenantId, deletedAt: null },
      });
      if (!loan) {
        throw new NotFoundException("Loan contract mismatch.");
      }
    }

    const assignment = await prisma.deviceAssignment.create({
      data: {
        deviceId: id,
        customerId: customer.id,
        loanId: loan ? loan.id : null,
        status: "Active",
        remarks: payload.remarks || null,
        createdBy: actor.email,
      },
    });

    await prisma.device.update({
      where: { id },
      data: {
        status: "Assigned",
        customer: { connect: { id: customer.id } },
        loan: loan ? { connect: { id: loan.id } } : undefined,
        updatedBy: actor.userId,
      },
    });

    await prisma.deviceStatusHistory.create({
      data: {
        deviceId: id,
        previousStatus: device.status,
        newStatus: "Assigned",
        changedBy: actor.email,
        reason: "Borrower Handoff",
        remarks: payload.remarks || `Assigned to customer ${customer.name}.`,
      },
    });

    await this.addTimelineEvent(
      id,
      "Assigned To Customer",
      `Device assigned to Customer ${customer.name} (${customer.customerCode}).`,
      "ASSIGNMENT",
      actor
    );

    await eventDispatcher.publish("device.assigned", {
      tenantId,
      event: "device.assigned",
      module: "DEVICE",
      category: "DEVICE",
      data: {
        id,
        deviceCode: device.deviceCode,
        serialNumber: device.serialNumber,
        customerId: customer.id,
        loanId: loan ? loan.id : null,
      },
      actor,
    });

    return assignment;
  }

  async releaseDevice(
    id: string,
    tenantId: string,
    remarks: string,
    userDealerId: string | undefined,
    actor: { userId: string; email: string }
  ) {
    return this.changeStatus(id, tenantId, "In Stock", "De-allocation", remarks, userDealerId, actor);
  }

  async archiveDevice(id: string, tenantId: string, userDealerId: string | undefined, actor: { userId: string; email: string }) {
    const device = await this.getDevice(id, tenantId, userDealerId);

    // This had no status guard before — any device, including a fully Assigned one with a live
    // loan, could be archived through this same endpoint. Scoped to "In Stock" status only
    // (a device can legitimately have a customer linked while still In Stock, ahead of
    // activation — that's fine and expected here, status is the only thing that matters).
    if (device.status !== "In Stock") {
      throw new BadRequestException(
        `Only devices with "In Stock" status can be deleted this way — this device is ${device.status}.`
      );
    }

    const updated = await prisma.device.update({
      where: { id },
      data: { isArchived: true },
    });

    await this.addTimelineEvent(
      id,
      "Device Archived",
      "Asset archived. Removed from active listings but preserved in history.",
      "INVENTORY",
      actor
    );

    await prisma.deviceInventoryLog.create({
      data: {
        deviceId: id,
        logType: "Archive",
        description: "Device moved to archive.",
        loggedBy: actor.email,
      },
    });

    return updated;
  }

  // Archiving had no undo — a real gap, since the only two ways a device leaves an active
  // listing (archive vs. delete) shouldn't behave asymmetrically. Mirrors archiveDevice() above.
  async unarchiveDevice(id: string, tenantId: string, userDealerId: string | undefined, actor: { userId: string; email: string }) {
    await this.getDevice(id, tenantId, userDealerId);

    const updated = await prisma.device.update({
      where: { id },
      data: { isArchived: false },
    });

    await this.addTimelineEvent(
      id,
      "Device Unarchived",
      "Asset restored to active listings.",
      "INVENTORY",
      actor
    );

    await prisma.deviceInventoryLog.create({
      data: {
        deviceId: id,
        logType: "Unarchive",
        description: "Device restored from archive.",
        loggedBy: actor.email,
      },
    });

    return updated;
  }

  async listDevices(tenantId: string, queryParams: any, userDealerId?: string) {
    const page = Math.max(1, parseInt(queryParams.page, 10) || 1);
    const limit = Math.max(1, parseInt(queryParams.limit, 10) || 10);
    const search = queryParams.search ? String(queryParams.search).trim() : "";
    const status = queryParams.status ? String(queryParams.status).trim() : "";
    const kpi = queryParams.kpi ? String(queryParams.kpi).trim() : "";
    const dealerId = queryParams.dealerId ? String(queryParams.dealerId).trim() : "";
    const brandId = queryParams.brandId ? String(queryParams.brandId).trim() : "";
    const modelId = queryParams.modelId ? String(queryParams.modelId).trim() : "";
    const customerId = queryParams.customerId ? String(queryParams.customerId).trim() : "";

    const where: Prisma.DeviceWhereInput = {
      tenantId,
      deletedAt: null,
    };

    if (queryParams.includeArchived === "true") {
      // fetch both
    } else if (queryParams.onlyArchived === "true") {
      where.isArchived = true;
    } else {
      where.isArchived = false;
    }

    if (userDealerId) {
      where.dealerId = userDealerId;
    } else if (dealerId && dealerId !== "all") {
      where.dealerId = dealerId;
    } else {
      // Only in the broad "every dealer" admin view — explicitly filtering by a test dealer's
      // own ID (or a dealer-staff session scoped to one) still shows their real devices, since
      // this is about keeping demo activity out of tenant-wide aggregates, not hiding it
      // outright.
      where.dealer = { isTestAccount: false };
    }

    // KPI-card click-through filters — mirrors bi.service.ts's getMinimalSummary definitions
    // exactly, so clicking a KPI on the Devices tab shows precisely the devices behind that
    // number. "enrolled" filters by enrolledAt (lifetime, survives release) rather than status,
    // since there's no single status value for "ever enrolled."
    if (kpi === "enrolled") {
      where.enrolledAt = { not: null };
    } else if (kpi === "locked") {
      where.status = "Locked";
      where.enrollmentStatus = "ENROLLED";
    } else if (kpi === "unlocked") {
      where.status = "Assigned";
      where.enrollmentStatus = "ENROLLED";
    } else if (kpi === "released") {
      where.status = "Released";
    } else if (status && status !== "all") {
      where.status = status;
    }

    // Lets the dealer app resolve "this customer's device" from a customer row (e.g. tapping a
    // customer in the Customers tab to jump straight to DeviceDetail) without a fuzzy name
    // search. A customer can have more than one Device row over time (replacements/re-loans),
    // so callers relying on a single result should pair this with `limit=1` and `orderBy`
    // (defaults to createdAt desc below) to get the most recent one.
    if (customerId) {
      where.customerId = customerId;
    }

    // Filter by Brand/Model
    if (brandId && brandId !== "all") {
      where.variant = {
        model: { brandId },
      };
    }
    if (modelId && modelId !== "all") {
      where.variant = {
        modelId,
      };
    }

    if (search) {
      where.OR = [
        { deviceCode: { contains: search, mode: "insensitive" } },
        { imei1: { contains: search, mode: "insensitive" } },
        { imei2: { contains: search, mode: "insensitive" } },
        { serialNumber: { contains: search, mode: "insensitive" } },
        { brandName: { contains: search, mode: "insensitive" } },
        { modelName: { contains: search, mode: "insensitive" } },
        { variant: { model: { brand: { name: { contains: search, mode: "insensitive" } } } } },
        { variant: { model: { modelName: { contains: search, mode: "insensitive" } } } },
        { variant: { ram: { contains: search, mode: "insensitive" } } },
        { variant: { storage: { contains: search, mode: "insensitive" } } },
        { variant: { color: { contains: search, mode: "insensitive" } } },
        { customer: { name: { contains: search, mode: "insensitive" } } },
        { loan: { loanCode: { contains: search, mode: "insensitive" } } },
      ];
    }

    const total = await prisma.device.count({ where });
    const devices = await prisma.device.findMany({
      where,
      take: limit,
      skip: (page - 1) * limit,
      orderBy: { createdAt: "desc" },
      include: {
        dealer: true,
        customer: true,
        loan: true,
        variant: {
          include: {
            model: { include: { brand: true } },
          },
        },
      },
    });

    return {
      devices,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    };
  }

  async addDeviceNote(
    deviceId: string,
    tenantId: string,
    noteText: string,
    category: string,
    actor: { userId: string; email: string }
  ) {
    await this.getDevice(deviceId, tenantId);

    const note = await prisma.deviceNote.create({
      data: {
        deviceId,
        note: noteText,
        category: category || "GENERAL",
        createdBy: actor.email,
      },
    });

    await this.addTimelineEvent(
      deviceId,
      "Note Added",
      `Operational note added under category ${category || "GENERAL"}.`,
      "SYSTEM",
      actor
    );

    return note;
  }

  async deleteDeviceNote(deviceId: string, noteId: string, tenantId: string) {
    await this.getDevice(deviceId, tenantId);
    await prisma.deviceNote.update({
      where: { id: noteId },
      data: { deletedAt: new Date() },
    });
  }

  async triggerCommand(
    deviceId: string,
    tenantId: string,
    commandType: string,
    payload: any,
    actor: { userId: string; email: string }
  ) {
    await this.getDevice(deviceId, tenantId);

    const cmd = await prisma.deviceCommand.create({
      data: {
        deviceId,
        commandType,
        payload: payload || {},
        status: "PENDING",
        triggeredBy: actor.email,
      },
    });

    await this.addTimelineEvent(
      deviceId,
      `Command Triggered: ${commandType}`,
      `Remote command ${commandType} has been queued.`,
      "SECURITY",
      actor
    );

    return cmd;
  }

  async getReleaseStatus(tenantId: string) {
    const commands = await prisma.deviceCommand.findMany({
      where: {
        commandType: "RELEASE_DEVICE",
        device: { tenantId },
      },
      include: { device: true },
      orderBy: { createdAt: "desc" },
    });
    return commands;
  }

  async retryReleaseCommand(tenantId: string, commandId: string, actor: { userId: string; email: string }) {
    const command = await prisma.deviceCommand.findFirst({
      where: {
        id: commandId,
        commandType: "RELEASE_DEVICE",
        device: { tenantId },
      },
      include: { device: true },
    });

    if (!command) {
      throw new NotFoundException("Release command not found.");
    }

    if (command.retries >= command.maxRetries) {
      throw new BadRequestException("Maximum retry attempts reached for this command.");
    }

    const updatedCommand = await prisma.deviceCommand.update({
      where: { id: commandId },
      data: {
        status: "Pending",
        retries: command.retries + 1,
        sentAt: null,
        acknowledgedAt: null,
        completedAt: null,
      },
    });

    await this.addTimelineEvent(
      command.deviceId,
      "Command Retried: RELEASE_DEVICE",
      `Release command retry attempt #${updatedCommand.retries} triggered.`,
      "SECURITY",
      actor
    );

    return updatedCommand;
  }

  async getReleaseHistory(tenantId: string) {
    return prisma.deviceCommand.findMany({
      where: {
        commandType: "RELEASE_DEVICE",
        device: { tenantId },
      },
      include: { device: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async getReleaseTimeline(tenantId: string, deviceId: string) {
    return prisma.deviceTimeline.findMany({
      where: {
        deviceId,
        category: { in: ["LIFECYCLE", "COMMAND"] },
        device: { tenantId },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  async getReleaseDetails(tenantId: string, commandId: string) {
    const command = await prisma.deviceCommand.findFirst({
      where: {
        id: commandId,
        commandType: "RELEASE_DEVICE",
        device: { tenantId },
      },
      include: { device: true },
    });

    if (!command) {
      throw new NotFoundException("Release command not found.");
    }

    return command;
  }

  async enrollDevice(
    tenantId: string,
    userDealerId: string | undefined,
    payload: any,
    actor: { userId: string; email: string }
  ) {
    const { customerId, deviceId, platform, imei, imei2, serialNumber, brand, model } = payload;

    const customer = await prisma.customer.findFirst({
      where: {
        id: customerId,
        tenantId,
        ...(userDealerId ? { dealerId: userDealerId } : {}),
        deletedAt: null,
      },
      include: { dealer: true },
    });

    if (!customer) {
      throw new NotFoundException("Customer not found or unauthorized for this dealer store.");
    }

    let whereClause: any = { tenantId, deletedAt: null };
    if (userDealerId) {
      whereClause.dealerId = userDealerId;
    }

    if (deviceId) {
      whereClause.id = deviceId;
    } else if (imei) {
      whereClause.OR = [{ imei1: imei }, { imei2: imei }];
    } else if (serialNumber) {
      whereClause.serialNumber = serialNumber;
    } else {
      throw new BadRequestException("Must provide deviceId, imei, or serialNumber to identify target device");
    }

    let device = await prisma.device.findFirst({
      where: whereClause,
      include: { variant: { include: { model: { include: { brand: true } } } } },
    });

    // Device-enrollment quota, split by platform since Android (₹150/device) and iOS
    // (₹250/device) are priced differently — admin raises either manually after being paid
    // offline; see Dealer.androidEnrollmentLimit/iosEnrollmentLimit. Checked against
    // currently-ENROLLED devices of that platform for this dealer, not total devices ever
    // created, and not combined across platforms.
    //
    // Distributors share ONE pool per platform between their own direct enrollments and
    // everything they've allocated to their connector dealers (Dealer.connectors) — an
    // allocation counts against the pool immediately, regardless of whether the connector has
    // actually used it yet, so it's summed here alongside this dealer's own enrolled count.
    const enrollmentLimit = platform === "IOS" ? customer.dealer.iosEnrollmentLimit : customer.dealer.androidEnrollmentLimit;
    // isArchived: false — archiving a device (e.g. clearing a test device between demo runs)
    // doesn't touch enrollmentStatus, so without this an archived-but-never-released device
    // silently keeps occupying a quota slot forever. Confirmed live: an archived iOS test
    // device still showed as "1 iOS enrolled" in the dealer app after being archived.
    //
    // id: { not: device.id } when a device already matched above — re-enrolling a device that's
    // stuck showing ENROLLED (e.g. the customer factory-reset it, which never flips this status
    // back since nothing detects that server-side — see DeviceDetailScreen's re-enroll action)
    // would otherwise count that same device against itself and wrongly report the dealer as at
    // their limit, even though this enrollment replaces rather than adds to their usage.
    const enrolledCount = await prisma.device.count({
      where: {
        tenantId,
        dealerId: customer.dealerId,
        platform,
        // A slot is consumed once a device has ever enrolled (enrolledAt) — releasing it or the
        // customer removing NexLock's management doesn't hand the enrollment back to the dealer,
        // since the enrollment fee was already paid for that device.
        // Dealer.countPendingAssignedAsQuotaUsed (opt-in, off by default) additionally counts a
        // device still PENDING but already tied to a real customer — a specific case where a
        // dealer had devices already promised to customers who hadn't finished installing the
        // profile, and could otherwise keep generating new sessions past their real limit.
        OR: [
          { enrollmentStatus: "ENROLLED" },
          { status: "Released" },
          { enrolledAt: { not: null } },
          ...(customer.dealer.countPendingAssignedAsQuotaUsed
            ? [{ enrollmentStatus: "PENDING", customerId: { not: null } }]
            : []),
        ],
        isArchived: false,
        deletedAt: null,
        ...(device ? { id: { not: device.id } } : {}),
      },
    });
    let allocatedToConnectors = 0;
    if (customer.dealer.isDistributor) {
      const agg = await prisma.dealer.aggregate({
        where: { distributorId: customer.dealerId },
        _sum: { androidEnrollmentLimit: true, iosEnrollmentLimit: true },
      });
      allocatedToConnectors = (platform === "IOS" ? agg._sum.iosEnrollmentLimit : agg._sum.androidEnrollmentLimit) ?? 0;
    }
    const totalUsed = enrolledCount + allocatedToConnectors;
    if (totalUsed >= enrollmentLimit) {
      throw new ConflictException(
        `${platform === "IOS" ? "iOS" : "Android"} device enrollment limit reached for this dealer (${totalUsed}/${enrollmentLimit} used${allocatedToConnectors ? `, including ${allocatedToConnectors} allocated to connector dealers` : ""}). Contact NexLock to increase the limit.`
      );
    }

    if (!device) {
      // No central inventory gate — dealers source their own stock. If an explicit deviceId
      // was given it must already exist (real error); otherwise, register the device on the
      // spot from the IMEI the dealer just typed in, scoped to this loan's dealer.
      if (deviceId) {
        throw new NotFoundException("Target device not found in inventory.");
      }
      if (!imei) {
        throw new BadRequestException("IMEI is required to register a new device during enrollment.");
      }
      // iOS devices still have a real, dealer-readable IMEI (printed on the box/SIM tray) — it's
      // only the *UDID* that software can't read, not the IMEI, so imei1 stays required for both
      // platforms. serialNumber is the ADDITIONAL requirement for iOS: DEP assignment
      // (mdm-ios.routes.ts's assign-dep) matches devices by serial number, so a serial-less iOS
      // device could never be zero-touch enrolled later.
      if (platform === "IOS" && !serialNumber) {
        throw new BadRequestException("Serial number is required to register a new iOS device.");
      }

      // Tenant-wide (not dealer-scoped) conflict check: the same physical IMEI can't be
      // registered under two different dealers.
      const conflict = await prisma.device.findFirst({
        where: { tenantId, deletedAt: null, OR: [{ imei1: imei }, { imei2: imei }] },
      });
      if (conflict) {
        throw new ConflictException("This IMEI is already registered under a different dealer store.");
      }

      const deviceCode = await this.generateDeviceCode(tenantId);
      device = await prisma.device.create({
        data: {
          tenantId,
          deviceCode,
          platform,
          imei1: imei,
          imei2: imei2 || null,
          serialNumber: serialNumber || null,
          brandName: brand || null,
          modelName: model || null,
          status: "In Stock",
          dealerId: customer.dealerId,
          createdBy: actor.userId,
        },
        include: { variant: { include: { model: { include: { brand: true } } } } },
      });

      await prisma.deviceStatusHistory.create({
        data: {
          deviceId: device.id,
          previousStatus: null,
          newStatus: "In Stock",
          changedBy: actor.email,
          reason: "Dealer Enrollment",
          remarks: "Device self-registered by dealer during enrollment (no central inventory).",
        },
      });

      await this.addTimelineEvent(
        device.id,
        "Device Added",
        `Device self-registered by dealer during enrollment (IMEI ${imei}).`,
        "INVENTORY",
        actor
      );
    }

    // Check device availability status
    if (device.status === "Assigned" && device.customerId && device.customerId !== customer.id) {
      throw new ConflictException("This device is already assigned to a different customer.");
    }

    // A Loan record is still required by EnrollmentSession's schema (non-nullable relation),
    // but loan/EMI management is invisible now — no app surfaces this record or lets anyone
    // edit it. Created directly (not via LoanService#createLoan) to skip that service's
    // interest-calculation/validation pipeline, which is only meaningful for a loan a human
    // is actually reviewing.
    const loanCode = await this.generateInternalLoanCode(tenantId);
    const now = new Date();
    const loanEnd = new Date(now);
    loanEnd.setMonth(loanEnd.getMonth() + 12);
    const principal = device.sellingPrice ? new Prisma.Decimal(device.sellingPrice) : new Prisma.Decimal(0);

    const internalLoan = await prisma.loan.create({
      data: {
        tenantId,
        loanCode,
        customerId: customer.id,
        dealerId: customer.dealerId,
        principalAmount: principal,
        downPayment: new Prisma.Decimal(0),
        financedAmount: principal,
        interestRate: new Prisma.Decimal(0),
        processingFee: new Prisma.Decimal(0),
        tenure: 12,
        emiAmount: new Prisma.Decimal(0),
        loanStart: now,
        loanEnd,
        status: "Active",
        remarks: "Auto-generated internally by device enrollment — not a user-managed loan.",
        createdBy: actor.userId,
        updatedBy: actor.userId,
      },
    });

    // device.platform (from the DB, not the raw request) is the source of truth for an
    // already-existing device — avoids a mismatch if a caller's platform field disagreed with
    // what the device was actually registered as.
    const isIos = device.platform === "IOS";

    // Delegated to the platform's own provider — real AOSP QR-based Device Owner provisioning
    // for Android (current-mdm.provider.ts), SCEP+MDM .mobileconfig for iOS (apple-mdm.provider.ts).
    const enrollment = isIos
      ? await appleMdmProvider.generateEnrollmentPayload({
          tenantId,
          dealerId: customer.dealerId,
          loanId: internalLoan.id,
          deviceId: device.id,
          imei: device.imei1,
        })
      : await deviceManagementProvider.generateEnrollmentPayload({
          tenantId,
          dealerId: customer.dealerId,
          loanId: internalLoan.id,
          deviceId: device.id,
          imei: device.imei1,
          brandName: device.brandName,
        });

    if (isIos !== (enrollment.type === "IOS_MOBILECONFIG")) {
      throw new InternalServerError(`Enrollment payload type ${enrollment.type} does not match device platform ${device.platform}.`);
    }

    // Create Enrollment Session record — qrPayload holds an AOSP QR JSON string for Android or
    // the raw .mobileconfig XML for iOS (same non-nullable String column reused either way, same
    // pattern ios-enrollment.service.ts's own manual flow already established).
    const session = await prisma.enrollmentSession.create({
      data: {
        tenantId,
        dealerId: customer.dealerId,
        loanId: internalLoan.id,
        deviceId: device.id,
        otp: enrollment.type === "AOSP_QR" ? enrollment.otp ?? null : null,
        enrollmentToken: enrollment.type === "AOSP_QR" ? enrollment.enrollmentToken ?? null : null,
        qrPayload: enrollment.type === "AOSP_QR" ? enrollment.qrPayload : enrollment.mobileConfigXml,
        status: "PENDING",
        createdBy: actor.userId,
        expiresAt: enrollment.expiresAt,
      },
    });

    // Link device to customer/dealer (loanId is set too, purely to satisfy the FK — nothing
    // reads Device.loanId as a meaningful business field going forward). enrollmentStatus is only
    // downgraded to PENDING if the device isn't already ENROLLED — regenerating a session for an
    // already-enrolled device (e.g. a dealer re-opening the QR screen) must not silently disable
    // its remote commands, since an already-provisioned physical device has no reason to redo the
    // handshake and would otherwise get stuck PENDING forever.
    await prisma.device.update({
      where: { id: device.id },
      data: {
        loanId: internalLoan.id,
        customerId: customer.id,
        dealerId: customer.dealerId,
        ...(device.enrollmentStatus === "ENROLLED" ? {} : { enrollmentStatus: "PENDING" }),
      },
    });

    await this.addTimelineEvent(
      device.id,
      "device.enrollment_requested",
      `Enrollment session generated by ${actor.email} for customer ${customer.name}`,
      "MDM",
      actor,
      { sessionId: session.id, enrollmentToken: session.enrollmentToken, expiresAt: session.expiresAt }
    );

    return {
      sessionId: session.id,
      platform: device.platform,
      otp: session.otp,
      enrollmentToken: session.enrollmentToken,
      expiresAt: session.expiresAt,
      qrPayload: session.qrPayload,
      mobileConfigDownloadUrl: isIos ? `/api/v1/mdm-ios/enrollment-sessions/${session.id}/mobileconfig` : null,
      device: {
        id: device.id,
        deviceCode: device.deviceCode,
        imei1: device.imei1,
        serialNumber: device.serialNumber,
      },
      customer: {
        id: customer.id,
        name: customer.name,
      },
    };
  }

  /**
   * Dealer-scoped device-enrollment usage, broken out per platform since Android and iOS now
   * have separate quotas (see Dealer.androidEnrollmentLimit/iosEnrollmentLimit). Uses the
   * command-pipeline's status vocabulary ("Locked"/"Assigned"/"Released", written by
   * command.service.ts#acknowledgeCommand) as the single source of truth — not the older
   * 12-state lifecycle machine's "EMI Locked"/"Temporarily Unlocked" strings, which the removed
   * admin lifecycle UI used and nothing else needs to match going forward.
   */
  async getDealerUsage(tenantId: string, dealerId: string) {
    const dealer = await prisma.dealer.findFirst({
      where: { id: dealerId, tenantId, deletedAt: null },
    });
    if (!dealer) {
      throw new NotFoundException("Dealer not found");
    }

    // Locked/unlocked require enrollmentStatus: "ENROLLED" too, not just a matching status
    // string — found via testing that devices seeded/created outside the real enrollment
    // flow can carry a stale "Assigned" status with no real enrollment behind it, which would
    // otherwise inflate the "unlocked" count. Released is intentionally not filtered the same
    // way: RELEASE_DEVICE's ack handler clears enrollmentStatus to null by design, so a real
    // released device would incorrectly disappear from its own count under that filter.
    // isArchived: false on the active-usage counts (used/locked/unlocked) — same reasoning as
    // enrollDevice()'s quota check just above: archiving a device doesn't clear
    // enrollmentStatus, so without this an archived device keeps inflating "used" forever.
    // released is left unfiltered, matching its existing enrollmentStatus exemption above.
    const countsFor = async (platform: "ANDROID" | "IOS") => {
      const [used, locked, unlocked, released] = await Promise.all([
        // Dealer.countPendingAssignedAsQuotaUsed (opt-in, off by default) additionally counts a
        // device still PENDING but already tied to a real customer — same special case as
        // enrollDevice()'s own quota gate above; kept in sync so the dealer app's own KPI never
        // shows different "used" math than what actually blocks a new enrollment.
        prisma.device.count({
          where: {
            tenantId,
            dealerId,
            platform,
            OR: [
              { enrollmentStatus: "ENROLLED" },
              { status: "Released" },
              { enrolledAt: { not: null } },
              ...(dealer.countPendingAssignedAsQuotaUsed
                ? [{ enrollmentStatus: "PENDING", customerId: { not: null } }]
                : []),
            ],
            isArchived: false,
            deletedAt: null,
          },
        }),
        prisma.device.count({ where: { tenantId, dealerId, platform, status: "Locked", enrollmentStatus: "ENROLLED", isArchived: false, deletedAt: null } }),
        prisma.device.count({ where: { tenantId, dealerId, platform, status: "Assigned", enrollmentStatus: "ENROLLED", isArchived: false, deletedAt: null } }),
        prisma.device.count({ where: { tenantId, dealerId, platform, status: "Released", deletedAt: null } }),
      ]);
      return { used, locked, unlocked, released };
    };

    const [android, ios] = await Promise.all([countsFor("ANDROID"), countsFor("IOS")]);
    const androidUsage = { limit: dealer.androidEnrollmentLimit, ...android };
    const iosUsage = { limit: dealer.iosEnrollmentLimit, ...ios };

    return {
      // Legacy flat shape, kept equal to the Android numbers — dealers on an old app build
      // (predating this platform split) read these fields directly and would otherwise see 0
      // for everything, since Android was always the only real platform in production before
      // now. Remove once every dealer is confirmed on a build that reads android/ios instead.
      ...androidUsage,
      android: androidUsage,
      ios: iosUsage,
    };
  }
}

export const deviceService = new DeviceService();

