import { Decimal } from "@prisma/client/runtime/library";
import { prisma } from "../../config/db";
import { eventDispatcher } from "../../events/event-dispatcher";

export class SettingsService {
  public async get(tenantId: string) {
    let settings = await prisma.platformSetting.findUnique({ where: { tenantId } });

    // Initialise defaults on first access
    if (!settings) {
      settings = await prisma.platformSetting.create({ data: { tenantId } });
    }

    return this.serialize(settings);
  }

  public async update(tenantId: string, data: any, actor: { userId: string; email: string }) {
    const current = await this.get(tenantId);

    const updated = await prisma.platformSetting.update({
      where: { tenantId },
      data: {
        platformName: data.platformName,
        companyLogo: data.companyLogo,
        timezone: data.timezone,
        currency: data.currency,
        dateFormat: data.dateFormat,
        defaultLoanDuration: data.defaultLoanDuration,
        gracePeriod: data.gracePeriod,
        defaultPenalty: data.defaultPenalty !== undefined ? new Decimal(data.defaultPenalty) : undefined,
        allowPartialPayments: data.allowPartialPayments,
        autoCloseCompletedLoan: data.autoCloseCompletedLoan,
        emailNotifications: data.emailNotifications,
        smsNotifications: data.smsNotifications,
        pushNotifications: data.pushNotifications,
        heartbeatInterval: data.heartbeatInterval,
        offlineTimeout: data.offlineTimeout,
        locationUpdateInterval: data.locationUpdateInterval,
        commandRetryCount: data.commandRetryCount,
        commandTimeout: data.commandTimeout,
        passwordPolicy: data.passwordPolicy,
        sessionTimeout: data.sessionTimeout,
        maxLoginAttempts: data.maxLoginAttempts,
        auditLogRetention: data.auditLogRetention,
        reportRetention: data.reportRetention,
        dealerAppMinVersionCode: data.dealerAppMinVersionCode,
        dealerAppLatestVersionCode: data.dealerAppLatestVersionCode,
        dealerAppLatestVersionName: data.dealerAppLatestVersionName,
        dealerAppPlayStoreUrl: data.dealerAppPlayStoreUrl,
        dealerAppUpdateMessage: data.dealerAppUpdateMessage,
      },
    });

    await eventDispatcher.publish("platform.settings.updated", {
      tenantId,
      event: "platform.settings.updated",
      module: "SETTINGS",
      category: "SYSTEM",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: updated.id,
        previousValue: current,
        newValue: this.serialize(updated),
      },
    });

    return this.serialize(updated);
  }

  private serialize(s: any) {
    return {
      platformName: s.platformName,
      companyLogo: s.companyLogo,
      timezone: s.timezone,
      currency: s.currency,
      dateFormat: s.dateFormat,
      defaultLoanDuration: s.defaultLoanDuration,
      gracePeriod: s.gracePeriod,
      defaultPenalty: Number(s.defaultPenalty),
      allowPartialPayments: s.allowPartialPayments,
      autoCloseCompletedLoan: s.autoCloseCompletedLoan,
      emailNotifications: s.emailNotifications,
      smsNotifications: s.smsNotifications,
      pushNotifications: s.pushNotifications,
      heartbeatInterval: s.heartbeatInterval,
      offlineTimeout: s.offlineTimeout,
      locationUpdateInterval: s.locationUpdateInterval,
      commandRetryCount: s.commandRetryCount,
      commandTimeout: s.commandTimeout,
      passwordPolicy: s.passwordPolicy,
      sessionTimeout: s.sessionTimeout,
      maxLoginAttempts: s.maxLoginAttempts,
      auditLogRetention: s.auditLogRetention,
      reportRetention: s.reportRetention,
      dealerAppMinVersionCode: s.dealerAppMinVersionCode,
      dealerAppLatestVersionCode: s.dealerAppLatestVersionCode,
      dealerAppLatestVersionName: s.dealerAppLatestVersionName,
      dealerAppPlayStoreUrl: s.dealerAppPlayStoreUrl,
      dealerAppUpdateMessage: s.dealerAppUpdateMessage,
      updatedAt: s.updatedAt,
    };
  }

  /**
   * Public, unauthenticated read for the dealer app's own launch-time version check (see
   * dealer-app.routes.ts). Single-tenant POC simplification — same shortcut this codebase
   * already takes elsewhere (e.g. MdmIosWebhookService's enrollment-session matching) — picks
   * the first PlatformSetting row rather than resolving a tenant from an unauthenticated
   * request, since there's exactly one tenant in production today. Falls back to permissive
   * defaults (min version 1, i.e. never blocks) if no settings row exists yet at all, rather
   * than erroring out the dealer app's launch check.
   */
  public async getDealerAppVersionInfo() {
    const settings = await prisma.platformSetting.findFirst();
    return {
      minSupportedVersionCode: settings?.dealerAppMinVersionCode ?? 1,
      latestVersionCode: settings?.dealerAppLatestVersionCode ?? 1,
      latestVersionName: settings?.dealerAppLatestVersionName ?? "1.0.0",
      playStoreUrl: settings?.dealerAppPlayStoreUrl ?? "",
      updateMessage: settings?.dealerAppUpdateMessage ?? "A new version of the NexLock Dealer app is available.",
    };
  }
}
