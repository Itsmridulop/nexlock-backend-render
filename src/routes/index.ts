import { Router } from "express";
import healthRoutes from "./health.routes";
import docsRoutes from "./docs.routes";
import shortlinkRoutes from "./shortlink.routes";
import dealerAppRoutes from "./dealer-app.routes";
import legalRoutes from "./legal.routes";
import authRoutes from "./auth.routes";
import dealerRoutes from "./dealer.routes";
import dealerStaffRoutes from "./dealer-staff.routes";
import customerRoutes from "./customer.routes";
import assetRoutes from "./asset.routes";
import loanRoutes from "./loan.routes";
import emiRoutes from "./emi.routes";
import financeRoutes from "./finance.routes";
import deviceRoutes from "./device.routes";
import mdmRoutes from "./mdm.routes";
import mdmIosRoutes from "./mdm-ios.routes";
import notificationRoutes from "../modules/notification/notification.routes";
import biRoutes from "./bi.routes";
import userRoutes from "./user.routes";
import roleRoutes from "./role.routes";
import settingsRoutes from "./settings.routes";
import distributorRoutes from "./distributor.routes";

const router = Router();

// Infrastructure endpoints mounted at root level
router.use("/", healthRoutes);
router.use("/", docsRoutes);
router.use("/", shortlinkRoutes);
router.use("/", dealerAppRoutes);

// Business endpoints prefixed by version
router.use("/api/v1/auth", authRoutes);
router.use("/api/v1/dealers", dealerRoutes);
router.use("/api/v1/dealer-staff", dealerStaffRoutes);
router.use("/api/v1/customers", customerRoutes);
router.use("/api/v1/assets", assetRoutes);
router.use("/api/v1/loans", loanRoutes);
router.use("/api/v1/emis", emiRoutes);
router.use("/api/v1/finance", financeRoutes);
router.use("/api/v1/devices", deviceRoutes);
router.use("/api/v1/mdm", mdmRoutes);
router.use("/api/v1/mdm-ios", mdmIosRoutes);
router.use("/api/v1/notifications", notificationRoutes);
router.use("/api/v1/bi", biRoutes);
router.use("/api/v1/users", userRoutes);
router.use("/api/v1/roles", roleRoutes);
router.use("/api/v1/settings", settingsRoutes);
router.use("/api/v1/legal", legalRoutes);
router.use("/api/v1/distributor", distributorRoutes);

export default router;
