import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";

import { api } from "../../api/client";
import { TrendChart, type TrendSeries } from "../../components/analytics/TrendChart";
import { usePageHeader } from "../../components/layout/HeaderContext";
import type { DeviceHistory, HistoryPoint, HistoryResponse } from "../../hooks/useTelemetry";
import { useCompanies } from "../../queries/companies";
import { useResellers } from "../../queries/resellers";
import { useAllAts, useAllGenerators, useAllPanels, useSites, useSystems } from "../../queries/systems";

type EquipmentKind = "generator" | "ats";
type EquipmentChoice = { id: string; name: string; kind: EquipmentKind; resellerName: string; companyName: string; systemId: string; systemName: string; siteId: string; siteName: string; summary: string };
type Tag = { key: keyof HistoryPoint; label: string; unit: string; category: string; digital?: boolean; event?: boolean; color: string; decimals?: number };
type RangeKey = "1h" | "4h" | "today" | "week" | "month" | "year" | "last_year" | "custom";

const PALETTE = ["#2563eb", "#16a34a", "#7c3aed", "#0891b2", "#ca8a04", "#db2777", "#4f46e5", "#0f766e", "#9333ea", "#0369a1", "#65a30d", "#a16207", "#be185d", "#475569"];
const STATUS_COLORS = ["#2563eb", "#14b8a6", "#8b5cf6", "#22c55e"];
const tag = (key: keyof HistoryPoint, label: string, unit: string, category: string, index: number, extra: Partial<Tag> = {}): Tag => ({ key, label, unit, category, color: PALETTE[index % PALETTE.length], ...extra });

const GENERATOR_TAGS: Tag[] = [
  tag("active_power_kw", "kW", "kW", "Power", 0), tag("load_percentage", "%kW", "%", "Power", 1),
  tag("apparent_power_kva", "kVA", "kVA", "Power", 2), tag("reactive_power_kvar", "kVAR", "kVAR", "Power", 3),
  tag("power_factor", "Power Factor", "PF", "Power", 4, { decimals: 2 }),
  tag("voltage_ab", "Voltage A-B", "V", "Voltage", 5), tag("voltage_bc", "Voltage B-C", "V", "Voltage", 6), tag("voltage_ca", "Voltage C-A", "V", "Voltage", 7),
  tag("current_a", "Current A", "A", "Current", 8), tag("current_b", "Current B", "A", "Current", 9), tag("current_c", "Current C", "A", "Current", 10),
  tag("frequency", "Frequency", "Hz", "Engine", 11, { decimals: 2 }), tag("oil_pressure_psi", "Oil Pressure", "PSI", "Engine", 12),
  tag("coolant_temperature_c", "Water Temperature", "°C", "Engine", 13), tag("battery_voltage", "Battery Voltage", "V DC", "Engine", 14, { decimals: 2 }),
  tag("fuel_level_percent", "Fuel Level", "%", "Engine", 15), tag("engine_hours", "Engine Hours", "hours", "Engine", 16, { decimals: 1 }),
  { key: "running", label: "Running", unit: "state", category: "Status (digital)", digital: true, color: STATUS_COLORS[0] },
];

const ATS_TAGS: Tag[] = [
  tag("active_power_kw", "kW", "kW", "Power", 0),
  tag("voltage_ab", "Voltage A-B", "V", "Voltage", 5), tag("voltage_bc", "Voltage B-C", "V", "Voltage", 6), tag("voltage_ca", "Voltage C-A", "V", "Voltage", 7),
  tag("current_a", "Current A", "A", "Current", 8), tag("current_b", "Current B", "A", "Current", 9), tag("current_c", "Current C", "A", "Current", 10),
  tag("frequency", "Frequency", "Hz", "Power", 11, { decimals: 2 }),
  tag("time_to_bus", "Time to Buss", "sec", "Transfer Events", 12, { event: true, decimals: 1 }),
  tag("time_to_available", "Time to Available", "sec", "Transfer Events", 13, { event: true, decimals: 1 }),
  { key: "utility_available", label: "Normal Available", unit: "state", category: "Status (digital)", digital: true, color: STATUS_COLORS[0] },
  { key: "emergency_available", label: "Emergency Available", unit: "state", category: "Status (digital)", digital: true, color: STATUS_COLORS[1] },
  { key: "connected_to_normal", label: "Connected to Normal", unit: "state", category: "Status (digital)", digital: true, color: STATUS_COLORS[2] },
  { key: "connected_to_emergency", label: "Connected to Emergency", unit: "state", category: "Status (digital)", digital: true, color: STATUS_COLORS[3] },
];

