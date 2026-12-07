import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";

export type Severity = "critical" | "warning" | "info";
export type DeviceType = "generator" | "ats" | "fuel_tank" | "any";
export type Condition = "above" | "below" | "outside" | "bit_set" | "bit_clear" | "bits_all_clear" | "stale";

export type SeverityDefinition = {
  label: string;
  definition: string;
  response_target: string;
  notify_email: boolean;
  auto_clear: boolean;
};

export type AlarmRule = {
  key: string;
  device_type: DeviceType;
  point: string;
  label: string;
  message: string;
  condition: Condition;
  threshold: number | null;
  threshold_high: number | null;
  bit: number | null;
  bits: number[] | null;
  severity: Severity;
  delay_seconds: number;
  enabled: boolean;
  when: "always" | "running";
  builtin: boolean;
  /** Hierarchy levels only: the fields set at this level. */
  overridden?: string[];
  /** Hierarchy levels only: field → level label ("Reseller", "Customer", "Site") for values set above. */
  inherited_from?: Record<string, string>;
};

export type AlarmCatalog = {
  severities: Severity[];
  device_types: { value: DeviceType; label: string }[];
  conditions: { value: Condition; label: string }[];
  points: Record<DeviceType, { point: string; label: string; unit: string }[]>;
  status_bits: Partial<Record<DeviceType, Record<string, string>>>;
  max_delay_seconds: number;
};

type Meta = { updated_by: string | null; updated_at: string | null; can_edit: boolean; catalog: AlarmCatalog };

export type PlatformAlarmConfig = Meta & { severities: Record<Severity, SeverityDefinition>; rules: AlarmRule[] };

export type OverrideFields = Partial<Pick<AlarmRule, "enabled" | "severity" | "threshold" | "threshold_high" | "delay_seconds">>;

export type ScopeLevel = "reseller" | "company" | "site" | "system";

export type ScopeAlarmConfig = Meta & {
  scope: ScopeLevel;
  scope_label: string;
  target: { id: string; name: string };
  /** Reseller → … → target, for the breadcrumb. */
  path: { scope: ScopeLevel; label: string; id: string; name: string }[];
  /** The level this one inherits from ("Platform", "Reseller", "Customer" or "Site"). */
  parent_label: string;
  severities: Record<Severity, SeverityDefinition>;
  rules: AlarmRule[];
  /** Values inherited from the levels above, per rule. */
  defaults: Record<string, OverrideFields>;
  override_count: number;
  archived: boolean;
};

export const OVERRIDE_FIELDS = ["enabled", "severity", "threshold", "threshold_high", "delay_seconds"] as const;

const PLATFORM_KEY = ["alarm-config", "platform"];
const scopeKey = (scope: string, id: string) => ["alarm-config", "scope", scope, id];

export function usePlatformAlarmConfig(enabled = true) {
  return useQuery({
    queryKey: PLATFORM_KEY,
    queryFn: async () => (await api.get<PlatformAlarmConfig>("/api/alarm-config")).data,
    enabled,
  });
}

export function useScopeAlarmConfig(scope: ScopeLevel | null, id: string | undefined) {
  return useQuery({
    queryKey: scopeKey(scope || "", id || ""),
    queryFn: async () => (await api.get<ScopeAlarmConfig>(`/api/alarm-config/scopes/${scope}/${id}`)).data,
    enabled: !!scope && !!id,
  });
}

export function useSavePlatformAlarmConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (config: { severities: Record<Severity, SeverityDefinition>; rules: AlarmRule[] }) =>
      (await api.put<PlatformAlarmConfig>("/api/alarm-config", config)).data,
    onSuccess: (data) => {
      qc.setQueryData(PLATFORM_KEY, data);
      // Every customer's effective rules derive from the platform defaults.
      void qc.invalidateQueries({ queryKey: ["alarm-config", "scope"] });
    },
  });
}

export function useResetPlatformAlarmConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<PlatformAlarmConfig>("/api/alarm-config/reset")).data,
    onSuccess: (data) => {
      qc.setQueryData(PLATFORM_KEY, data);
      void qc.invalidateQueries({ queryKey: ["alarm-config", "scope"] });
    },
  });
}

// A change at one level changes what every level below it inherits, so refresh them all.
export function useSaveScopeAlarmConfig(scope: ScopeLevel | null, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (overrides: Record<string, OverrideFields>) =>
      (await api.put<ScopeAlarmConfig>(`/api/alarm-config/scopes/${scope}/${id}`, { overrides })).data,
    onSuccess: (data) => {
      qc.setQueryData(scopeKey(scope || "", id), data);
      void qc.invalidateQueries({ queryKey: ["alarm-config", "scope"], predicate: (query) => query.queryKey[3] !== id });
    },
  });
}

export function useResetScopeAlarmConfig(scope: ScopeLevel | null, id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.delete<ScopeAlarmConfig>(`/api/alarm-config/scopes/${scope}/${id}`)).data,
    onSuccess: (data) => {
      qc.setQueryData(scopeKey(scope || "", id), data);
      void qc.invalidateQueries({ queryKey: ["alarm-config", "scope"], predicate: (query) => query.queryKey[3] !== id });
    },
  });
}

/** Severity names and definitions for legends and filters anywhere in the app. */
export function useSeverityDefinitions() {
  return useQuery({
    queryKey: ["alarm-config", "severities"],
    queryFn: async () => (await api.get<Record<Severity, SeverityDefinition>>("/api/alarm-config/severities")).data,
    staleTime: 5 * 60_000,
  });
}
