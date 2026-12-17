import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  // 1. Create default Tenant
  const tenant = await prisma.tenant.upsert({
    where: { code: "nexlock" },
    update: {},
    create: {
      id: "tnt-001",
      code: "nexlock",
      companyName: "NexLock Financial Services Pvt. Ltd.",
      supportEmail: "support@nexlock.io",
      supportPhone: "+91 22 6100 8800",
      address: "14th Floor, One BKC, Bandra Kurla Complex, Mumbai 400051",
    },
  });
  console.log("Created Tenant:", tenant.companyName);

  // 2. Populate Permissions Catalog
  const permissionData = [
    { key: "dealer.read", groupName: "Dealers", description: "View dealers list and details" },
    { key: "dealer.create", groupName: "Dealers", description: "Create new dealers" },
    { key: "dealer.update", groupName: "Dealers", description: "Edit existing dealers" },
    { key: "dealer.delete", groupName: "Dealers", description: "Soft delete dealers" },
    { key: "dealer.activate", groupName: "Dealers", description: "Activate suspended or pending dealers" },
    { key: "dealer.suspend", groupName: "Dealers", description: "Suspend active dealers" },

    // Dealer Staff permissions
    { key: "staff.create", groupName: "Dealer Staff", description: "Create dealer staff members" },
    { key: "staff.read", groupName: "Dealer Staff", description: "View dealer staff listing and details" },
    { key: "staff.update", groupName: "Dealer Staff", description: "Edit dealer staff configurations" },
    { key: "staff.delete", groupName: "Dealer Staff", description: "Soft delete dealer staff members" },
    { key: "staff.activate", groupName: "Dealer Staff", description: "Activate inactive staff members" },
    { key: "staff.deactivate", groupName: "Dealer Staff", description: "Deactivate active staff members" },
    { key: "staff.resetPassword", groupName: "Dealer Staff", description: "Force reset staff credentials password" },

    { key: "customer.read", groupName: "Customers", description: "View customers list and details" },
    { key: "customer.write", groupName: "Customers", description: "Create and edit customers" },
    { key: "loan.read", groupName: "Loans", description: "View loans list and details" },
    { key: "loan.write", groupName: "Loans", description: "Create, edit and manage loans" },
    { key: "loan.create", groupName: "Loans", description: "Create and configure loans" },
    { key: "loan.close", groupName: "Loans", description: "Manually close active loans" },
    { key: "device.read", groupName: "Devices", description: "View enrolled devices list" },
    { key: "device.write", groupName: "Devices", description: "Register and manage device inventory and assignments" },
    { key: "device.lock", groupName: "Devices", description: "Lock and unlock devices remotely" },
    { key: "device.wipe", groupName: "Devices", description: "Trigger factory resets remotely" },
    { key: "device.dev_mode", groupName: "Devices", description: "Remotely enable/disable Developer Options on an enrolled device" },
    { key: "payment.read", groupName: "Payments", description: "View collections and payment transactions" },
    { key: "payment.record", groupName: "Payments", description: "Record manual EMI collections" },
    { key: "report.export", groupName: "Reports", description: "Export portfolio and growth summaries" },
    { key: "user.manage", groupName: "Administration", description: "Create and manage system operators" },
    { key: "role.manage", groupName: "Administration", description: "Manage roles and permission mappings" },
    { key: "audit.view", groupName: "Administration", description: "View system audit trail logs" },
    { key: "settings.write", groupName: "Administration", description: "Change tenant configurations and settings" },
  ];

  for (const perm of permissionData) {
    await prisma.permission.upsert({
      where: { key: perm.key },
      update: { groupName: perm.groupName, description: perm.description },
      create: perm,
    });
  }
  console.log("Permissions catalog populated.");

  // 3. Create Default Roles
  const superAdminRole = await prisma.role.upsert({
    where: { unique_tenant_role: { tenantId: tenant.id, name: "Super Admin" } },
    update: {},
    create: {
      tenantId: tenant.id,
      name: "Super Admin",
      description: "Full access to all tenant operations.",
    },
  });

  const dealerAdminRole = await prisma.role.upsert({
    where: { unique_tenant_role: { tenantId: tenant.id, name: "Dealer Admin" } },
    update: {},
    create: {
      tenantId: tenant.id,
      name: "Dealer Admin",
      description: "Manage assigned dealer network operations.",
    },
  });

  const dealerStaffRole = await prisma.role.upsert({
    where: { unique_tenant_role: { tenantId: tenant.id, name: "Dealer Staff" } },
    update: {},
    create: {
      tenantId: tenant.id,
      name: "Dealer Staff",
      description: "Enroll and monitor customer devices.",
    },
  });
  console.log("Roles created.");

  // 4. Map Role Permissions
  // Super Admin gets all permissions
  const allPermissions = await prisma.permission.findMany();
  for (const perm of allPermissions) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionKey: { roleId: superAdminRole.id, permissionKey: perm.key } },
      update: {},
      create: { roleId: superAdminRole.id, permissionKey: perm.key },
    });
  }

  // Dealer Admin permissions: gets staff management permissions as well
  const dealerAdminPerms = [
    "customer.read",
    "device.read",
    "device.write",
    "device.lock",
    "payment.read",
    "report.export",
    "dealer.read",
    "staff.create",
    "staff.read",
    "staff.update",
    "staff.delete",
    "staff.activate",
    "staff.deactivate",
    "staff.resetPassword",
  ];
  for (const key of dealerAdminPerms) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionKey: { roleId: dealerAdminRole.id, permissionKey: key } },
      update: {},
      create: { roleId: dealerAdminRole.id, permissionKey: key },
    });
  }

  // Dealer Staff permissions
  const dealerStaffPerms = ["customer.read", "device.read"];
  for (const key of dealerStaffPerms) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionKey: { roleId: dealerStaffRole.id, permissionKey: key } },
      update: {},
      create: { roleId: dealerStaffRole.id, permissionKey: key },
    });
  }
  console.log("Role permissions mapped.");

  // 5. Ensure the single admin account exists. Upsert-only and non-destructive by design —
  // this no longer runs automatically on every deploy (see package.json's prisma:deploy
  // script, which now only runs `prisma db push`), so it must be invoked manually via
  // `npm run seed`. Kept idempotent/non-destructive regardless, as defense in depth.
  const adminEmail = "vivekg3216@gmail.com";
  const existingAdmin = await prisma.user.findFirst({
    where: { tenantId: tenant.id, email: adminEmail },
  });
  if (!existingAdmin) {
    const bcrypt = (await import("bcryptjs")).default;
    const adminPasswordHash = await bcrypt.hash("Vivekg@3216", 10);
    await prisma.user.create({
      data: {
        tenantId: tenant.id,
        name: "Vivek",
        email: adminEmail,
        passwordHash: adminPasswordHash,
        roleId: superAdminRole.id,
        status: "active",
        mfaEnabled: false,
      },
    });
    console.log("Created admin user:", adminEmail);
  } else {
    console.log("Admin user already exists:", adminEmail);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
