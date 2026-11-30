import { requestApi } from "./httpClient";
import type { UserRole } from "./auth.api";

/** 管理端用户资料，createdAt 为 ISO 时间字符串。 */
export type AdminUser = {
  userId: string;
  phone: string;
  email?: string | null;
  displayName?: string | null;
  role: UserRole;
  isActive: boolean;
  createdAt?: string;
};

export type AdminUserList = {
  items: AdminUser[];
  total: number;
  page: number;
  limit: number;
};

export type CreateAdminUserPayload = {
  phone: string;
  password: string;
  displayName?: string;
  role?: UserRole;
};

export type UpdateAdminUserPayload = {
  displayName?: string;
  role?: UserRole;
  isActive?: boolean;
};

export type ResetPasswordPayload = {
  newPassword: string;
};

export type LlmConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  /** 后端可能返回字符串数字，提交前统一用 Number() 转换。 */
  temperature: number | string;
};

export type EmbeddingConfig = {
  provider: "zhipu" | "openai";
  apiKey: string;
  model: string;
  baseUrl: string;
};

export type RetrievalConfig = {
  topK: number | string;
  scoreThreshold: number | string;
  contextMessageLimit: number | string;
};

export type ChunkConfig = {
  chunkSize: number | string;
  chunkOverlap: number | string;
  embeddingBatchSize: number | string;
};

export type AdminConfig = {
  llm: LlmConfig;
  embedding: EmbeddingConfig;
  retrieval: RetrievalConfig;
  chunk: ChunkConfig;
  configured: {
    llm: boolean;
    embedding: boolean;
  };
};

/**
 * 保存配置时 apiKey 的语义：
 * - ""：保持原值（输入框留空）
 * - null：清空密钥
 * - 新字符串：更新密钥
 */
type ApiKeyInput = string | null;

export type AdminConfigPayload = Omit<AdminConfig, "llm" | "embedding" | "configured"> & {
  llm: Omit<LlmConfig, "apiKey"> & { apiKey: ApiKeyInput };
  embedding: Omit<EmbeddingConfig, "apiKey"> & { apiKey: ApiKeyInput };
};

export type ConfigTestKind = "llm" | "embedding";

export type ConfigTestResult = {
  reachable: boolean;
  message: string;
};

export type DatabaseMode = "internal" | "external";
export type SslMode = "disable" | "require" | "prefer";

/** GET /admin/database 返回的脱敏视图；password 为 "" 或 "****abcd" 之类的脱敏串。 */
export type DbConfigView = {
  mode: DatabaseMode;
  external: {
    host: string;
    /** 后端可能返回字符串数字，展示时统一用 String() 转换。 */
    port: number | string;
    database: string;
    user: string;
    password: string;
    sslMode: SslMode;
  };
  configured: boolean;
  effectiveSource: "built-in" | "external";
  effectiveHost: string;
  effectiveDatabase: string;
  updatedAt?: string;
  updatedBy?: string;
};

/**
 * 保存数据库配置的请求体：
 * - password 传 ""：保持原值（输入框留空）
 * - password 传 null：清空密码
 * - password 传新字符串：替换密码
 */
export type DbConfigPayload = {
  mode: DatabaseMode;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string | null;
  sslMode?: SslMode;
};

export type DbTestPayload = {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  sslMode: SslMode;
};

export type DbTestResult = {
  reachable: boolean;
  message: string;
  schemaReady: boolean;
};

/** POST /admin/database/migrate 的结果，message 已由后端脱敏。 */
export type DbMigrateResult = {
  success: boolean;
  message: string;
};

const jsonHeaders = { "Content-Type": "application/json" };

/** 分页获取用户列表。 */
export function getAdminUsers(page = 1, limit = 10) {
  const query = new URLSearchParams({ page: String(page), limit: String(limit) });
  return requestApi<AdminUserList>(`/admin/users?${query.toString()}`);
}

/** 新建用户（管理员创建，无需公开注册）。 */
export function createAdminUser(payload: CreateAdminUserPayload) {
  return requestApi<AdminUser>("/admin/users", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/** 修改用户姓名 / 角色 / 启用状态。 */
export function updateAdminUser(userId: string, payload: UpdateAdminUserPayload) {
  return requestApi<AdminUser>(`/admin/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/** 重置用户密码。 */
export function resetAdminUserPassword(userId: string, payload: ResetPasswordPayload) {
  return requestApi<AdminUser>(`/admin/users/${encodeURIComponent(userId)}/reset-password`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/** 删除（软删 / 禁用）用户。 */
export function deleteAdminUser(userId: string) {
  return requestApi<Record<string, unknown>>(`/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

/** 读取脱敏后的模型配置。 */
export function getAdminConfig() {
  return requestApi<AdminConfig>("/admin/config");
}

/** 保存完整配置，返回脱敏后的配置。 */
export function updateAdminConfig(payload: AdminConfigPayload) {
  return requestApi<AdminConfig>("/admin/config", {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/** 测试 LLM 或 Embedding 连接。 */
export function testAdminConfig(kind: ConfigTestKind) {
  return requestApi<ConfigTestResult>("/admin/config/test", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ kind }),
  });
}

/** 读取脱敏后的数据库配置及当前生效连接。 */
export function getAdminDatabase() {
  return requestApi<DbConfigView>("/admin/database");
}

/** 保存数据库模式与外部连接参数，返回脱敏后的配置。 */
export function updateAdminDatabase(payload: DbConfigPayload) {
  return requestApi<DbConfigView>("/admin/database", {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/** 测试外部数据库连接及表结构。 */
export function testAdminDatabase(payload: DbTestPayload) {
  return requestApi<DbTestResult>("/admin/database/test", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}

/** 在外部数据库上执行 Prisma 迁移以初始化表结构。 */
export function migrateAdminDatabase(payload: DbTestPayload) {
  return requestApi<DbMigrateResult>("/admin/database/migrate", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
}
