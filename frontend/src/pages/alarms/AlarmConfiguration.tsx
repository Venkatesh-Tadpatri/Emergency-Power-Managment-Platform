import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { Modal } from "../../components/common/Modal";
import { QueryState } from "../../components/common/QueryState";
import { useToast } from "../../components/common/Toast";
import { usePageHeader } from "../../components/layout/HeaderContext";
import {
  OVERRIDE_FIELDS,
  usePlatformAlarmConfig,
  useResetPlatformAlarmConfig,
  useResetScopeAlarmConfig,
  useSavePlatformAlarmConfig,
  useSaveScopeAlarmConfig,
  useScopeAlarmConfig,
  type AlarmCatalog,
  type AlarmRule,
  type DeviceType,
  type OverrideFields,
  type ScopeLevel,
  type Severity,
  type SeverityDefinition,
} from "../../queries/alarmConfig";
import { useCompanies } from "../../queries/companies";
import { useMe } from "../../queries/me";
import { useResellers } from "../../queries/resellers";
import { useSites, useSystems } from "../../queries/systems";
import "./AlarmConfiguration.css";

const SEVERITY_ORDER: Severity[] = ["critical", "warning", "info"];
const DEVICE_ORDER: DeviceType[] = ["generator", "ats", "fuel_tank", "any"];

