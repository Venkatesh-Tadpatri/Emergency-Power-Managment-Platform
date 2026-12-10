import { useState } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/LocalAuth";

import { IconChevronsLeft } from "../common/Icons";
import { useMe } from "../../queries/me";
import { useCompany } from "../../queries/companies";
import { useReseller } from "../../queries/resellers";
import { HeaderProvider } from "./HeaderContext";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";
import { currentNavState } from "./navContext";

const SIDEBAR_COLLAPSED_KEY = "cpc.sidebarCollapsed";

const ROLE_LABEL: Record<string, string> = {
  superadmin: "Super Admin",
  reseller_admin: "Reseller Admin",
  company_admin: "Customer Admin",
  system_operator: "System Operator",
  system_viewer: "System Viewer",
};

export function AppShell() {
  const auth = useAuth();
  const navigate = useNavigate();
  const { data: me } = useMe(auth.isAuthenticated);
  const { data: scopedCompany } = useCompany(me?.company_id || undefined);
  const resellerId = me?.reseller_id || scopedCompany?.reseller_id;
  const { data: reseller } = useReseller(me?.role !== "superadmin" ? resellerId || undefined : undefined);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // Private-browsing/storage-denied — collapse still works for this session.
      }
      return next;
    });
  };
  // The stored session only carries the email; `me` (from /api/me) is the reliable source.
  const displayName = me?.display_name || me?.email || auth.user?.profile.name || auth.user?.profile.email;
  const displayEmail = me?.email || auth.user?.profile.email;
  const roleLabel = me ? (me.role && ROLE_LABEL[me.role]) || "No role assigned" : "Signed in";
  const initials = (displayEmail || "?").slice(0, 2).toUpperCase();
  const openProfile = () => navigate("/profile", { state: currentNavState() });

  return (
    <HeaderProvider>
      <div className={`sidebar${collapsed ? " collapsed" : ""}`}>
        <div className="sidebar-header">
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <IconChevronsLeft size={16} />
          </button>
          <img className="sidebar-logo" src={reseller?.logo_data || "/images/cpc-logo.png"} alt={reseller?.logo_data ? `${reseller.name} logo` : "CPC"} />
          <div className="sidebar-brand-copy">
            <div className="sidebar-brand">{reseller?.logo_data ? "Powered by CPC" : "Critical Infrastructure. Managed."}</div>
          </div>
        </div>
        <Sidebar />
        <div className="sidebar-footer">
          <div className="avatar" style={{ cursor: "pointer" }} onClick={openProfile}>
            {initials}
          </div>
          <div style={{ cursor: "pointer" }} onClick={openProfile}>
            <div className="user-name">{displayName || "Signed in"}</div>
            <div className="user-role">{roleLabel}</div>
          </div>
        </div>
      </div>
      <div className="main">
        <Header />
        <div className="content">
          <Outlet />
        </div>
      </div>
    </HeaderProvider>
  );
}
