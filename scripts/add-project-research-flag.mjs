import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
try {
  const columns = await db.$queryRaw`PRAGMA table_info("Project")`;
  if (!columns.some((column) => column.name === "isPreResearch")) {
    await db.$executeRaw`ALTER TABLE "Project" ADD COLUMN "isPreResearch" BOOLEAN NOT NULL DEFAULT false`;
  }
} finally {
  await db.$disconnect();
}
