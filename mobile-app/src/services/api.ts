import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  AdminUserItem,
  AlertItem,
  AuthUser,
  ControlRelayRequest,
  LoginResponse,
  SimulateResult,
  TelemetryLatest,
  TelemetryPoint,
  UserRole,
} from "../types/telemetry";
import { DEFAULT_DEVICE_ID, MOCK_ALERTS, MOCK_HISTORY, MOCK_LATEST } from "./mockData";

export const API_BASE_URL = "https://industrial-aiot-predictive-maintenance.onrender.com/api/v1";
export const USE_MOCK = false;

const AUTH_TOKEN_KEY = "@aiot_guard_auth_token";
const AUTH_USER_KEY = "@aiot_guard_auth_user";
const NAIVE_ISO_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

export function parseApiDate(iso?: string): Date | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const normalized = NAIVE_ISO_RE.test(trimmed)
    ? `${trimmed.replace(" ", "T")}Z`
    : trimmed;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export type ApiErrorCode = "AUTH_EXPIRED" | "FORBIDDEN" | "NETWORK" | "HTTP_ERROR";

export class ApiError extends Error {
  code: ApiErrorCode;
  status?: number;

  constructor(message: string, code: ApiErrorCode, status?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export function isAuthExpiredError(err: unknown): boolean {
  return err instanceof ApiError && err.code === "AUTH_EXPIRED";
}

export function isForbiddenError(err: unknown): boolean {
  return err instanceof ApiError && err.code === "FORBIDDEN";
}

export interface StoredSession {
  token: string;
  user: AuthUser | null;
}

let inMemoryToken: string | null = null;
let mockState: TelemetryLatest = { ...MOCK_LATEST };
let mockAlerts: AlertItem[] = [...MOCK_ALERTS];

export function getAuthToken(): string | null {
  return inMemoryToken;
}

function deriveStatus(score: number): "NORMAL" | "WARNING" | "DANGER" {
  if (score >= 75) return "NORMAL";
  if (score >= 40) return "WARNING";
  return "DANGER";
}

async function extractErrorDetail(res: Response): Promise<string | null> {
  try {
    const data = await res.json();
    if (typeof data?.detail === "string" && data.detail.trim()) {
      return data.detail.trim();
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      const first = data.detail[0];
      if (typeof first?.msg === "string" && first.msg.trim()) {
        return first.msg.replace(/^Value error,\s*/i, "").trim();
      }
    }
    if (typeof data?.message === "string" && data.message.trim()) {
      return data.message.trim();
    }
  } catch {
    // Ignore non-JSON error body
  }
  return null;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(
      "Không thể kết nối đến máy chủ AIoT. Server có thể đang khởi động lại, vui lòng thử lại sau vài giây.",
      "NETWORK"
    );
  } finally {
    clearTimeout(timer);
  }
}

function buildAuthHeaders(
  extra: Record<string, string> = {},
  tokenOverride?: string | null
): Record<string, string> {
  const token = tokenOverride ?? inMemoryToken;
  const headers: Record<string, string> = { ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function persistSession(token: string, user: AuthUser): Promise<void> {
  inMemoryToken = token;
  await AsyncStorage.multiSet([
    [AUTH_TOKEN_KEY, token],
    [AUTH_USER_KEY, JSON.stringify(user)],
  ]);
}

async function handleProtectedResponse<T>(
  res: Response,
  endpointLabel: string
): Promise<T> {
  if (res.ok) {
    return res.json();
  }

  const detail = await extractErrorDetail(res);

  if (res.status === 401) {
    throw new ApiError(
      detail || "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
      "AUTH_EXPIRED",
      401
    );
  }
  if (res.status === 403) {
    throw new ApiError(
      detail || "Chỉ tài khoản Admin mới có quyền thực hiện thao tác này.",
      "FORBIDDEN",
      403
    );
  }

  throw new ApiError(
    detail || `${endpointLabel} failed (${res.status})`,
    "HTTP_ERROR",
    res.status
  );
}

export async function login(username: string, password: string): Promise<LoginResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/auth/login`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: username.trim(),
        password,
      }),
    },
    35000
  );

  if (!res.ok) {
    const detail = await extractErrorDetail(res);
    if (res.status === 401 || res.status === 400) {
      throw new ApiError(
        detail || "Tên đăng nhập hoặc mật khẩu không chính xác.",
        "HTTP_ERROR",
        res.status
      );
    }
    throw new ApiError(
      detail || `Đăng nhập thất bại (HTTP ${res.status}). Vui lòng thử lại.`,
      "HTTP_ERROR",
      res.status
    );
  }

  const data: LoginResponse = await res.json();
  await persistSession(data.access_token, data.user);
  return data;
}

export async function registerAccount(
  username: string,
  password: string,
  fullName: string
): Promise<LoginResponse> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/auth/register`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: username.trim().toLowerCase(),
        password,
        full_name: fullName.trim(),
      }),
    },
    35000
  );

  if (!res.ok) {
    const detail = await extractErrorDetail(res);
    if (res.status === 409) {
      throw new ApiError(
        detail || "Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác.",
        "HTTP_ERROR",
        409
      );
    }
    if (res.status === 400 || res.status === 422) {
      throw new ApiError(
        detail || "Thông tin đăng ký chưa hợp lệ. Vui lòng kiểm tra lại.",
        "HTTP_ERROR",
        res.status
      );
    }
    throw new ApiError(
      detail || `Đăng ký thất bại (HTTP ${res.status}). Vui lòng thử lại.`,
      "HTTP_ERROR",
      res.status
    );
  }

  const data: LoginResponse = await res.json();
  await persistSession(data.access_token, data.user);
  return data;
}