const RANGE_OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: "1h", label: "Last Hour" }, { key: "4h", label: "Last 4 Hours" }, { key: "today", label: "Today" },
  { key: "week", label: "This Week" }, { key: "month", label: "This Month" }, { key: "year", label: "This Year" }, { key: "last_year", label: "Last Year" },
];

function localInput(date: Date) {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

function presetRange(key: RangeKey): [Date, Date] {
  const end = new Date();
  const start = new Date(end);
  if (key === "1h") start.setHours(start.getHours() - 1);
  else if (key === "4h") start.setHours(start.getHours() - 4);
  else if (key === "today") start.setHours(0, 0, 0, 0);
  else if (key === "week") { start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); }
  else if (key === "month") { start.setHours(0, 0, 0, 0); start.setDate(1); }
  else if (key === "year") { start.setHours(0, 0, 0, 0); start.setMonth(0, 1); }
  else if (key === "last_year") { start.setFullYear(start.getFullYear() - 1, 0, 1); start.setHours(0, 0, 0, 0); end.setFullYear(end.getFullYear() - 1, 11, 31); end.setHours(23, 59, 59, 999); }
  return [start, end];
}

export function Trending() {
  usePageHeader("Trending");
  const [params] = useSearchParams();
  const { data: resellers = [] } = useResellers();
  const { data: companies = [] } = useCompanies();
  const { data: sites = [] } = useSites();
  const { data: systems = [] } = useSystems();
  const { data: panels = [] } = useAllPanels();
  const { data: generators = [] } = useAllGenerators();
  const { data: ats = [] } = useAllAts();
  const [resellerId, setResellerId] = useState(params.get("resellerId") || params.get("reseller") || "");
  const [companyId, setCompanyId] = useState(params.get("companyId") || params.get("company") || "");
  const [siteId, setSiteId] = useState(params.get("siteId") || params.get("site") || "");
  const [systemId, setSystemId] = useState(params.get("systemId") || "");
  const [equipmentId, setEquipmentId] = useState("");
  const [range, setRange] = useState<RangeKey>("1h");
  const initial = presetRange("1h");
  const [start, setStart] = useState(localInput(initial[0]));
  const [end, setEnd] = useState(localInput(initial[1]));
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [runSignature, setRunSignature] = useState("");

  const systemById = useMemo(() => new Map(systems.map((item) => [item.id, item])), [systems]);
  const panelById = useMemo(() => new Map(panels.map((item) => [item.id, item])), [panels]);
  const equipment = useMemo<EquipmentChoice[]>(() => {
    const rows: EquipmentChoice[] = [];
    const add = (kind: EquipmentKind, item: typeof generators[number] | typeof ats[number]) => {
      const panel = panelById.get(item.panel_id); const system = panel && systemById.get(panel.system_id);
      if (!system || system.archived) return;
      const company = companies.find((entry) => entry.id === system.company_id);
      const reseller = resellers.find((entry) => entry.id === company?.reseller_id);
      const summary = kind === "generator"
        ? ["Generator", "make" in item && item.make, "model" in item && item.model, "rated_kw" in item && item.rated_kw ? `${item.rated_kw} kW` : ""].filter(Boolean).join(" · ")
        : ["ATS", "manufacturer" in item && item.manufacturer, "rated_amps" in item && item.rated_amps ? `${item.rated_amps} A` : ""].filter(Boolean).join(" · ");
      rows.push({ id: item.id, name: item.name, kind, resellerName: reseller?.name || "—", companyName: company?.name || "—", systemId: system.id, systemName: system.name, siteId: system.site_id, siteName: system.site_name || sites.find((site) => site.id === system.site_id)?.name || "—", summary });
    };
    generators.forEach((item) => add("generator", item)); ats.forEach((item) => add("ats", item));
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }, [generators, ats, panelById, systemById, sites, companies, resellers]);

  // Equipment faceplates deep-link here with systemId/device. Hydrate the parent filters once the
  // portfolio lists arrive so the builder opens at that exact asset instead of a disabled selector.
  useEffect(() => {
    const system = systems.find((item) => item.id === systemId);
    const site = sites.find((item) => item.id === (system?.site_id || siteId));
    const resolvedCompanyId = system?.company_id || site?.customer_id || companyId;
    if (system && !siteId) setSiteId(system.site_id);
    if (resolvedCompanyId && !companyId) setCompanyId(resolvedCompanyId);
    const company = companies.find((item) => item.id === resolvedCompanyId);
    if (company && !resellerId) setResellerId(company.reseller_id);
  }, [systemId, systems, sites, companies, siteId, companyId, resellerId]);
  useEffect(() => {
    if (equipmentId) return;
    const raw = params.get("device") || "";
    const id = raw.includes(":") ? raw.split(":").slice(1).join(":") : raw;
    if (id && equipment.some((item) => item.id === id)) setEquipmentId(id);
  }, [equipment, equipmentId, params]);

  const selected = equipment.find((item) => item.id === equipmentId);
  const tags = selected?.kind === "ats" ? ATS_TAGS : GENERATOR_TAGS;
  const visibleCompanies = companies.filter((item) => item.status !== "archived" && (!resellerId || item.reseller_id === resellerId));
  const visibleSites = sites.filter((item) => item.status !== "archived" && (!companyId || item.customer_id === companyId));
  const visibleSystems = systems.filter((item) => !item.archived && (!companyId || item.company_id === companyId) && (!siteId || item.site_id === siteId));
  const visibleEquipment = equipment.filter((item) => (!systemId || item.systemId === systemId) && (!siteId || item.siteId === siteId));
  const signature = JSON.stringify({ resellerId, companyId, siteId, systemId, equipmentId, range, start, end, selectedTags: [...selectedTags].sort() });
  const stale = Boolean(runSignature && runSignature !== signature);

  const query = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Select equipment before running the query.");
      const [from, to] = range === "custom" ? [new Date(start), new Date(end)] : presetRange(range);
      if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to) throw new Error("Choose a valid start and end time.");
      // Keep the accepted legacy range key for rolling deployments. Updated backends use the exact
      // start/end values; older instances ignore them but no longer reject the whole request.
      const response = await api.get<HistoryResponse>("/api/telemetry/history", { params: { system_ids: selected.systemId, device_id: selected.id, range: "1h", start: from.toISOString(), end: to.toISOString() }, timeout: 45_000 });
      return { response: response.data, from: from.getTime(), to: to.getTime(), tags: tags.filter((item) => selectedTags.includes(String(item.key))), equipment: selected };
    },
    onSuccess: () => setRunSignature(signature),
  });

  const changeRange = (key: RangeKey) => {
    setRange(key);
    if (key !== "custom") { const [from, to] = presetRange(key); setStart(localInput(from)); setEnd(localInput(to)); }
  };
  const changeEquipment = (id: string) => { setEquipmentId(id); setSelectedTags([]); };
  const groups = [...new Set(tags.map((item) => item.category))];
  const result = query.data;
  const rawDevice = result?.response.devices[0];
  const device = rawDevice ? { ...rawDevice, points: rawDevice.points.map(deriveElectricalValues) } : undefined;
  const rows = result && device ? buildRows(device, result.tags).slice(0, 500) : [];

  return <div className="trending-page">
    <section className="trending-heading"><div><h2>Trending</h2><p>Build an ad-hoc telemetry query for one piece of equipment. Results remain unchanged until you run the query again.</p></div>{stale && <span className="trending-stale">Filters changed · query is stale</span>}</section>

    <section className="trending-builder">
      <div className="trending-filter-grid">
        <label>Reseller<select value={resellerId} onChange={(event) => { setResellerId(event.target.value); setCompanyId(""); setSiteId(""); setSystemId(""); changeEquipment(""); }}><option value="">Select reseller</option>{resellers.filter((item) => item.status !== "archived").map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <label>Customer<select value={companyId} onChange={(event) => { setCompanyId(event.target.value); setSiteId(""); setSystemId(""); changeEquipment(""); }} disabled={!resellerId}><option value="">Select customer</option>{visibleCompanies.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <label>Site<select value={siteId} onChange={(event) => { setSiteId(event.target.value); setSystemId(""); changeEquipment(""); }} disabled={!companyId}><option value="">Select site</option>{visibleSites.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <label>System<select value={systemId} onChange={(event) => { setSystemId(event.target.value); changeEquipment(""); }} disabled={!siteId}><option value="">Select system</option>{visibleSystems.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <label>Equipment<select value={equipmentId} onChange={(event) => changeEquipment(event.target.value)} disabled={!systemId}><option value="">Select equipment</option>{visibleEquipment.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <div className="trending-equipment-summary"><span>Equipment summary</span><b>{selected?.name || "No equipment selected"}</b><small>{selected ? `${selected.summary} · ${selected.systemName}` : "Choose a reseller, customer, site, system and equipment."}</small></div>
      </div>
      <div className="trending-range-row">
        <div><span className="trending-field-label">Date range</span><div className="trending-presets">{RANGE_OPTIONS.map((item) => <button type="button" className={range === item.key ? "active" : ""} onClick={() => changeRange(item.key)} key={item.key}>{item.label}</button>)}<button type="button" className={range === "custom" ? "active" : ""} onClick={() => setRange("custom")}>Custom</button></div></div>
        <label className="trending-date-field">Start date &amp; time<input type="datetime-local" value={start} onChange={(event) => { setStart(event.target.value); setRange("custom"); }} /><small>DD-MM-YYYY · 24-hour HH:MM</small></label>
        <label className="trending-date-field">End date &amp; time<input type="datetime-local" value={end} onChange={(event) => { setEnd(event.target.value); setRange("custom"); }} /><small>DD-MM-YYYY · 24-hour HH:MM</small></label>
      </div>
    </section>

    <section className="trending-tag-panel">
      <header><div><h3>Tags</h3><p>{selected ? `Only tags available for ${selected.name}` : "Select equipment to see its tags"}</p></div><div><button type="button" onClick={() => setSelectedTags(tags.map((item) => String(item.key)))} disabled={!selected}>Select All</button><button type="button" onClick={() => setSelectedTags([])} disabled={!selectedTags.length}>Clear</button></div></header>
      {selected && <div className="trending-tag-groups">{groups.map((group) => <fieldset key={group}><legend>{group}</legend>{tags.filter((item) => item.category === group).map((item) => <label key={String(item.key)}><input type="checkbox" checked={selectedTags.includes(String(item.key))} onChange={() => setSelectedTags((current) => current.includes(String(item.key)) ? current.filter((key) => key !== item.key) : [...current, String(item.key)])} /><i style={{ background: item.color }} />{item.label}<small>{item.unit === "state" ? "ON / OFF" : item.unit}</small></label>)}</fieldset>)}</div>}
      <footer><span>{selectedTags.length} tag{selectedTags.length === 1 ? "" : "s"} selected</span><button className="header-btn primary" type="button" disabled={!selected || !selectedTags.length || query.isPending} onClick={() => query.mutate()}>{query.isPending ? "Running…" : "Run Query"}</button></footer>
    </section>

    {query.isError && <div className="analytics-banner error"><b>Query could not run.</b> {queryErrorMessage(query.error)}</div>}
    {!result && !query.isPending && <div className="trending-empty">Select equipment, tags and a range, then run the query.</div>}
    {result && <Results device={device} tags={result.tags} from={result.from} to={result.to} rows={rows} equipment={result.equipment} />}
  </div>;
}

type DataRow = { t: number; values: Record<string, number | undefined> };
function buildRows(device: DeviceHistory, tags: Tag[]): DataRow[] {
  return [...device.points].reverse().filter((point) => tags.some((item) => typeof point[item.key] === "number")).map((point) => ({ t: point.t, values: Object.fromEntries(tags.map((item) => [String(item.key), point[item.key] as number | undefined])) }));
}

function Results({ device, tags, from, to, rows, equipment }: { device?: DeviceHistory; tags: Tag[]; from: number; to: number; rows: DataRow[]; equipment: EquipmentChoice }) {
  const times = device?.points.map((point) => point.t) || [];
  const numeric = tags.filter((item) => !item.digital && !item.event);
  const events = tags.filter((item) => item.event);
  const digital = tags.filter((item) => item.digital);
  const units = [...new Set(numeric.map((item) => item.unit))];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const baseName = `${equipment.name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}-${stamp}`;
  return <section className="trending-results">
    <header><div><h3>Query results</h3><p>{equipment.name} · {new Date(from).toLocaleString()} — {new Date(to).toLocaleString()} · {device?.points.length || 0} samples</p></div><div><button type="button" onClick={() => exportRows("csv", baseName, rows, tags, equipment, from, to)}>Export CSV</button><button type="button" onClick={() => exportRows("json", baseName, rows, tags, equipment, from, to)}>Export JSON</button></div></header>
    {!device?.points.length ? <div className="trending-empty">No stored telemetry was found for this equipment and range.</div> : <>
      <div className="trending-chart-grid">{units.map((unit) => {
        const unitTags = numeric.filter((item) => item.unit === unit);
        const series: TrendSeries[] = unitTags.map((item) => ({ key: String(item.key), label: item.label, color: item.color, points: device.points.map((point) => typeof point[item.key] === "number" ? point[item.key] as number : Number.NaN) }));
        return <TrendChart key={unit} title={unitTags.map((item) => item.label).join(" · ")} series={series} unit={` ${unit}`} decimals={Math.max(...unitTags.map((item) => item.decimals ?? 1))} times={times} domain={[from, to]} height={150} />;
      })}</div>
      {events.length > 0 && <EventDots tags={events} points={device.points} from={from} to={to} />}
      {digital.length > 0 && <StateBars tags={digital} points={device.points} from={from} to={to} />}
      <DataTable rows={rows} tags={tags} />
    </>}
  </section>;
}

function EventDots({ tags, points, from, to }: { tags: Tag[]; points: HistoryPoint[]; from: number; to: number }) {
  const values = tags.flatMap((tag) => points.flatMap((point) => typeof point[tag.key] === "number" ? [point[tag.key] as number] : []));
  const top = Math.max(12, ...values); const x = (t: number) => 55 + ((t - from) / (to - from)) * 720; const y = (v: number) => 155 - (v / top) * 125;
  return <div className="trending-special-chart"><h4>Transfer event timing <span>NFPA 110 Type 10 threshold: 10.0 sec</span></h4><svg viewBox="0 0 800 180" role="img" aria-label="Transfer timing event dots"><line x1="55" x2="775" y1={y(10)} y2={y(10)} className="trending-threshold" /><text x="50" y={y(10)} textAnchor="end" className="trend-axis-label">10.0</text>{tags.flatMap((tag) => points.map((point) => typeof point[tag.key] === "number" ? <circle key={`${String(tag.key)}-${point.t}`} cx={x(point.t)} cy={y(point[tag.key] as number)} r="4" fill={tag.color}><title>{tag.label}: {point[tag.key]} sec · {new Date(point.t).toLocaleString()}</title></circle> : null))}<line x1="55" x2="775" y1="155" y2="155" className="trend-axis-line" /></svg><div className="trend-legend">{tags.map((tag) => <span key={String(tag.key)}><i style={{ background: tag.color }} />{tag.label}</span>)}</div></div>;
}

function StateBars({ tags, points, from, to }: { tags: Tag[]; points: HistoryPoint[]; from: number; to: number }) {
  const [hover, setHover] = useState<number | null>(null);
  return <div className="trending-state-chart"><h4>Digital status</h4><div className="state-bars" onMouseLeave={() => setHover(null)}>{tags.map((tag) => <div className="state-row" key={String(tag.key)}><span><i style={{ background: tag.color }} />{tag.label}</span><div className="state-track">{points.map((point, index) => {
    const value = point[tag.key] as number | undefined; if (value !== 1) return null;
    const next = points[index + 1]?.t ?? to; const left = ((point.t - from) / (to - from)) * 100; const width = Math.max(.25, ((next - point.t) / (to - from)) * 100);
    return <i key={point.t} style={{ left: `${left}%`, width: `${width}%`, background: tag.color }} onMouseMove={() => setHover(point.t)} />;
  })}{hover != null && <b className="state-cursor" style={{ left: `${((hover - from) / (to - from)) * 100}%` }} />}</div></div>)}</div>{hover != null && <div className="state-tooltip"><b>{new Date(hover).toLocaleString()}</b>{tags.map((tag) => { const point = [...points].reverse().find((item) => item.t <= hover && typeof item[tag.key] === "number"); return <span key={String(tag.key)}>{tag.label}: <b>{point?.[tag.key] === 1 ? "ON" : "OFF"}</b></span>; })}</div>}</div>;
}

function DataTable({ rows, tags }: { rows: DataRow[]; tags: Tag[] }) {
  return <div className="trending-data"><header><h4>Data table</h4><span>Newest first · {rows.length} of 500 rows maximum</span></header><div><table><thead><tr><th>Timestamp</th>{tags.map((tag) => <th key={String(tag.key)}>{tag.label}<small>{tag.unit}</small></th>)}</tr></thead><tbody>{rows.map((row) => <tr key={row.t}><td>{new Date(row.t).toLocaleString()}</td>{tags.map((tag) => <td key={String(tag.key)}>{formatValue(row.values[String(tag.key)], tag)}</td>)}</tr>)}</tbody></table></div></div>;
}

function formatValue(value: number | undefined, tag: Tag) { if (value == null || !Number.isFinite(value)) return "—"; if (tag.digital) return value ? "ON" : "OFF"; return `${value.toFixed(tag.decimals ?? 1)} ${tag.unit}`; }
function deriveElectricalValues(point: HistoryPoint): HistoryPoint {
  const voltages = [point.voltage_ab, point.voltage_bc, point.voltage_ca].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const currents = [point.current_a, point.current_b, point.current_c].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const voltage = voltages.length ? voltages.reduce((sum, value) => sum + value, 0) / voltages.length : undefined;
  const current = currents.length ? currents.reduce((sum, value) => sum + value, 0) / currents.length : undefined;
  const calculatedKva = voltage != null && current != null ? Math.sqrt(3) * voltage * current / 1000 : undefined;
  const kva = point.apparent_power_kva ?? calculatedKva;
  const calculatedPf = point.active_power_kw != null && kva != null && kva > 0 ? Math.min(1, Math.abs(point.active_power_kw / kva)) : undefined;
  const pf = point.power_factor ?? calculatedPf;
  const calculatedKvar = kva != null && point.active_power_kw != null ? Math.sqrt(Math.max(0, kva ** 2 - point.active_power_kw ** 2)) : undefined;
  return { ...point, apparent_power_kva: kva, power_factor: pf, reactive_power_kvar: point.reactive_power_kvar ?? calculatedKvar };
}
function queryErrorMessage(error: unknown) {
  if (typeof error === "object" && error && "response" in error) {
    const response = (error as { response?: { data?: { detail?: string } } }).response;
    if (response?.data?.detail) return response.data.detail;
  }
  return error instanceof Error && !error.message.includes("status code") ? error.message : "Check the selected range and try again.";
}
function exportRows(kind: "csv" | "json", baseName: string, rows: DataRow[], tags: Tag[], equipment: EquipmentChoice, from: number, to: number) {
  const columns = ["Timestamp", ...tags.map((tag) => tag.label)];
  const records = rows.map((row) => Object.fromEntries([[columns[0], new Date(row.t).toISOString()], ...tags.map((tag) => {
    const value = row.values[String(tag.key)];
    return [tag.label, value == null || !Number.isFinite(value) ? "" : formatValue(value, tag)];
  })]));
  const report = {
    title: "CPC Equipment Trending Report", equipment: equipment.name,
    equipment_type: equipment.kind === "generator" ? "Generator" : "Automatic Transfer Switch",
    reseller: equipment.resellerName, customer: equipment.companyName, site: equipment.siteName, system: equipment.systemName,
    range_start: new Date(from).toISOString(), range_end: new Date(to).toISOString(), generated_at: new Date().toISOString(),
  };
  const quote = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const metadata = [["CPC EQUIPMENT TRENDING REPORT", ""], ["Equipment", report.equipment], ["Equipment Type", report.equipment_type], ["Reseller", report.reseller], ["Customer", report.customer], ["Site", report.site], ["System", report.system], ["Range Start", report.range_start], ["Range End", report.range_end], ["Generated At", report.generated_at], [], columns];
  const content = kind === "json" ? JSON.stringify({ report, columns, rows: records }, null, 2) : "\uFEFF" + [...metadata, ...records.map((record) => columns.map((column) => record[column]))].map((row) => row.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([content], { type: kind === "json" ? "application/json" : "text/csv" })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${baseName}.${kind}`; anchor.click(); URL.revokeObjectURL(url);
}
