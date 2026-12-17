import { prisma } from "../../config/db";

export class DealerCodeService {
  static async generateCode(): Promise<string> {
    const currentYear = new Date().getFullYear();
    const prefix = `DLR-${currentYear}-`;

    // Find the latest dealer code that matches this year
    const lastDealer = await prisma.dealer.findFirst({
      where: {
        code: {
          startsWith: prefix,
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    let nextNumber = 1;
    if (lastDealer && lastDealer.code) {
      const parts = lastDealer.code.split("-");
      const lastNumStr = parts[parts.length - 1];
      const lastNum = parseInt(lastNumStr, 10);
      if (!isNaN(lastNum)) {
        nextNumber = lastNum + 1;
      }
    }

    const paddedNumber = String(nextNumber).padStart(6, "0");
    return `${prefix}${paddedNumber}`;
  }
}