export async function fetchCurrentUser(token?: string): Promise<AuthUser> {
  const effectiveToken = token ?? inMemoryToken;
  if (!effectiveToken) {
    throw new ApiError("Chưa có phiên đăng nhập.", "AUTH_EXPIRED", 401);
  }

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/auth/me`,
    {
      method: "GET",
      headers: buildAuthHeaders({}, effectiveToken),
    },
    12000
  );

  const user = await handleProtectedResponse<AuthUser>(res, "GET /auth/me");
  inMemoryToken = effectiveToken;
  try {
    await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
  } catch {
    // Non-fatal cache write failure
  }
  return user;
}

export async function getUsers(): Promise<AdminUserItem[]> {
  const res = await fetchWithTimeout(`${API_BASE_URL}/auth/users`, {
    method: "GET",
    headers: buildAuthHeaders(),
  });
  return handleProtectedResponse<AdminUserItem[]>(res, "GET /auth/users");
}

export async function updateUserRole(
  userId: number,
  role: UserRole
): Promise<AdminUserItem> {
  const res = await fetchWithTimeout(
    `${API_BASE_URL}/auth/users/${encodeURIComponent(String(userId))}/role`,
    {
      method: "PATCH",
      headers: buildAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ role }),
    }
  );
  return handleProtectedResponse<AdminUserItem>(
    res,
    `PATCH /auth/users/${userId}/role`
  );
}

export async function loadStoredSession(): Promise<StoredSession | null> {
  try {
    const entries = await AsyncStorage.multiGet([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
    const token = entries[0]?.[1] ?? null;
    const rawUser = entries[1]?.[1] ?? null;

    if (!token) {
      inMemoryToken = null;
      return null;
    }

    inMemoryToken = token;
    let user: AuthUser | null = null;
    if (rawUser) {
      try {
        const parsed = JSON.parse(rawUser);
        if (
          parsed &&
          typeof parsed.id === "number" &&
          typeof parsed.username === "string" &&
          typeof parsed.full_name === "string" &&
          (parsed.role === "admin" || parsed.role === "staff")
        ) {
          user = parsed as AuthUser;
        }
      } catch {
        user = null;
      }
    }

    return { token, user };
  } catch {
    inMemoryToken = null;
    return null;
  }
}

export async function clearStoredSession(): Promise<void> {
  inMemoryToken = null;
  try {
    await AsyncStorage.multiRemove([AUTH_TOKEN_KEY, AUTH_USER_KEY]);
  } catch {
    // Ignore storage cleanup errors
  }
}

export function getExportCsvUrl(deviceId = DEFAULT_DEVICE_ID): string {
  const base = `${API_BASE_URL}/export/csv?device_id=${encodeURIComponent(deviceId)}`;
  if (!inMemoryToken) {
    return base;
  }
  return `${base}&token=${encodeURIComponent(inMemoryToken)}`;
}

export async function getLatestTelemetry(deviceId = DEFAULT_DEVICE_ID): Promise<TelemetryLatest> {
  if (USE_MOCK) {
    return { ...mockState, device_id: deviceId, timestamp: new Date().toISOString() };
  }

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/telemetry/latest?device_id=${encodeURIComponent(deviceId)}`,
    {
      headers: buildAuthHeaders(),
    }
  );
  return handleProtectedResponse<TelemetryLatest>(res, "GET /telemetry/latest");
}

