import { prisma } from "../../config/db";
import { Prisma } from "@prisma/client";
import { ConflictException, NotFoundException } from "../../utils/api-errors";

function buildListWhere(query: any) {
  const search = query.search ? String(query.search).trim() : "";
  const status = query.status ? String(query.status).trim() : "";
  const where: any = {};

  if (query.includeArchived === "true") {
    // fetch both archived and active
  } else {
    where.isArchived = false;
  }

  if (status && status !== "all") {
    where.status = status;
  }

  return { where, search };
}

export class MdmCatalogService {
  // ==========================================
  // BRANDS
  // ==========================================
  async listBrands(tenantId: string, query: any) {
    const { where, search } = buildListWhere(query);
    where.tenantId = tenantId;

    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { manufacturer: { contains: search, mode: "insensitive" } },
      ];
    }

    return prisma.brand.findMany({ where, orderBy: { name: "asc" } });
  }

  async createBrand(tenantId: string, data: any, actor: { userId: string; email: string }) {
    const existing = await prisma.brand.findFirst({
      where: { tenantId, name: data.name },
    });
    if (existing) {
      throw new ConflictException(`Brand "${data.name}" already exists in catalog.`);
    }

    return prisma.brand.create({
      data: { tenantId, ...data, createdBy: actor.userId },
    });
  }

  async updateBrand(tenantId: string, id: string, data: any) {
    const brand = await prisma.brand.findFirst({ where: { id, tenantId } });
    if (!brand) {
      throw new NotFoundException("Brand not found in catalog.");
    }

    if (data.name && data.name !== brand.name) {
      const existing = await prisma.brand.findFirst({
        where: { tenantId, name: data.name, id: { not: id } },
      });
      if (existing) {
        throw new ConflictException(`Brand "${data.name}" already exists in catalog.`);
      }
    }

    return prisma.brand.update({ where: { id }, data });
  }

  async archiveBrand(tenantId: string, id: string) {
    const brand = await prisma.brand.findFirst({ where: { id, tenantId } });
    if (!brand) {
      throw new NotFoundException("Brand not found in catalog.");
    }
    return prisma.brand.update({ where: { id }, data: { isArchived: true } });
  }

  // ==========================================
  // MODELS
  // ==========================================
  async listModels(tenantId: string, query: any) {
    const { where, search } = buildListWhere(query);
    where.tenantId = tenantId;

    if (query.brandId && query.brandId !== "all") {
      where.brandId = query.brandId;
    }

    if (search) {
      where.OR = [
        { modelName: { contains: search, mode: "insensitive" } },
        { brand: { name: { contains: search, mode: "insensitive" } } },
      ];
    }

    return prisma.deviceModel.findMany({
      where,
      include: { brand: true },
      orderBy: { modelName: "asc" },
    });
  }

  async createModel(tenantId: string, data: any, actor: { userId: string; email: string }) {
    const brand = await prisma.brand.findFirst({ where: { id: data.brandId, tenantId } });
    if (!brand) {
      throw new NotFoundException("Parent brand not found in catalog.");
    }

    const existing = await prisma.deviceModel.findFirst({
      where: { tenantId, brandId: data.brandId, modelName: data.modelName },
    });
    if (existing) {
      throw new ConflictException(`Model "${data.modelName}" already exists for this brand.`);
    }

    return prisma.deviceModel.create({
      data: { tenantId, ...data },
      include: { brand: true },
    });
  }

  async updateModel(tenantId: string, id: string, data: any) {
    const model = await prisma.deviceModel.findFirst({ where: { id, tenantId } });
    if (!model) {
      throw new NotFoundException("Device model not found in catalog.");
    }

    const brandId = data.brandId ?? model.brandId;
    const modelName = data.modelName ?? model.modelName;

    if (data.brandId || data.modelName) {
      const existing = await prisma.deviceModel.findFirst({
        where: { tenantId, brandId, modelName, id: { not: id } },
      });
      if (existing) {
        throw new ConflictException(`Model "${modelName}" already exists for this brand.`);
      }
    }

    return prisma.deviceModel.update({ where: { id }, data, include: { brand: true } });
  }

  async archiveModel(tenantId: string, id: string) {
    const model = await prisma.deviceModel.findFirst({ where: { id, tenantId } });
    if (!model) {
      throw new NotFoundException("Device model not found in catalog.");
    }
    return prisma.deviceModel.update({ where: { id }, data: { isArchived: true } });
  }

  // ==========================================
  // VARIANTS
  // ==========================================
  async listVariants(tenantId: string, query: any) {
    const { where, search } = buildListWhere(query);
    where.tenantId = tenantId;

    if (query.modelId && query.modelId !== "all") {
      where.modelId = query.modelId;
    }

    if (search) {
      where.OR = [
        { sku: { contains: search, mode: "insensitive" } },
        { ram: { contains: search, mode: "insensitive" } },
        { storage: { contains: search, mode: "insensitive" } },
        { color: { contains: search, mode: "insensitive" } },
        { model: { modelName: { contains: search, mode: "insensitive" } } },
        { model: { brand: { name: { contains: search, mode: "insensitive" } } } },
      ];
    }

    return prisma.deviceVariant.findMany({
      where,
      include: { model: { include: { brand: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  async createVariant(tenantId: string, data: any) {
    const model = await prisma.deviceModel.findFirst({ where: { id: data.modelId, tenantId } });
    if (!model) {
      throw new NotFoundException("Parent device model not found in catalog.");
    }

    const existing = await prisma.deviceVariant.findFirst({
      where: {
        tenantId,
        modelId: data.modelId,
        ram: data.ram,
        storage: data.storage,
        color: data.color,
      },
    });
    if (existing) {
      throw new ConflictException("A variant with this RAM/Storage/Color already exists for this model.");
    }

    return prisma.deviceVariant.create({
      data: {
        tenantId,
        ...data,
        gstPercent: new Prisma.Decimal(data.gstPercent ?? 18.0),
      },
      include: { model: { include: { brand: true } } },
    });
  }

  async updateVariant(tenantId: string, id: string, data: any) {
    const variant = await prisma.deviceVariant.findFirst({ where: { id, tenantId } });
    if (!variant) {
      throw new NotFoundException("Device variant not found in catalog.");
    }

    const modelId = data.modelId ?? variant.modelId;
    const ram = data.ram ?? variant.ram;
    const storage = data.storage ?? variant.storage;
    const color = data.color ?? variant.color;

    if (data.modelId || data.ram || data.storage || data.color) {
      const existing = await prisma.deviceVariant.findFirst({
        where: { tenantId, modelId, ram, storage, color, id: { not: id } },
      });
      if (existing) {
        throw new ConflictException("A variant with this RAM/Storage/Color already exists for this model.");
      }
    }

    const updateData: any = { ...data };
    if (data.gstPercent !== undefined) {
      updateData.gstPercent = new Prisma.Decimal(data.gstPercent);
    }

    return prisma.deviceVariant.update({
      where: { id },
      data: updateData,
      include: { model: { include: { brand: true } } },
    });
  }

  async archiveVariant(tenantId: string, id: string) {
    const variant = await prisma.deviceVariant.findFirst({ where: { id, tenantId } });
    if (!variant) {
      throw new NotFoundException("Device variant not found in catalog.");
    }
    return prisma.deviceVariant.update({ where: { id }, data: { isArchived: true } });
  }
}

export const mdmCatalogService = new MdmCatalogService();
