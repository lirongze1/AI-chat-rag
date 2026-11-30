import { PrismaClient } from "@prisma/client";
import { getEffectiveDatabaseUrl } from "../services/dbConfigService";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

// Reuse a singleton in non-production to avoid opening extra DB connections on hot reload.
// The effective URL is resolved once at startup, so admin DB changes require a restart.
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: { db: { url: getEffectiveDatabaseUrl() } },
    log: ["warn", "error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
