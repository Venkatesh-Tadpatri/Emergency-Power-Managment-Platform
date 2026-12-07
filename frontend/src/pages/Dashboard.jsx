import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/LocalAuth";
import { IconAlert, IconBuilding, IconPanel, IconResellers, IconSettings, IconUsers } from "../components/common/Icons";
import { InfoCard, StatsGrid } from "../components/common/StatCard";
import { usePageHeader } from "../components/layout/HeaderContext";
import { useCompanies } from "../queries/companies";
import { useMe } from "../queries/me";
import { useResellers } from "../queries/resellers";
import { useSites, useSystems } from "../queries/systems";
import { ResellerCompanies } from "./resellers/ResellerCompanies";

export function Dashboard() {
  const auth = useAuth();
  const navigate = useNavigate();
  const { data: me } = useMe(auth.isAuthenticated);
  const { data: resellers } = useResellers();
  const { data: companies } = useCompanies();
  const { data: sites } = useSites();
  const { data: systems } = useSystems();
  usePageHeader("Dashboard");

  if (me && me.role && !me.permissions.manage_resellers) {
    if (me.company_id) return <Navigate to={`/companies/${me.company_id}`} replace />;
    // Reseller admins have their own scoped dashboard at `/`. Redirecting them to
    // the reseller route sends them on to `companies`, making the Dashboard
    // sidebar item appear broken and leaving Active Customers selected.
    if (me.reseller_id && me.role !== "reseller_admin") return <Navigate to={`/resellers/${me.reseller_id}`} replace />;
  }
  if (me && !me.role) return <div className="center-screen" style={{ flexDirection: "column", gap: 8, textAlign: "center" }}><strong>Your account is active.</strong><span style={{ color: "var(--text-dim)" }}>Your administrator will now assign your access. Refresh this page once they have done so.</span></div>;
  if (me?.role === "reseller_admin" && me.reseller_id) {
    return <ResellerCompanies resellerIdOverride={me.reseller_id} dashboard />;
  }

  const activeResellers = (resellers || []).filter((reseller) => reseller.status !== "archived");
  const activeResellerIds = new Set(activeResellers.map((reseller) => reseller.id));
  const activeCompanies = (companies || []).filter((company) => company.status !== "archived" && activeResellerIds.has(company.reseller_id));
  const activeCompanyIds = new Set(activeCompanies.map((company) => company.id));
  const activeSites = (sites || []).filter((site) => site.status !== "archived" && activeCompanyIds.has(site.customer_id));
  const activeSiteIds = new Set(activeSites.map((site) => site.id));
  const activeSystems = (systems || []).filter((system) => activeCompanyIds.has(system.company_id) && activeSiteIds.has(system.site_id));
  return <>
    <StatsGrid stats={[{ label: "Total Resellers", value: activeResellers.length, color: "var(--purple)", icon: IconResellers, onClick: () => navigate("/resellers") }, { label: "Total Customers", value: activeCompanies.length, color: "var(--blue)", icon: IconBuilding, onClick: () => navigate("/companies") }, { label: "Total Sites", value: activeSites.length, color: "var(--amber)", icon: IconPanel }, { label: "Total Systems", value: activeSystems.length, color: "var(--cyan)", icon: IconPanel }]} />
    <div className="section-header" style={{ marginTop: 22 }}><div><div className="section-title">Reseller Overview</div><div className="section-sub">Rollup status by reseller</div></div></div>
    <div className="card-grid dashboard-reseller-grid">{activeResellers.map((reseller) => {
      const resellerCompanies = activeCompanies.filter((company) => company.reseller_id === reseller.id);
      const companyIds = new Set(resellerCompanies.map((company) => company.id));
      const resellerSystems = activeSystems.filter((system) => companyIds.has(system.company_id));
      const offlineDevices = resellerSystems.filter((system) => system.status === "offline").length;
      return <InfoCard key={reseller.id} title={reseller.name} icon={IconResellers} stats={[{ label: "Customers", value: resellerCompanies.length, color: "var(--blue)" }, { label: "Sites", value: activeSites.filter((site) => companyIds.has(site.customer_id)).length, color: "var(--purple)" }, { label: "Total systems", value: resellerSystems.length, color: "var(--cyan)" }, { label: "Offline systems", value: offlineDevices, color: offlineDevices === 0 ? "var(--green)" : "var(--red)" }]} onClick={() => navigate(`/resellers/${reseller.id}/companies`)} />;
    })}</div>
    {me?.permissions.manage_resellers && <><div className="section-header" style={{ marginTop: 22 }}><div><div className="section-title">Quick Actions</div></div></div><div className="quick-actions-grid"><button className="quick-action-btn" style={{ "--qa-color": "#7c3aed" }} onClick={() => navigate("/resellers")}><IconResellers size={18} />Resellers</button><button className="quick-action-btn" style={{ "--qa-color": "#dc2626" }} onClick={() => navigate("/alarms")}><IconAlert size={18} />All Alarms</button><button className="quick-action-btn" style={{ "--qa-color": "#db2777" }} onClick={() => navigate("/users")}><IconUsers size={18} />Users</button><button className="quick-action-btn" style={{ "--qa-color": "#64748b" }} onClick={() => navigate("/settings")}><IconSettings size={18} />Settings</button></div></>}
  </>;
}
