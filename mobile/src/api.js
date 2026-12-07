const API_BASE = process.env.EXPO_PUBLIC_API_BASE?.replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message, status) { super(message); this.name = "ApiError"; this.status = status; }
}

export async function api(path, token, options = {}) {
  if (!API_BASE) throw new Error("EXPO_PUBLIC_API_BASE is not configured");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    if (error?.name === "AbortError") throw new ApiError("The CPC server did not respond within 20 seconds. Check your connection and try again.");
    throw new ApiError("Could not connect to the CPC server. Check your internet connection and try again.");
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const detail = Array.isArray(body.detail) ? body.detail.map((item) => item.msg).join("; ") : body.detail;
    const gatewayMessage = response.status === 502 || response.status === 503 || response.status === 504
      ? "The CPC server is temporarily unavailable. Please try again in a moment."
      : "The request could not be completed.";
    throw new ApiError(detail || gatewayMessage, response.status);
  }
  return response.status === 204 ? null : response.json();
}

export const login = (email, password) => api("/api/auth/login", null, { method: "POST", body: JSON.stringify({ email, password }) });
export const firstLoginStart = (email) => api("/api/auth/first-login/start", null, { method: "POST", body: JSON.stringify({ email }) });
export const firstLoginVerify = (email, code) => api("/api/auth/first-login/verify", null, { method: "POST", body: JSON.stringify({ email, code }) });
export const firstLoginComplete = (setup_token, password) => api("/api/auth/first-login/complete", null, { method: "POST", body: JSON.stringify({ setup_token, password }) });
export const forgotPassword = (email) => api("/api/auth/forgot-password", null, { method: "POST", body: JSON.stringify({ email }) });
export const resetPassword = (email, code, password) => api("/api/auth/reset-password", null, { method: "POST", body: JSON.stringify({ email, code, password }) });

export const getSystems = (token, { companyId, siteId } = {}) => {
  const params = new URLSearchParams();
  if (companyId) params.set("company_id", companyId);
  if (siteId) params.set("site_id", siteId);
  const query = params.toString();
  return api(`/api/systems${query ? `?${query}` : ""}`, token);
};
export const getMe = (token) => api("/api/me", token);
// Bucketed stored telemetry (InfluxDB) for the in-app analytics screen.
export const getTelemetryHistory = (token, systemIds, range = "24h") =>
  api(`/api/telemetry/history?system_ids=${encodeURIComponent(systemIds.join(","))}&range=${range}`, token);
export const getResellers = (token) => api("/api/resellers", token);
export const getCompanies = (token, resellerId) => api(`/api/companies${resellerId ? `?reseller_id=${resellerId}` : ""}`, token);
export const getSites = (token, customerId) => api(`/api/sites${customerId ? `?customer_id=${customerId}` : ""}`, token);
export const getUsers = (token, isSuperAdmin) => (isSuperAdmin ? api("/api/users", token) : Promise.resolve([]));
export const assignUserSystems = (token, userId, systemIds, siteIds = []) =>
  api(`/api/users/${userId}/assigned-systems`, token, { method: "PATCH", body: JSON.stringify({ system_ids: systemIds, site_ids: siteIds }) });
export const getSystem = (id, token) => api(`/api/systems/${id}`, token);
export const getPanels = (systemId, token) => api(`/api/panels?system_id=${systemId}`, token);
export const getAts = (panelId, token) => api(`/api/ats?panel_id=${panelId}`, token);
export const getGenerators = (panelId, token) => api(`/api/generators?panel_id=${panelId}`, token);
// Unfiltered variants — used to compute per-system live status/counts in list views without an N+1 fetch per system.
export const getAllPanels = (token) => api("/api/panels", token);
export const getAllAts = (token) => api("/api/ats", token);
export const getAllGenerators = (token) => api("/api/generators", token);
export const createAts = (token, data) => api("/api/ats", token, { method: "POST", body: JSON.stringify(data) });
export const createGenerator = (token, data) => api("/api/generators", token, { method: "POST", body: JSON.stringify(data) });
// Same system_one_lines row the web app's One-Line Wizard reads/writes — a wizard built on one
// platform shows up identically on the other.
export const getOneLine = (systemId, token) => api(`/api/systems/${systemId}/one-line`, token);
export const saveOneLine = (systemId, data, token) => api(`/api/systems/${systemId}/one-line`, token, { method: "PUT", body: JSON.stringify({ data }) });
export const getReports = (token, companyId, isSuperAdmin) =>
  companyId ? api(`/api/reports?company_id=${companyId}`, token) : isSuperAdmin ? api("/api/reports", token) : Promise.resolve([]);
export const getOnCall = (companyId, token) => companyId ? api(`/api/oncall?company_id=${companyId}`, token) : Promise.resolve([]);
export const getScopedAlarms = (token, { resellerId, companyId } = {}) => {
  const params = new URLSearchParams();
  if (resellerId) params.set("reseller_id", resellerId);
  if (companyId) params.set("company_id", companyId);
  const query = params.toString();
  return api(`/api/alarms${query ? `?${query}` : ""}`, token);
};

export function getAlarms(me, token) {
  const params = me.role === "superadmin"
    ? ""
    : me.company_id
      ? `?company_id=${me.company_id}`
      : me.reseller_id
        ? `?reseller_id=${me.reseller_id}`
        : "";
  return params ? api(`/api/alarms${params}`, token) : Promise.resolve([]);
}
