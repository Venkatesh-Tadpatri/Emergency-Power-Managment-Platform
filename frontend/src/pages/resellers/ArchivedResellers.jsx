import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/LocalAuth";

import { ConfirmDialog } from "../../components/common/ConfirmDialog";
import { IconResellers } from "../../components/common/Icons";
import { InfoCard } from "../../components/common/StatCard";
import { useToast } from "../../components/common/Toast";
import { usePageHeader } from "../../components/layout/HeaderContext";
import { useCompanies } from "../../queries/companies";
import { useMe } from "../../queries/me";
import { useDeleteReseller, useMoveResellerCustomers, useResellers, useUnarchiveReseller } from "../../queries/resellers";
import { useSites, useSystems } from "../../queries/systems";

export function ArchivedResellers() {
  const navigate = useNavigate();
  const auth = useAuth();
  const toast = useToast();
  const { data: me } = useMe(auth.isAuthenticated);
  const { data: resellers } = useResellers();
  const { data: companies } = useCompanies();
  const { data: sites } = useSites();
  const { data: systems } = useSystems();
  const unarchiveReseller = useUnarchiveReseller();
  const deleteReseller = useDeleteReseller();
  const moveCustomers = useMoveResellerCustomers();
  const [deleting, setDeleting] = useState(null);
  const [replacement, setReplacement] = useState("");
  const [customersMoved, setCustomersMoved] = useState(false);
  const [restoring, setRestoring] = useState(null);

  usePageHeader("Archived Resellers", [{ label: "Active Resellers", onClick: () => navigate("/resellers") }]);

  const canManage = !!me?.permissions.manage_resellers;
  if (!canManage) {
    return <div className="center-screen" style={{ height: "auto", padding: 40 }}>Only superadmins can manage archived resellers.</div>;
  }

  const archived = (resellers || []).filter((r) => r.status === "archived");
  const busy = unarchiveReseller.isPending || deleteReseller.isPending || moveCustomers.isPending;

  return (
    <div className="companies-directory archived-directory">
      {archived.length === 0 ? (
        <div className="reseller-customers-empty">No archived resellers.</div>
      ) : (
        <>
          <div className="directory-filter-count">{archived.length} archived reseller{archived.length === 1 ? "" : "s"}</div>
          <div className="card-grid reseller-customers-grid archived-card-grid">
            {archived.map((r) => {
              const resellerCompanies = (companies || []).filter((company) => company.reseller_id === r.id);
              const companyIds = new Set(resellerCompanies.map((company) => company.id));
              const resellerSites = (sites || []).filter((site) => companyIds.has(site.customer_id));
              const resellerSystems = (systems || []).filter((system) => companyIds.has(system.company_id));
              return (
                <div className="reseller-company-card-shell archived-card-shell" key={r.id}>
                  <InfoCard
                    title={r.name}
                    status="archived"
                    subtitle={r.contact_name ? `Contact: ${r.contact_name}` : "No contact recorded"}
                    icon={IconResellers}
                    stats={[
                      { label: "Customers", value: resellerCompanies.length, color: "var(--blue)" },
                      { label: "Sites", value: resellerSites.length, color: "var(--cyan)" },
                      { label: "Systems", value: resellerSystems.length, color: "var(--cyan)" },
                    ]}
                    footer={<>
                      <dl className="archived-card-details">
                        <dt>Email</dt><dd className="mono">{r.contact_email || "—"}</dd>
                        <dt>Phone</dt><dd className="mono">{r.contact_phone || "—"}</dd>
                      </dl>
                      <div className="archived-card-actions">
                        <button type="button" className="header-btn" disabled={busy} onClick={() => setRestoring(r)}>Unarchive</button>
                        <button type="button" className="header-btn danger" disabled={busy} onClick={() => { setDeleting(r); setReplacement(""); setCustomersMoved(false); }}>Delete</button>
                      </div>
                    </>}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete reseller permanently"
          message={<>
            <span>Permanently delete <b>"{deleting.name}"</b>? This cannot be undone.</span>
            {(() => {
              const customerCount = (companies || []).filter((company) => company.reseller_id === deleting.id).length;
              if (!customerCount) return null;
              return <label className="form-row" style={{ display: "block", marginTop: 16 }}>
                <span>Reassign {customerCount} existing customer{customerCount === 1 ? "" : "s"} to *</span>
                <select value={replacement} onChange={(event) => setReplacement(event.target.value)} disabled={customersMoved || busy} style={{ width: "100%", marginTop: 8 }}>
                  <option value="">Select a replacement reseller</option>
                  {(resellers || []).filter((reseller) => reseller.status !== "archived" && reseller.id !== deleting.id).map((reseller) => <option key={reseller.id} value={reseller.id}>{reseller.name}</option>)}
                </select>
              </label>;
            })()}
          </>}
          confirmLabel={customersMoved || !(companies || []).some((company) => company.reseller_id === deleting.id) ? "Delete" : "Move customers"}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const target = deleting;
            const customerCount = (companies || []).filter((company) => company.reseller_id === target.id).length;
            if (!customersMoved && customerCount && !replacement) {
              toast.error("Select a replacement reseller for the existing customers first.");
              return;
            }
            if (!customersMoved && customerCount) {
              moveCustomers.mutate({ id: target.id, replacementResellerId: replacement }, {
                onSuccess: (result) => { setCustomersMoved(true); toast.success(`${result.moved_customers} customer${result.moved_customers === 1 ? "" : "s"}, ${result.moved_sites} site${result.moved_sites === 1 ? "" : "s"}, ${result.moved_systems} system${result.moved_systems === 1 ? "" : "s"}, and ${result.moved_users} user${result.moved_users === 1 ? "" : "s"} moved successfully. You can now delete the old reseller.`); },
                onError: (error) => toast.error(error?.response?.data?.detail || `Could not move customers from "${target.name}".`),
              });
              return;
            }
            deleteReseller.mutate(target.id, {
              onSuccess: () => { setDeleting(null); toast.success(`Reseller "${target.name}" deleted permanently.`); },
              onError: (error) => {
                const detail = error?.response?.data?.detail;
                toast.error(typeof detail === "string" ? detail : `Could not permanently delete "${target.name}". It may still contain customers, sites, systems, or users.`);
              },
            });
          }}
        />
      )}
      {restoring && <ConfirmDialog title="Unarchive reseller" message={`Restore "${restoring.name}" to Active Resellers?`} confirmLabel="Unarchive" danger={false} onCancel={() => setRestoring(null)} onConfirm={() => { const target = restoring; setRestoring(null); unarchiveReseller.mutate(target.id, { onSuccess: () => toast.success(`Reseller "${target.name}" unarchived successfully.`), onError: (error) => toast.error(error?.response?.data?.detail || `Could not unarchive "${target.name}".`) }); }} />}
    </div>
  );
}
