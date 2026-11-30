import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { createApiError } from "../common/errors";
import { config } from "../config";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export type ExternalDbConfig = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  sslMode: "disable" | "require" | "prefer";
};

export type DbMode = "internal" | "external";
type SslMode = ExternalDbConfig["sslMode"];

/** On-disk shape. `external.password` is always encrypted, never plaintext. */
type StoredDbConfig = {
  mode: DbMode;
  external: ExternalDbConfig;
  updatedAt: string;
  updatedBy: string;
};

export type SaveDbConfigInput = {
  mode: DbMode;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  /** "" keeps the current password, null clears it, any other string replaces it. */
  password?: string | null;
  sslMode?: SslMode;
};

export type TestDbConnectionInput = {
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string | null;
  sslMode: SslMode;
};

export type MaskedDbConfig = {
  mode: DbMode;
  external: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    sslMode: SslMode;
  };
  configured: boolean;
  effectiveSource: "built-in" | "external";
  effectiveHost: string;
  effectiveDatabase: string;
  updatedAt: string;
  updatedBy: string;
};

export type TestDbResult = {
  reachable: boolean;
  message: string;
  schemaReady: boolean;
};

const SSL_MODES: SslMode[] = ["disable", "require", "prefer"];
const DEFAULT_EXTERNAL: ExternalDbConfig = {
  host: "",
  port: 5432,
  database: "",
  user: "",
  password: "",
  sslMode: "disable",
};
const TEST_TIMEOUT_MS = 6000;
const MIGRATE_TIMEOUT_MS = 90_000;
const MIGRATE_MAX_BUFFER = 2 * 1024 * 1024;
/** Keep the API message readable even if Prisma emits a very long log. */
const MIGRATE_MESSAGE_MAX_LENGTH = 4000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535;
}

/** Read and normalize the JSON file. Missing/corrupt files are treated as "not configured". */
function readStoredConfig(): StoredDbConfig | null {
  try {
    const raw = fs.readFileSync(config.databaseConfigPath, "utf8");
    if (!raw.trim()) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) {
      return null;
    }

    const ext = isRecord(parsed.external) ? parsed.external : {};
    const sslMode = SSL_MODES.includes(ext.sslMode as SslMode)
      ? (ext.sslMode as SslMode)
      : "disable";

    return {
      mode: parsed.mode === "external" ? "external" : "internal",
      external: {
        host: typeof ext.host === "string" ? ext.host : "",
        port: validPort(ext.port) ? ext.port : DEFAULT_EXTERNAL.port,
        database: typeof ext.database === "string" ? ext.database : "",
        user: typeof ext.user === "string" ? ext.user : "",
        password: typeof ext.password === "string" ? ext.password : "",
        sslMode,
      },
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      updatedBy: typeof parsed.updatedBy === "string" ? parsed.updatedBy : "",
    };
  } catch {
    // Startup must never fail because of an unreadable/partial config file.
    return null;
  }
}