// The API stores UTC without a zone marker; read it as UTC so it shows in local time.
const parseUtc = (value: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
const errorText = (error: any, fallback: string) => {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return detail[0].msg;
  return fallback;
};
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

function formatDelay(seconds: number) {
  if (!seconds) return "Immediate";
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

function unitFor(catalog: AlarmCatalog, rule: Pick<AlarmRule, "device_type" | "point">) {
  return [...(catalog.points[rule.device_type] || []), ...catalog.points.any].find((item) => item.point === rule.point)?.unit || "";
}

function pointLabel(catalog: AlarmCatalog, rule: Pick<AlarmRule, "device_type" | "point">) {
  return [...(catalog.points[rule.device_type] || []), ...catalog.points.any].find((item) => item.point === rule.point)?.label || rule.point;
}

function bitLabel(catalog: AlarmCatalog, rule: Pick<AlarmRule, "device_type">, bit: number) {
  return catalog.status_bits[rule.device_type]?.[String(bit)] || `Bit ${bit}`;
}

function describeCondition(catalog: AlarmCatalog, rule: AlarmRule) {
  const unit = unitFor(catalog, rule);
  const u = unit ? ` ${unit}` : "";
  switch (rule.condition) {
    case "above": return rule.point.startsWith("plc_") || rule.point === "battery_low" ? "Flag is ON" : `> ${rule.threshold}${u}`;
    case "below": return `< ${rule.threshold}${u}`;
    case "outside": return `Outside ${rule.threshold}–${rule.threshold_high}${u}`;
    case "bit_set": return `${bitLabel(catalog, rule, rule.bit ?? 0)} = ON`;
    case "bit_clear": return `${bitLabel(catalog, rule, rule.bit ?? 0)} = OFF`;
    case "bits_all_clear": return `${(rule.bits || []).map((bit) => bitLabel(catalog, rule, bit)).join(" and ")} all OFF`;
    case "stale": return `No data for ${formatDelay(rule.threshold || 0)}`;
    default: return rule.condition;
  }
}

const isNumericCondition = (rule: AlarmRule) => rule.condition === "above" || rule.condition === "below" || rule.condition === "outside" || rule.condition === "stale";
const isFlagRule = (rule: AlarmRule) => rule.point.startsWith("plc_") || rule.point === "battery_low";

/** Seconds editor with a seconds/minutes unit switch. */
function DelayInput({ value, onChange, disabled, max }: { value: number; onChange: (seconds: number) => void; disabled?: boolean; max: number }) {
  const [unit, setUnit] = useState<"s" | "min">(value >= 60 && value % 60 === 0 ? "min" : "s");
  const factor = unit === "min" ? 60 : 1;
  const shown = Number.isFinite(value) ? +(value / factor).toFixed(2) : "";
  return (
    <span className="ac-delay">
      <input
        type="number"
        min={0}
        max={max / factor}
        step={unit === "min" ? 0.5 : 1}
        value={shown}
        disabled={disabled}
        aria-label="Delay"
        onChange={(event) => onChange(Math.max(0, Math.round(Number(event.target.value) * factor)))}
      />
      <select value={unit} disabled={disabled} aria-label="Delay unit" onChange={(event) => setUnit(event.target.value as "s" | "min")}>
        <option value="s">sec</option>
        <option value="min">min</option>
      </select>
    </span>
  );
}

function SeverityBadge({ severity, label }: { severity: Severity; label?: string }) {
  return <span className={`ac-sev ac-sev-${severity}`}>{label || severity}</span>;
}

// ------------------------------------------------------------------ rule editor (platform)

function newRule(catalog: AlarmCatalog): AlarmRule {
  return {
    key: "", device_type: "generator", point: catalog.points.generator.find((item) => item.point !== "status_word")?.point || "frequency_hz",
    label: "", message: "", condition: "above", threshold: 0, threshold_high: null, bit: null, bits: null,
    severity: "warning", delay_seconds: 60, enabled: true, when: "always", builtin: false,
  };
}

function RuleEditor({ initial, catalog, existingKeys, onSave, onClose }: {
  initial: AlarmRule;
  catalog: AlarmCatalog;
  existingKeys: string[];
  onSave: (rule: AlarmRule) => void;
  onClose: () => void;
}) {
  const [rule, setRule] = useState<AlarmRule>(clone(initial));
  const [error, setError] = useState("");
  const isNew = !initial.key;
  const locked = initial.builtin; // a built-in rule keeps what it watches; its limits, severity and wording can change
  const points = catalog.points[rule.device_type] || [];
  const bits = catalog.status_bits[rule.device_type] || {};
  const isStatusWord = rule.point === "status_word";
  const isStale = rule.point === "_stale";
  const conditionOptions = catalog.conditions.filter((item) =>
    isStale ? item.value === "stale" : isStatusWord ? item.value.startsWith("bit") : ["above", "below", "outside"].includes(item.value));
  const set = (patch: Partial<AlarmRule>) => { setRule((current) => ({ ...current, ...patch })); setError(""); };

  const changePoint = (point: string, deviceType = rule.device_type) => {
    const condition = point === "_stale" ? "stale" : point === "status_word" ? "bit_set" : (["above", "below", "outside"].includes(rule.condition) ? rule.condition : "above");
    const firstBit = Number(Object.keys(catalog.status_bits[deviceType] || {})[0] ?? 0);
    set({ device_type: deviceType, point, condition, bit: condition.startsWith("bit") ? firstBit : null, bits: null, threshold: point === "_stale" ? 300 : condition.startsWith("bit") ? null : rule.threshold ?? 0, threshold_high: null, when: deviceType === "generator" ? rule.when : "always" });
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rule.label.trim()) return setError("Give the alarm a name.");
    if (isNumericCondition(rule) && (rule.threshold === null || Number.isNaN(rule.threshold))) return setError("Enter a threshold.");
    if (rule.condition === "outside" && (rule.threshold_high === null || (rule.threshold ?? 0) >= rule.threshold_high)) return setError("The low limit must be below the high limit.");
    if (rule.condition === "bits_all_clear" && !(rule.bits || []).length) return setError("Choose at least one status bit.");
    if (rule.delay_seconds > catalog.max_delay_seconds) return setError("The delay can be at most 24 hours.");
    let key = rule.key;
    if (isNew) {
      const base = `custom_${rule.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) || "rule"}`;
      key = base;
      for (let n = 2; existingKeys.includes(key); n += 1) key = `${base}_${n}`;
    }
    onSave({ ...rule, key, label: rule.label.trim(), message: rule.message.trim() || rule.label.trim() });
  };

  return (
    <Modal title={isNew ? "Add alarm rule" : `Edit — ${initial.label}`} onClose={onClose} className="ac-editor">
      <form onSubmit={submit}>
        <div className="ac-form-grid">
          <label>Device type
            <select value={rule.device_type} disabled={locked} onChange={(event) => { const type = event.target.value as DeviceType; changePoint((catalog.points[type] || []).find((item) => item.point !== "status_word" && item.point !== "_stale")?.point || catalog.points[type][0].point, type); }}>
              {catalog.device_types.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label>Point
            <select value={rule.point} disabled={locked} onChange={(event) => changePoint(event.target.value)}>
              {points.map((item) => <option key={item.point} value={item.point}>{item.label}{item.unit ? ` (${item.unit})` : ""}</option>)}
            </select>
          </label>
          <label>Condition
            <select value={rule.condition} disabled={locked || conditionOptions.length < 2} onChange={(event) => {
              const condition = event.target.value as AlarmRule["condition"];
              const firstBit = Number(Object.keys(bits)[0] ?? 0);
              set({ condition, bit: condition === "bit_set" || condition === "bit_clear" ? rule.bit ?? firstBit : null, bits: condition === "bits_all_clear" ? (rule.bits?.length ? rule.bits : [firstBit]) : null, threshold_high: condition === "outside" ? (rule.threshold_high ?? (rule.threshold ?? 0) + 1) : null });
            }}>
              {conditionOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          {(rule.condition === "bit_set" || rule.condition === "bit_clear") && (
            <label>Status bit
              <select value={rule.bit ?? ""} disabled={locked} onChange={(event) => set({ bit: Number(event.target.value) })}>
                {Object.entries(bits).map(([bit, label]) => <option key={bit} value={bit}>Bit {bit} — {label}</option>)}
              </select>
            </label>
          )}
          {rule.condition === "bits_all_clear" && (
            <fieldset className="ac-bits" disabled={locked}><legend>Status bits that must all be OFF</legend>
              {Object.entries(bits).map(([bit, label]) => (
                <label key={bit} className="ac-check"><input type="checkbox" checked={(rule.bits || []).includes(Number(bit))} onChange={(event) => set({ bits: event.target.checked ? [...(rule.bits || []), Number(bit)] : (rule.bits || []).filter((value) => value !== Number(bit)) })} /> Bit {bit} — {label}</label>
              ))}
            </fieldset>
          )}
          {isNumericCondition(rule) && !isFlagRule(rule) && (
            <label>{rule.condition === "outside" ? "Low limit" : isStale ? "Timeout (seconds)" : "Threshold"}{unitFor(catalog, rule) && !isStale ? ` (${unitFor(catalog, rule)})` : ""}
              <input type="number" step="any" required value={rule.threshold ?? ""} onChange={(event) => set({ threshold: event.target.value === "" ? null : Number(event.target.value) })} />
            </label>
          )}
          {rule.condition === "outside" && (
            <label>High limit{unitFor(catalog, rule) ? ` (${unitFor(catalog, rule)})` : ""}
              <input type="number" step="any" required value={rule.threshold_high ?? ""} onChange={(event) => set({ threshold_high: event.target.value === "" ? null : Number(event.target.value) })} />
            </label>
          )}
          <label>Severity
            <select value={rule.severity} onChange={(event) => set({ severity: event.target.value as Severity })}>
              {SEVERITY_ORDER.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
            </select>
          </label>
          <label>Delay before alarming
            <DelayInput value={rule.delay_seconds} max={catalog.max_delay_seconds} onChange={(delay_seconds) => set({ delay_seconds })} />
            <small>The condition must hold this long before the alarm is raised.</small>
          </label>
          {rule.device_type === "generator" && !isStale && (
            <label>Evaluate
              <select value={rule.when} onChange={(event) => set({ when: event.target.value as AlarmRule["when"] })}>
                <option value="always">Always</option>
                <option value="running">Only while the generator is running</option>
              </select>
            </label>
          )}
        </div>
        <label className="ac-wide">Alarm name
          <input type="text" maxLength={80} required value={rule.label} onChange={(event) => set({ label: event.target.value })} placeholder="e.g. High load" />
        </label>
        <label className="ac-wide">Alarm message
          <input type="text" maxLength={200} value={rule.message} onChange={(event) => set({ message: event.target.value })} placeholder="Shown in the alarm list and email. Defaults to the name." />
        </label>
        <label className="ac-check ac-wide"><input type="checkbox" checked={rule.enabled} onChange={(event) => set({ enabled: event.target.checked })} /> Rule is enabled</label>
        {error && <div className="ac-error" role="alert">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="header-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="header-btn primary">{isNew ? "Add rule" : "Apply"}</button>
        </div>
        <p className="ac-hint">Changes are applied to the draft. Use <b>Save changes</b> to put them into effect.</p>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ severity definitions

function SeverityDefinitions({ severities, editable, onChange }: {
  severities: Record<Severity, SeverityDefinition>;
  editable: boolean;
  onChange: (severity: Severity, patch: Partial<SeverityDefinition>) => void;
}) {
  return (
    <div className="ac-sev-grid">
      {SEVERITY_ORDER.map((severity) => {
        const item = severities[severity];
        return (
          <section key={severity} className={`ac-sev-card ac-sev-card-${severity}`}>
            <header>
              <SeverityBadge severity={severity} label={item.label} />
              {editable && <input className="ac-sev-name" type="text" maxLength={30} value={item.label} aria-label={`${severity} display name`} onChange={(event) => onChange(severity, { label: event.target.value })} />}
            </header>
            <label>Definition
              {editable
                ? <textarea maxLength={500} rows={4} value={item.definition} onChange={(event) => onChange(severity, { definition: event.target.value })} />
                : <p>{item.definition}</p>}
            </label>
            <label>Response target
              {editable
                ? <input type="text" maxLength={100} value={item.response_target} onChange={(event) => onChange(severity, { response_target: event.target.value })} />
                : <p>{item.response_target || "—"}</p>}
            </label>
            <label className="ac-check"><input type="checkbox" disabled={!editable} checked={item.notify_email} onChange={(event) => onChange(severity, { notify_email: event.target.checked })} /> Email the system's operators and admins when raised</label>
            <label className="ac-check"><input type="checkbox" disabled={!editable} checked={item.auto_clear} onChange={(event) => onChange(severity, { auto_clear: event.target.checked })} /> Clear automatically when the condition returns to normal</label>
            {!item.auto_clear && <small className="ac-latch">Latching — stays active until acknowledged, even after the condition clears.</small>}
          </section>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ rules table

function RulesTable({ rules, catalog, severities, mode, editable, defaults, onPatch, onEdit, onDelete, onRevert }: {
  rules: AlarmRule[];
  catalog: AlarmCatalog;
  severities: Record<Severity, SeverityDefinition>;
  mode: "platform" | "scope";
  editable: boolean;
  defaults?: Record<string, OverrideFields>;
  onPatch: (key: string, patch: Partial<AlarmRule>) => void;
  onEdit: (rule: AlarmRule) => void;
  onDelete: (rule: AlarmRule) => void;
  onRevert: (rule: AlarmRule) => void;
}) {
  const changed = (rule: AlarmRule, field: keyof OverrideFields) => mode === "scope" && defaults?.[rule.key] && defaults[rule.key][field] !== rule[field];
  const defaultHint = (rule: AlarmRule, field: keyof OverrideFields, render: (value: any) => string) =>
    changed(rule, field) ? <small className="ac-default">Inherited: {render(defaults![rule.key][field])}</small> : null;

  return (
    <div className="ac-table-wrap">
      <table className="ac-table">
        <thead>
          <tr><th>On</th><th>Alarm</th><th>Condition</th><th>Severity</th><th>Delay</th><th aria-label="Actions" /></tr>
        </thead>
        <tbody>
          {rules.map((rule) => {
            const customerChanged = mode === "scope" && OVERRIDE_FIELDS.some((field) => changed(rule, field));
            const unit = unitFor(catalog, rule);
            return (
              <tr key={rule.key} className={`${rule.enabled ? "" : "ac-off"}${customerChanged ? " ac-changed" : ""}`}>
                <td>
                  <label className="ac-switch" title={rule.enabled ? "Alarm enabled" : "Alarm disabled"}>
                    <input type="checkbox" checked={rule.enabled} disabled={!editable} onChange={(event) => onPatch(rule.key, { enabled: event.target.checked })} />
                    <i />
                  </label>
                  {defaultHint(rule, "enabled", (value) => (value ? "On" : "Off"))}
                </td>
                <td className="ac-name">
                  <strong>{rule.label}{!rule.builtin && <em className="ac-tag">Custom</em>}{customerChanged && <em className="ac-tag ac-tag-cust">Set here</em>}{mode === "scope" && [...new Set(Object.values(rule.inherited_from || {}))].map((level) => <em key={level} className="ac-tag ac-tag-inherit" title={`Some values come from the ${level} settings`}>From {level}</em>)}</strong>
                  <span>{rule.message}</span>
                  <code>{pointLabel(catalog, rule)}{rule.when === "running" ? " · only while running" : ""}</code>
                </td>
                <td className="ac-cond">
                  {editable && isNumericCondition(rule) && !isFlagRule(rule) ? (
                    <span className="ac-threshold">
                      <span>{rule.condition === "above" ? ">" : rule.condition === "below" ? "<" : rule.condition === "stale" ? "No data" : "Outside"}</span>
                      <input type="number" step="any" value={rule.threshold ?? ""} aria-label={`${rule.label} threshold`} onChange={(event) => onPatch(rule.key, { threshold: event.target.value === "" ? null : Number(event.target.value) })} />
                      {rule.condition === "outside" && <><span>–</span><input type="number" step="any" value={rule.threshold_high ?? ""} aria-label={`${rule.label} high limit`} onChange={(event) => onPatch(rule.key, { threshold_high: event.target.value === "" ? null : Number(event.target.value) })} /></>}
                      <span>{rule.condition === "stale" ? "s" : unit}</span>
                    </span>
                  ) : <span>{describeCondition(catalog, rule)}</span>}
                  {defaultHint(rule, "threshold", (value) => `${value}${unit ? ` ${unit}` : ""}`)}
                  {defaultHint(rule, "threshold_high", (value) => `${value}${unit ? ` ${unit}` : ""}`)}
                </td>
                <td>
                  {editable ? (
                    <select className={`ac-sev-select ac-sev-${rule.severity}`} value={rule.severity} aria-label={`${rule.label} severity`} onChange={(event) => onPatch(rule.key, { severity: event.target.value as Severity })}>
                      {SEVERITY_ORDER.map((value) => <option key={value} value={value}>{severities[value]?.label || value}</option>)}
                    </select>
                  ) : <SeverityBadge severity={rule.severity} label={severities[rule.severity]?.label} />}
                  {defaultHint(rule, "severity", (value) => severities[value as Severity]?.label || value)}
                </td>
                <td>
                  {editable
                    ? <DelayInput value={rule.delay_seconds} max={catalog.max_delay_seconds} onChange={(delay_seconds) => onPatch(rule.key, { delay_seconds })} />
                    : <span>{formatDelay(rule.delay_seconds)}</span>}
                  {defaultHint(rule, "delay_seconds", (value) => formatDelay(value))}
                </td>
                <td className="ac-actions">
                  {editable && mode === "platform" && <button type="button" className="header-btn" onClick={() => onEdit(rule)}>Edit</button>}
                  {editable && mode === "platform" && !rule.builtin && <button type="button" className="header-btn ac-danger" onClick={() => onDelete(rule)}>Delete</button>}
                  {editable && mode === "scope" && customerChanged && <button type="button" className="header-btn" onClick={() => onRevert(rule)}>Use inherited</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ page

type Draft = { severities: Record<Severity, SeverityDefinition>; rules: AlarmRule[] };
const LEVEL_PARAM: Record<ScopeLevel, string> = { reseller: "reseller", company: "company", site: "site", system: "system" };

export function AlarmConfiguration() {
  usePageHeader("Alarm Configuration");
  const toast = useToast();
  const { data: me } = useMe(true);
  const [params, setParams] = useSearchParams();
  const role = me?.role;
  const customerRole = role === "company_admin" || role === "system_operator" || role === "system_viewer";

  // ---- hierarchy selection: Reseller → Customer → Site → System (archived items are never offered)
  const lockedResellerId = role === "reseller_admin" ? me?.reseller_id || undefined : undefined;
  const lockedCompanyId = customerRole ? me?.company_id || undefined : undefined;
  const resellerId = lockedResellerId || params.get("reseller") || undefined;
  const companyId = lockedCompanyId || params.get("company") || undefined;
  const siteId = params.get("site") || undefined;
  const systemId = params.get("system") || undefined;

  const resellers = useResellers();
  const companies = useCompanies(resellerId);
  const sites = useSites(companyId, { enabled: !!companyId });
  const systems = useSystems(companyId, siteId, false, !!siteId);
  const activeResellers = (resellers.data || []).filter((item) => item.status !== "archived");
  const activeCompanies = (companies.data || []).filter((item) => item.status !== "archived" && (!resellerId || item.reseller_id === resellerId));
  const activeSites = (sites.data || []).filter((item) => item.status !== "archived" && item.customer_id === companyId);
  const activeSystems = (systems.data || []).filter((item) => !item.archived && item.site_id === siteId);

  const scope: ScopeLevel | null = systemId ? "system" : siteId ? "site" : companyId ? "company" : resellerId ? "reseller" : null;
  const scopeId = systemId || siteId || companyId || resellerId;
  const mode: "platform" | "scope" = scope ? "scope" : "platform";

  const platform = usePlatformAlarmConfig(mode === "platform" && !!me && !customerRole && role !== "reseller_admin");
  const scoped = useScopeAlarmConfig(scope, scopeId);
  const data = mode === "platform" ? platform.data : scoped.data;
  const query = mode === "platform" ? platform : scoped;

  const savePlatform = useSavePlatformAlarmConfig();
  const resetPlatform = useResetPlatformAlarmConfig();
  const saveScope = useSaveScopeAlarmConfig(scope, scopeId || "");
  const resetScope = useResetScopeAlarmConfig(scope, scopeId || "");

  const [tab, setTab] = useState<"rules" | "severities">((params.get("tab") as "severities") === "severities" ? "severities" : "rules");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deviceFilter, setDeviceFilter] = useState<DeviceType | "all">("all");
  const [severityFilter, setSeverityFilter] = useState<Severity | "all">("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<AlarmRule | null>(null);
  const [confirm, setConfirm] = useState<null | { title: string; message: string; label: string; action: () => void }>(null);
  const [error, setError] = useState("");

  // Start a fresh draft whenever the scope or the server copy changes.
  useEffect(() => { if (data) { setDraft({ severities: clone(data.severities), rules: clone(data.rules) }); setError(""); } }, [data]);

  // Drop a selection that is archived (or no longer exists) once its list has loaded.
  useEffect(() => {
    const next = new URLSearchParams(params);
    const drop = (from: ScopeLevel) => {
      const order: ScopeLevel[] = ["reseller", "company", "site", "system"];
      order.slice(order.indexOf(from)).forEach((level) => next.delete(LEVEL_PARAM[level]));
    };
    const settled = (list: { data?: unknown; isFetching: boolean }) => !!list.data && !list.isFetching;
    // A link that names only the customer (sidebar, Alarms page) fills in its reseller.
    const linkedCompany = !resellerId && !customerRole && params.get("company") ? companies.data?.find((item) => item.id === params.get("company")) : undefined;
    if (linkedCompany) next.set("reseller", linkedCompany.reseller_id);
    else if (!lockedResellerId && params.get("reseller") && settled(resellers) && !activeResellers.some((item) => item.id === params.get("reseller"))) drop("reseller");
    else if (!lockedCompanyId && params.get("company") && settled(companies) && !activeCompanies.some((item) => item.id === params.get("company"))) drop("company");
    else if (siteId && settled(sites) && !activeSites.some((item) => item.id === siteId)) drop("site");
    else if (systemId && settled(systems) && !activeSystems.some((item) => item.id === systemId)) drop("system");
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  });

  const dirty = useMemo(() => {
    if (!data || !draft) return false;
    return JSON.stringify({ s: data.severities, r: data.rules }) !== JSON.stringify({ s: draft.severities, r: draft.rules });
  }, [data, draft]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (!me) return <QueryState loading title="Loading alarm configuration…" />;
  if (!role) return <QueryState title="No access" message="Your account does not have a role yet." />;
  if (query.isError && !data) return <QueryState title="Alarm configuration unavailable" message={errorText(query.error, "We couldn't load the alarm configuration.")} onRetry={() => { void query.refetch(); }} />;
  if (query.isPending || !data || !draft) return <QueryState loading title="Loading alarm configuration…" />;

  const catalog = data.catalog;
  const editable = data.can_edit;
  const scopeData = mode === "scope" ? scoped.data : undefined;
  const severityEditable = mode === "platform" && editable;

  const patchRule = (key: string, patch: Partial<AlarmRule>) => {
    setDraft((current) => current && ({ ...current, rules: current.rules.map((rule) => (rule.key === key ? { ...rule, ...patch } : rule)) }));
    setError("");
  };
  const patchSeverity = (severity: Severity, patch: Partial<SeverityDefinition>) => {
    setDraft((current) => current && ({ ...current, severities: { ...current.severities, [severity]: { ...current.severities[severity], ...patch } } }));
    setError("");
  };

  /** Select a level; everything below it is cleared. */
  const select = (level: ScopeLevel, value: string) => {
    const go = () => {
      const next = new URLSearchParams(params);
      const order: ScopeLevel[] = ["reseller", "company", "site", "system"];
      order.slice(order.indexOf(level)).forEach((item) => next.delete(LEVEL_PARAM[item]));
      if (value) next.set(LEVEL_PARAM[level], value);
      setParams(next, { replace: true });
    };
    if (dirty) setConfirm({ title: "Discard unsaved changes?", message: "You have unsaved alarm configuration changes. Changing the selection will discard them.", label: "Discard", action: go });
    else go();
  };

  const save = () => {
    setError("");
    if (mode === "platform") {
      savePlatform.mutate({ severities: draft.severities, rules: draft.rules.map(({ overridden: _o, inherited_from: _i, ...rule }) => rule) }, {
        onSuccess: () => toast.success("Platform alarm configuration saved. New settings apply within 30 seconds."),
        onError: (err) => setError(errorText(err, "The alarm configuration could not be saved.")),
      });
    } else if (scopeData) {
      const overrides: Record<string, OverrideFields> = {};
      for (const rule of draft.rules) {
        const base = scopeData.defaults[rule.key] || {};
        const diff: OverrideFields = {};
        for (const field of OVERRIDE_FIELDS) if (base[field] !== rule[field]) (diff as any)[field] = rule[field];
        if (Object.keys(diff).length) overrides[rule.key] = diff;
      }
      saveScope.mutate(overrides, {
        onSuccess: () => toast.success(`Alarm settings saved for ${scopeData.scope_label.toLowerCase()} ${scopeData.target.name}.`),
        onError: (err) => setError(errorText(err, "The alarm settings could not be saved.")),
      });
    }
  };

  const saving = savePlatform.isPending || saveScope.isPending || resetPlatform.isPending || resetScope.isPending;
  const term = search.trim().toLowerCase();
  const visibleRules = draft.rules.filter((rule) =>
    (deviceFilter === "all" || rule.device_type === deviceFilter)
    && (severityFilter === "all" || rule.severity === severityFilter)
    && (!term || `${rule.label} ${rule.message} ${pointLabel(catalog, rule)}`.toLowerCase().includes(term)));
  const counts = {
    enabled: draft.rules.filter((rule) => rule.enabled).length,
    critical: draft.rules.filter((rule) => rule.enabled && rule.severity === "critical").length,
    warning: draft.rules.filter((rule) => rule.enabled && rule.severity === "warning").length,
    info: draft.rules.filter((rule) => rule.enabled && rule.severity === "info").length,
  };
  const deviceLabel = (type: DeviceType) => catalog.device_types.find((item) => item.value === type)?.label || type;
  const scopeName = scopeData ? `${scopeData.scope_label.toLowerCase()} ${scopeData.target.name}` : "";
  const updatedAt = data.updated_at
    ? `Last changed ${parseUtc(data.updated_at).toLocaleString()}${data.updated_by ? ` by ${data.updated_by}` : ""}`
    : mode === "platform" ? "Using the built-in defaults." : `No settings at this level — everything is inherited from the ${scopeData?.parent_label.toLowerCase()} level.`;
  const lockedCompanyName = scopeData?.path.find((item) => item.scope === "company")?.name;

  return (
    <div className="ac-page">
      <section className="ac-intro">
        <div>
          <h2>Which points alarm, at what severity, and after what delay</h2>
          <p>Alarm rules watch the live telemetry from every generator, ATS, fuel tank and PLC. When a rule's condition holds for its delay, an alarm is raised with the rule's severity, shown in Alarms, and emailed if the severity calls for it.</p>
          <p className="ac-levels">Settings are layered: <b>Platform</b> → <b>Reseller</b> → <b>Customer</b> → <b>Site</b> → <b>System</b>. Each level inherits from the one above and can change any rule for everything below it.</p>
        </div>
        <ul className="ac-roles">
          <li><b>Super Admin</b><span>Sets the platform defaults (severity definitions, every rule, custom rules) and can adjust any level.</span></li>
          <li><b>Reseller Admin</b><span>Adjusts rules for its reseller and its customers, sites and systems: on/off, severity, threshold and delay.</span></li>
          <li><b>Customer users</b><span>See the configuration that applies to their sites and systems (read-only).</span></li>
        </ul>
      </section>

      <div className="ac-hierarchy">
        {!customerRole && (
          <label><span>Reseller</span>
            <select value={resellerId || ""} disabled={!!lockedResellerId} onChange={(event) => select("reseller", event.target.value)}>
              {!lockedResellerId && <option value="">Platform defaults (all resellers)</option>}
              {lockedResellerId && !activeResellers.some((item) => item.id === lockedResellerId) && <option value={lockedResellerId}>{scopeData?.path[0]?.name || "My reseller"}</option>}
              {activeResellers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        )}
        <label><span>Customer</span>
          <select value={companyId || ""} disabled={!!lockedCompanyId || !resellerId && !lockedCompanyId} onChange={(event) => select("company", event.target.value)}>
            {lockedCompanyId
              ? <option value={lockedCompanyId}>{lockedCompanyName || "My organization"}</option>
              : <option value="">{resellerId ? "All customers" : "Select a reseller first"}</option>}
            {!lockedCompanyId && activeCompanies.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label><span>Site</span>
          <select value={siteId || ""} disabled={!companyId} onChange={(event) => select("site", event.target.value)}>
            <option value="">{companyId ? "All sites" : "Select a customer first"}</option>
            {activeSites.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label><span>System</span>
          <select value={systemId || ""} disabled={!siteId} onChange={(event) => select("system", event.target.value)}>
            <option value="">{siteId ? "All systems" : "Select a site first"}</option>
            {activeSystems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {(siteId || systemId || (!lockedCompanyId && companyId) || (!lockedResellerId && resellerId)) && (
          <button type="button" className="header-btn" onClick={() => select(lockedCompanyId ? "site" : lockedResellerId ? "company" : "reseller", "")}>Clear selection</button>
        )}
      </div>

      <div className="ac-toolbar">
        <div className="ac-crumbs">
          <span>Configuring</span>
          {mode === "platform"
            ? <b>Platform defaults</b>
            : scopeData?.path.map((item, index) => <b key={item.id}>{index > 0 && <i>›</i>}<small>{item.label}</small> {item.name}</b>)}
        </div>
        <div className="ac-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "rules"} className={tab === "rules" ? "active" : ""} onClick={() => setTab("rules")}>Alarm Rules <b>{draft.rules.length}</b></button>
          <button type="button" role="tab" aria-selected={tab === "severities"} className={tab === "severities" ? "active" : ""} onClick={() => setTab("severities")}>Severity Definitions</button>
        </div>
        <div className="ac-summary">
          <span><b>{counts.enabled}</b> enabled</span>
          <span className="ac-sev-critical-text"><b>{counts.critical}</b> {draft.severities.critical.label}</span>
          <span className="ac-sev-warning-text"><b>{counts.warning}</b> {draft.severities.warning.label}</span>
          <span className="ac-sev-info-text"><b>{counts.info}</b> {draft.severities.info.label}</span>
        </div>
      </div>

      {scopeData && (
        <div className={`ac-banner${scopeData.archived ? " ac-banner-warn" : ""}`}>
          {scopeData.archived
            ? <>This {scopeData.scope_label.toLowerCase()} is archived (or sits under an archived item) and cannot be configured.</>
            : editable
              ? <>Settings here apply to <b>{scopeName}</b>{scopeData.scope !== "system" ? " and everything under it" : ""}. Anything you leave unchanged is inherited from the <b>{scopeData.parent_label.toLowerCase()}</b> level. {scopeData.override_count ? `${scopeData.override_count} rule${scopeData.override_count === 1 ? " is" : "s are"} changed at this level.` : ""}</>
              : <>This is the alarm configuration in effect for <b>{scopeName}</b>. Contact your reseller or the platform administrator to change it.</>}
        </div>
      )}

      {tab === "severities" ? (
        <>
          {mode === "scope" && <p className="ac-hint">Severity definitions are platform-wide so a "Critical" alarm means the same thing everywhere.</p>}
          <SeverityDefinitions severities={draft.severities} editable={severityEditable} onChange={patchSeverity} />
        </>
      ) : (
        <>
          <div className="ac-filters">
            <button type="button" className={deviceFilter === "all" ? "active" : ""} onClick={() => setDeviceFilter("all")}>All devices</button>
            {DEVICE_ORDER.map((type) => <button type="button" key={type} className={deviceFilter === type ? "active" : ""} onClick={() => setDeviceFilter(type)}>{deviceLabel(type)} <b>{draft.rules.filter((rule) => rule.device_type === type).length}</b></button>)}
            <select value={severityFilter} aria-label="Filter by severity" onChange={(event) => setSeverityFilter(event.target.value as Severity | "all")}>
              <option value="all">All severities</option>
              {SEVERITY_ORDER.map((value) => <option key={value} value={value}>{draft.severities[value].label}</option>)}
            </select>
            <input type="search" placeholder="Search alarms or points…" value={search} onChange={(event) => setSearch(event.target.value)} />
            {mode === "platform" && editable && <button type="button" className="header-btn primary" onClick={() => setEditing(newRule(catalog))}>+ Add rule</button>}
          </div>
          {DEVICE_ORDER.filter((type) => visibleRules.some((rule) => rule.device_type === type)).map((type) => (
            <section key={type} className="ac-group">
              <h3>{deviceLabel(type)}</h3>
              <RulesTable
                rules={visibleRules.filter((rule) => rule.device_type === type)}
                catalog={catalog}
                severities={draft.severities}
                mode={mode}
                editable={editable}
                defaults={scopeData?.defaults}
                onPatch={patchRule}
                onEdit={setEditing}
                onDelete={(rule) => setConfirm({ title: "Delete alarm rule?", message: `"${rule.label}" will stop raising alarms once you save. Alarms it already raised are kept.`, label: "Delete", action: () => setDraft((current) => current && ({ ...current, rules: current.rules.filter((item) => item.key !== rule.key) })) })}
                onRevert={(rule) => { const base = scopeData?.defaults[rule.key]; if (base) patchRule(rule.key, base as Partial<AlarmRule>); }}
              />
            </section>
          ))}
          {!visibleRules.length && <div className="ac-empty">No alarm rules match these filters.</div>}
        </>
      )}

      <footer className={`ac-savebar${dirty ? " dirty" : ""}`}>
        <span>{dirty ? "You have unsaved changes." : updatedAt}</span>
        {error && <span className="ac-error" role="alert">{error}</span>}
        {editable && mode === "platform" && !dirty && <button type="button" className="header-btn" disabled={saving} onClick={() => setConfirm({ title: "Reset to built-in defaults?", message: "All platform rules, thresholds, delays and severity definitions return to the built-in defaults, and custom rules are removed. Reseller, customer, site and system settings are kept.", label: "Reset", action: () => resetPlatform.mutate(undefined, { onSuccess: () => toast.success("Platform alarm configuration reset to defaults."), onError: (err) => setError(errorText(err, "Could not reset the configuration.")) }) })}>Reset to defaults</button>}
        {editable && mode === "scope" && !dirty && !!scopeData?.override_count && <button type="button" className="header-btn" disabled={saving} onClick={() => setConfirm({ title: "Remove settings at this level?", message: `${scopeData.target.name} will inherit every alarm rule from the ${scopeData.parent_label.toLowerCase()} level.`, label: "Remove", action: () => resetScope.mutate(undefined, { onSuccess: () => toast.success(`${scopeData.target.name} now inherits from the ${scopeData.parent_label.toLowerCase()} level.`), onError: (err) => setError(errorText(err, "Could not reset the settings.")) }) })}>Inherit everything</button>}
        {dirty && <>
          <button type="button" className="header-btn" disabled={saving} onClick={() => { setDraft({ severities: clone(data.severities), rules: clone(data.rules) }); setError(""); }}>Discard</button>
          <button type="button" className="header-btn primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button>
        </>}
      </footer>

      {editing && (
        <RuleEditor
          initial={editing}
          catalog={catalog}
          existingKeys={draft.rules.map((rule) => rule.key)}
          onClose={() => setEditing(null)}
          onSave={(rule) => {
            setDraft((current) => current && ({ ...current, rules: current.rules.some((item) => item.key === rule.key) ? current.rules.map((item) => (item.key === rule.key ? rule : item)) : [...current.rules, rule] }));
            setEditing(null);
          }}
        />
      )}
      {confirm && <ConfirmDialog title={confirm.title} message={confirm.message} confirmLabel={confirm.label} onCancel={() => setConfirm(null)} onConfirm={() => { confirm.action(); setConfirm(null); }} />}
    </div>
  );
}
