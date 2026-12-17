import { prisma } from "../../config/db";
import { eventDispatcher } from "../../events/event-dispatcher";
import { BadRequestException, NotFoundException } from "../../utils/api-errors";

export class RoleService {
  public async listPermissions() {
    const permissions = await prisma.permission.findMany({
      orderBy: [{ groupName: "asc" }, { key: "asc" }],
    });

    // Group by groupName
    const grouped: Record<string, typeof permissions> = {};
    for (const perm of permissions) {
      if (!grouped[perm.groupName]) grouped[perm.groupName] = [];
      grouped[perm.groupName].push(perm);
    }

    return Object.entries(grouped).map(([group, items]) => ({
      group,
      items,
    }));
  }

  public async list(tenantId: string, query: any) {
    const { search, page = 1, limit = 50 } = query;
    const skip = (page - 1) * limit;

    const where: any = {
      OR: [{ tenantId }, { tenantId: null }],
      deletedAt: null,
    };

    if (search) {
      where.name = { contains: search, mode: "insensitive" };
    }

    const [items, total] = await Promise.all([
      prisma.role.findMany({
        where,
        include: {
          rolePermissions: { include: { permission: true } },
          _count: { select: { users: true } },
        },
        orderBy: { name: "asc" },
        skip,
        take: limit,
      }),
      prisma.role.count({ where }),
    ]);

    return {
      items: items.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        userCount: r._count.users,
        permissions: r.rolePermissions.map((rp) => rp.permissionKey),
        isSystem: r.tenantId === null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
      total,
      page,
      limit,
    };
  }

  public async getById(id: string) {
    const role = await prisma.role.findUnique({
      where: { id },
      include: {
        rolePermissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
    });

    if (!role) throw new NotFoundException("Role not found");

    return {
      id: role.id,
      name: role.name,
      description: role.description,
      userCount: role._count.users,
      permissions: role.rolePermissions.map((rp) => rp.permissionKey),
      isSystem: role.tenantId === null,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    };
  }

  public async create(tenantId: string, data: any, actor: { userId: string; email: string }) {
    const existing = await prisma.role.findFirst({
      where: {
        OR: [{ tenantId }, { tenantId: null }],
        name: { equals: data.name, mode: "insensitive" },
        deletedAt: null,
      },
    });

    if (existing) throw new BadRequestException("A role with this name already exists");

    const role = await prisma.role.create({
      data: {
        tenantId,
        name: data.name,
        description: data.description || "",
      },
    });

    // Assign permissions if provided
    if (data.permissions && data.permissions.length > 0) {
      await prisma.rolePermission.createMany({
        data: data.permissions.map((key: string) => ({
          roleId: role.id,
          permissionKey: key,
        })),
        skipDuplicates: true,
      });
    }

    await eventDispatcher.publish("role.created", {
      tenantId,
      event: "role.created",
      module: "ROLE",
      category: "SYSTEM",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: role.id,
        name: role.name,
        permissions: data.permissions || [],
      },
    });

    return this.getById(role.id);
  }

  public async update(tenantId: string, id: string, data: any, actor: { userId: string; email: string }) {
    const role = await prisma.role.findFirst({
      where: { id, deletedAt: null },
      include: { rolePermissions: true },
    });

    if (!role) throw new NotFoundException("Role not found");

    const previousPermissions = role.rolePermissions.map((rp) => rp.permissionKey);

    // Update role metadata
    const updatedRole = await prisma.role.update({
      where: { id },
      data: {
        name: data.name ?? role.name,
        description: data.description !== undefined ? data.description : role.description,
      },
    });

    // Sync permissions if provided
    if (data.permissions !== undefined) {
      // Delete old, insert new
      await prisma.rolePermission.deleteMany({ where: { roleId: id } });
      if (data.permissions.length > 0) {
        await prisma.rolePermission.createMany({
          data: data.permissions.map((key: string) => ({
            roleId: id,
            permissionKey: key,
          })),
          skipDuplicates: true,
        });
      }
    }

    await eventDispatcher.publish("role.updated", {
      tenantId,
      event: "role.updated",
      module: "ROLE",
      category: "SYSTEM",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: updatedRole.id,
        name: updatedRole.name,
        previousValue: {
          name: role.name,
          description: role.description,
          permissions: previousPermissions,
        },
        newValue: {
          name: updatedRole.name,
          description: updatedRole.description,
          permissions: data.permissions ?? previousPermissions,
        },
      },
    });

    return this.getById(id);
  }

  public async clone(tenantId: string, id: string, actor: { userId: string; email: string }) {
    const role = await prisma.role.findUnique({
      where: { id },
      include: { rolePermissions: true },
    });

    if (!role) throw new NotFoundException("Role not found");

    const clonedRole = await prisma.role.create({
      data: {
        tenantId,
        name: `${role.name} (Copy)`,
        description: role.description || "",
      },
    });

    if (role.rolePermissions.length > 0) {
      await prisma.rolePermission.createMany({
        data: role.rolePermissions.map((rp) => ({
          roleId: clonedRole.id,
          permissionKey: rp.permissionKey,
        })),
        skipDuplicates: true,
      });
    }

    await eventDispatcher.publish("role.created", {
      tenantId,
      event: "role.created",
      module: "ROLE",
      category: "SYSTEM",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: clonedRole.id,
        name: clonedRole.name,
        clonedFrom: role.name,
      },
    });

    return this.getById(clonedRole.id);
  }

  public async delete(tenantId: string, id: string, actor: { userId: string; email: string }) {
    const role = await prisma.role.findUnique({
      where: { id },
      include: { _count: { select: { users: true } } },
    });

    if (!role) throw new NotFoundException("Role not found");
    if (role.tenantId === null) throw new BadRequestException("System roles cannot be deleted");
    if (role._count.users > 0) throw new BadRequestException("Cannot delete a role assigned to users");

    await prisma.rolePermission.deleteMany({ where: { roleId: id } });
    await prisma.role.update({ where: { id }, data: { deletedAt: new Date() } });

    await eventDispatcher.publish("role.deleted", {
      tenantId,
      event: "role.deleted",
      module: "ROLE",
      category: "SYSTEM",
      actor: { userId: actor.userId, email: actor.email },
      data: {
        id: role.id,
        name: role.name,
      },
    });
  }
}