export async function getTelemetryHistory(
  deviceId = DEFAULT_DEVICE_ID,
  limit = 30
): Promise<TelemetryPoint[]> {
  if (USE_MOCK) {
    return MOCK_HISTORY.slice(-limit);
  }

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/telemetry/history?device_id=${encodeURIComponent(deviceId)}&limit=${limit}`,
    {
      headers: buildAuthHeaders(),
    }
  );
  const data = await handleProtectedResponse<any>(res, "GET /telemetry/history");
  return Array.isArray(data) ? data : data.items ?? [];
}

export async function getAlerts(deviceId = DEFAULT_DEVICE_ID): Promise<AlertItem[]> {
  if (USE_MOCK) {
    return [...mockAlerts];
  }

  const res = await fetchWithTimeout(
    `${API_BASE_URL}/alerts?device_id=${encodeURIComponent(deviceId)}`,
    {
      headers: buildAuthHeaders(),
    }
  );
  const data = await handleProtectedResponse<any>(res, "GET /alerts");
  const list = Array.isArray(data) ? data : data.items ?? [];
  return list.map((item: any) => ({
    id: String(item.id),
    device_id: item.device_id,
    status: item.status,
    message: item.recommendation ?? item.message ?? "",
    created_at: item.timestamp ?? item.created_at ?? "",
    acknowledged: Boolean(item.is_resolved ?? item.acknowledged),
    temperature: typeof item.temperature === "number" ? item.temperature : undefined,
    vibration_rms: typeof item.vibration_rms === "number" ? item.vibration_rms : undefined,
    resolved_note: item.resolved_note ?? null,
  }));
}

export async function controlRelay(payload: ControlRelayRequest): Promise<TelemetryLatest> {
  if (USE_MOCK) {
    const nextRelay = payload.relay_state ?? mockState.relay_state;
    const nextScore = nextRelay ? 90 : 30;
    const nextStatus = deriveStatus(nextScore);

    mockState = {
      ...mockState,
      device_id: payload.device_id || DEFAULT_DEVICE_ID,
      relay_state: nextRelay,
      health_score: nextScore,
      status: nextStatus,
      recommendation: nextRelay
        ? "Relay đang bật — thiết bị cấp nguồn bình thường."
        : `Relay đã ngắt${payload.note ? ` (${payload.note})` : " để bảo trì/an toàn"}.`,
      timestamp: new Date().toISOString(),
    };

    if (payload.acknowledged) {
      mockAlerts = mockAlerts.map((item) => ({ ...item, acknowledged: true }));
    }

    return { ...mockState };
  }

  const res = await fetchWithTimeout(`${API_BASE_URL}/control/relay`, {
    method: "POST",
    headers: buildAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      device_id: payload.device_id || DEFAULT_DEVICE_ID,
      relay_command: payload.relay_state ?? true,
      note: payload.note ?? "Đã kiểm tra và bảo trì thiết bị",
    }),
  });
  return handleProtectedResponse<TelemetryLatest>(res, "POST /control/relay");
}

export async function simulatePrediction(
  temperature: number,
  vibrationRms: number
): Promise<SimulateResult> {
  const res = await fetchWithTimeout(`${API_BASE_URL}/predict/simulate`, {
    method: "POST",
    headers: buildAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      temperature,
      vibration_rms: vibrationRms,
    }),
  });
  return handleProtectedResponse<SimulateResult>(res, "POST /predict/simulate");
}