/** Write to a sibling .tmp file first, then rename so readers never see a partial file. */
function writeStoredConfig(next: StoredDbConfig): void {
  fs.mkdirSync(path.dirname(config.databaseConfigPath), { recursive: true });
  const tmpPath = `${config.databaseConfigPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  fs.renameSync(tmpPath, config.databaseConfigPath);
}

function buildExternalUrl(external: ExternalDbConfig): string | null {
  try {
    const { host, port, database, user, password, sslMode } = external;
    if (!host || !database || !user || !validPort(port)) {
      return null;
    }
    let url = `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}?schema=public`;
    if (sslMode && sslMode !== "disable") {
      url += `&sslmode=${sslMode}`;
    }
    return url;
  } catch {
    return null;
  }
}

function resolveEffective(stored: StoredDbConfig | null): {
  url: string;
  source: "built-in" | "external";
} {
  try {
    if (stored?.mode === "external") {
      const url = buildExternalUrl({
        ...stored.external,
        password: decryptSecret(stored.external.password),
      });
      if (url) {
        return { url, source: "external" };
      }
    }
  } catch {
    // Fall through to the built-in database URL.
  }
  return { url: config.databaseUrl, source: "built-in" };
}

/** Synchronous on purpose: called while constructing the PrismaClient at module load. */
export function getEffectiveDatabaseUrl(): string {
  return resolveEffective(readStoredConfig()).url;
}

function maskPassword(decrypted: string): string {
  if (!decrypted) {
    return "";
  }
  return decrypted.length <= 4 ? "****" : `****${decrypted.slice(-4)}`;
}

export async function getMaskedDbConfig(): Promise<MaskedDbConfig> {
  const stored = readStoredConfig();
  const external = stored?.external ?? { ...DEFAULT_EXTERNAL };
  const { url, source } = resolveEffective(stored);

  let effectiveHost = "";
  let effectiveDatabase = "";
  try {
    const parsed = new URL(url);
    effectiveHost = parsed.hostname;
    effectiveDatabase = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  } catch {
    // Keep empty values if the effective URL is not parseable.
  }

  return {
    mode: stored?.mode ?? "internal",
    external: {
      host: external.host,
      port: external.port,
      database: external.database,
      user: external.user,
      password: maskPassword(decryptSecret(external.password)),
      sslMode: external.sslMode,
    },
    configured: source === "external",
    effectiveSource: source,
    effectiveHost,
    effectiveDatabase,
    updatedAt: stored?.updatedAt ?? "",
    updatedBy: stored?.updatedBy ?? "",
  };
}

export async function saveDbConfig(
  input: SaveDbConfigInput,
  updatedBy: string,
): Promise<MaskedDbConfig> {
  const existing = readStoredConfig()?.external ?? { ...DEFAULT_EXTERNAL };

  if (input.mode === "external") {
    const missing: string[] = [];
    if (!input.host?.trim()) missing.push("host");
    if (!validPort(input.port)) missing.push("port");
    if (!input.database?.trim()) missing.push("database");
    if (!input.user?.trim()) missing.push("user");
    if (missing.length > 0) {
      throw createApiError(
        400,
        "VALIDATION_ERROR",
        `外部数据库配置缺少必填字段: ${missing.join(", ")}`,
      );
    }
  }

  const storedPassword =
    input.password === null
      ? ""
      : input.password === undefined || input.password === ""
        ? existing.password
        : encryptSecret(input.password);

  const external: ExternalDbConfig =
    input.mode === "external"
      ? {
          host: input.host!.trim(),
          port: input.port!,
          database: input.database!.trim(),
          user: input.user!.trim(),
          password: storedPassword,
          sslMode: input.sslMode ?? "disable",
        }
      : {
          // Keep the saved external fields when switching back to the built-in DB.
          ...existing,
          password: storedPassword,
        };

  writeStoredConfig({
    mode: input.mode,
    external,
    updatedAt: new Date().toISOString(),
    updatedBy,
  });

  return getMaskedDbConfig();
}

function sanitizeMessage(message: string, secrets: Array<string | undefined>): string {
  let out = message;
  for (const secret of secrets) {
    // Very short values would garble unrelated words (e.g. "Prisma") in error messages.
    if (secret && secret.length >= 3) {
      out = out.split(secret).join("***");
    }
  }
  return out;
}

/** Connectivity probe against an arbitrary external database. Never throws for network errors. */
export async function testDbConnection(
  input: TestDbConnectionInput,
): Promise<TestDbResult> {
  const host = typeof input.host === "string" ? input.host.trim() : "";
  const database = typeof input.database === "string" ? input.database.trim() : "";
  const user = typeof input.user === "string" ? input.user.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const sslMode = input.sslMode;

  const missing: string[] = [];
  if (!host) missing.push("host");
  if (!validPort(input.port)) missing.push("port");
  if (!database) missing.push("database");
  if (!user) missing.push("user");
  if (!SSL_MODES.includes(sslMode)) missing.push("sslMode");
  if (missing.length > 0) {
    throw createApiError(400, "VALIDATION_ERROR", `数据库测试参数缺少必填字段: ${missing.join(", ")}`);
  }

  const url = buildExternalUrl({ host, port: input.port, database, user, password, sslMode })!;
  const secrets = [password, encodeURIComponent(password), url];

  let client: PrismaClient | undefined;
  let timer: NodeJS.Timeout | undefined;

  try {
    // Empty log config: connection details (which may contain credentials) must not be logged.
    client = new PrismaClient({
      datasources: { db: { url } },
      log: [],
    });

    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`连接超时（${TEST_TIMEOUT_MS / 1000} 秒）`)), TEST_TIMEOUT_MS);
    });

    const probe = (async (): Promise<boolean> => {
      await client!.$queryRawUnsafe("SELECT 1");
      const rows = await client!.$queryRawUnsafe<Array<{ exists: boolean }>>(
        "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'app_users') AS exists",
      );
      return Boolean(rows?.[0]?.exists);
    })();

    const schemaReady = await Promise.race([probe, timeout]);
    return {
      reachable: true,
      message: schemaReady
        ? "数据库连接成功，且已检测到 app_users 表"
        : "数据库连接成功，但未检测到 app_users 表（请先执行数据库迁移）",
      schemaReady,
    };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    return {
      reachable: false,
      message: `数据库连接失败：${sanitizeMessage(raw, secrets)}`,
      schemaReady: false,
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
    if (client) {
      try {
        await client.$disconnect();
      } catch {
        // Ignore disconnect errors; the probe result is already decided.
      }
    }
  }
}

/**
 * Apply the Prisma migrations to an arbitrary external database.
 * Mirrors testDbConnection's URL construction and secret handling so the two
 * endpoints behave identically for the same form values. Never logs secrets.
 */
export function migrateExternalDatabase(
  input: TestDbConnectionInput,
): Promise<{ success: boolean; message: string }> {
  const host = typeof input.host === "string" ? input.host.trim() : "";
  const database = typeof input.database === "string" ? input.database.trim() : "";
  const user = typeof input.user === "string" ? input.user.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const sslMode = input.sslMode;

  const missing: string[] = [];
  if (!host) missing.push("host");
  if (!validPort(input.port)) missing.push("port");
  if (!database) missing.push("database");
  if (!user) missing.push("user");
  if (!SSL_MODES.includes(sslMode)) missing.push("sslMode");
  if (missing.length > 0) {
    throw createApiError(400, "VALIDATION_ERROR", `数据库迁移参数缺少必填字段: ${missing.join(", ")}`);
  }

  const url = buildExternalUrl({ host, port: input.port, database, user, password, sslMode })!;
  const secrets = [password, encodeURIComponent(password), url];

  return new Promise((resolve) => {
    execFile(
      "npx",
      ["prisma", "migrate", "deploy"],
      {
        // A shell is required on Windows: npx is a .cmd shim that execFile
        // cannot spawn directly. All arguments below are fixed literals.
        shell: true,
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: url },
        timeout: MIGRATE_TIMEOUT_MS,
        maxBuffer: MIGRATE_MAX_BUFFER,
      },
      (error, stdout, stderr) => {
        const raw = [error?.message, stdout, stderr]
          .filter(Boolean)
          .join("\n")
          .trim();
        const message = sanitizeMessage(raw || "表结构初始化完成", secrets).slice(
          0,
          MIGRATE_MESSAGE_MAX_LENGTH,
        );
        resolve({ success: !error, message });
      },
    );
  });
}
