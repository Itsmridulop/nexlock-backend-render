import { Response } from "express";
import { AuthenticatedRequest } from "../../middlewares/auth.middleware";
import { biService } from "./bi.service";
import { ApiResponse } from "../../utils/api-response";
import { BadRequestException } from "../../utils/api-errors";

export class BiController {
  getMinimalSummary = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const data = await biService.getMinimalSummary(tenantId);
    return ApiResponse.success(res, "Summary retrieved successfully", data);
  };

  // Super-Admin-only (no requireSuperAdmin middleware exists in this codebase, so checked
  // inline here the same way getDashboardKpi/getAnalytics below branch on req.user!.role) — a
  // platform-wide time series of enrollment/dealer-onboarding counts has no meaningful
  // per-dealer scope, so this deliberately has no dealerId branch at all, unlike those two.
  getTrends = async (req: AuthenticatedRequest, res: Response) => {
    if (req.user!.role !== "Super Admin") {
      throw new BadRequestException("Only Super Admin can view platform-wide analytics.");
    }
    const tenantId = req.user!.tenantId;
    const granularity = (req.query.granularity as string) || "day";
    if (!["day", "week", "month"].includes(granularity)) {
      throw new BadRequestException("granularity must be one of: day, week, month");
    }
    const from = req.query.from ? new Date(req.query.from as string) : undefined;
    const to = req.query.to ? new Date(req.query.to as string) : undefined;
    if ((from && isNaN(from.getTime())) || (to && isNaN(to.getTime()))) {
      throw new BadRequestException("from/to must be valid ISO dates");
    }

    const data = await biService.getTrends(tenantId, granularity as "day" | "week" | "month", from, to);
    return ApiResponse.success(res, "Trends retrieved successfully", data);
  };

  getDashboardKpi = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    // Scoped based on user's role (Super Admin vs Dealer Staff)
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId || undefined : undefined;

    const data = await biService.getDashboardKpi(tenantId, {
      ...req.query as any,
      dealerId,
    });
    return ApiResponse.success(res, "Dashboard KPIs retrieved successfully", data);
  };

  getAnalytics = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { domain } = req.params;
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId || undefined : undefined;

    if (!domain) {
      throw new BadRequestException("Analytics domain parameter is required");
    }

    const data = await biService.getAnalytics(domain, tenantId, dealerId);
    return ApiResponse.success(res, `${domain} analytics retrieved successfully`, data);
  };

  universalSearch = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { q } = req.query;
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId || undefined : undefined;

    if (!q || typeof q !== "string") {
      throw new BadRequestException("Search query string is required");
    }

    const data = await biService.universalSearch(q, tenantId, dealerId);
    return ApiResponse.success(res, "Universal search results retrieved successfully", data);
  };

  getSavedViews = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;

    const data = await biService.getSavedViews(tenantId, userId);
    return ApiResponse.success(res, "Saved views retrieved successfully", data);
  };

  saveView = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const { name, module, filters } = req.body;

    if (!name || !module || !filters) {
      throw new BadRequestException("Name, module, and filters parameters are required");
    }

    const data = await biService.saveView(tenantId, userId, name, module, filters);
    return ApiResponse.success(res, "Custom filter view saved successfully", data, 201);
  };

  deleteSavedView = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const { id } = req.params;

    await biService.deleteSavedView(id, tenantId, userId);
    return ApiResponse.success(res, "Custom filter view deleted successfully");
  };

  getReport = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId || undefined : undefined;
    const { reportType } = req.params;

    if (!reportType) {
      throw new BadRequestException("Report type parameter is required");
    }

    // Extract filtering, sorting, pagination from query
    const filters = {
      status: req.query.status as string,
      city: req.query.city as string,
      dealerId: req.query.dealerId as string,
      brand: req.query.brand as string,
      ram: req.query.ram as string,
      storage: req.query.storage as string,
      amountMin: req.query.amountMin ? Number(req.query.amountMin) : undefined,
      amountMax: req.query.amountMax ? Number(req.query.amountMax) : undefined,
    };

    const sort = {
      field: (req.query.sortBy as string) || "createdAt",
      direction: ((req.query.sortOrder as string) || "desc") as "asc" | "desc",
    };

    const pagination = {
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
    };

    const userId = req.user!.userId;
    const data = await biService.generateReport(reportType, filters, sort, pagination, tenantId, dealerId, userId);
    return ApiResponse.success(res, `${reportType} report generated successfully`, data);
  };

  exportReport = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const dealerId = req.user!.role !== "Super Admin" ? req.user!.dealerId || undefined : undefined;
    const { reportType } = req.params;

    if (!reportType) {
      throw new BadRequestException("Report type parameter is required");
    }

    const filters = {
      status: req.query.status as string,
      city: req.query.city as string,
      dealerId: req.query.dealerId as string,
      brand: req.query.brand as string,
      ram: req.query.ram as string,
      storage: req.query.storage as string,
      amountMin: req.query.amountMin ? Number(req.query.amountMin) : undefined,
      amountMax: req.query.amountMax ? Number(req.query.amountMax) : undefined,
    };

    const sort = {
      field: (req.query.sortBy as string) || "createdAt",
      direction: ((req.query.sortOrder as string) || "desc") as "asc" | "desc",
    };

    const format = (req.query.format as string) || "csv";
    const selectedColumns = req.query.columns ? (req.query.columns as string).split(",") : [];

    const userId = req.user!.userId;
    const data = await biService.exportReport(reportType, filters, sort, format, selectedColumns, tenantId, dealerId, userId);

    // Set headers for download
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${reportType.toLowerCase()}_report_${Date.now()}.csv"`);
    return res.send(data);
  };

  getDashboardLayout = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const data = await biService.getDashboardLayout(tenantId, userId);
    return ApiResponse.success(res, "Dashboard layout retrieved successfully", data);
  };

  saveDashboardLayout = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const { layout } = req.body;
    const data = await biService.saveDashboardLayout(tenantId, userId, layout);
    return ApiResponse.success(res, "Dashboard layout saved successfully", data);
  };

  getReportTemplates = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const data = await biService.getReportTemplates(tenantId);
    return ApiResponse.success(res, "Report templates retrieved successfully", data);
  };

  createReportTemplate = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const data = await biService.createReportTemplate(tenantId, req.body);
    return ApiResponse.success(res, "Report template created successfully", data, 201);
  };

  deleteReportTemplate = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const { id } = req.params;
    await biService.deleteReportTemplate(id, tenantId);
    return ApiResponse.success(res, "Report template deleted successfully");
  };

  getReportHistory = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const data = await biService.getReportHistory(tenantId, userId);
    return ApiResponse.success(res, "Report history retrieved successfully", data);
  };

  getExportHistory = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const userId = req.user!.userId;
    const data = await biService.getExportHistory(tenantId, userId);
    return ApiResponse.success(res, "Export history retrieved successfully", data);
  };

  getAuditTrail = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const filters = {
      category: req.query.category as string,
      actorType: req.query.actorType as string,
      actorId: req.query.actorId as string,
      action: req.query.action as string,
      startDate: req.query.startDate as string,
      endDate: req.query.endDate as string,
    };
    const pagination = {
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
    };

    const data = await biService.getAuditTrail(tenantId, filters, pagination);
    return ApiResponse.success(res, "Audit trail retrieved successfully", data);
  };

  exportAuditTrail = async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = req.user!.tenantId;
    const filters = {
      category: req.query.category as string,
      actorType: req.query.actorType as string,
      actorId: req.query.actorId as string,
      action: req.query.action as string,
      startDate: req.query.startDate as string,
      endDate: req.query.endDate as string,
    };

    const data = await biService.exportAuditTrail(tenantId, filters);
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="audit_trail_${Date.now()}.csv"`);
    return res.send(data);
  };
}

export const biController = new BiController();
