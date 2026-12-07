import { useState, type ReactNode } from "react";

import { useAcknowledgeAlarm } from "../../queries/alarms";
import { useMe } from "../../queries/me";
import type { Alarm } from "../../types/entities";
import { StatusPill } from "./StatusPill";

/** Status priority, worst first: Emergency > Alarm > Offline > Test > Normal. */
export type BannerTone = "emergency" | "alarm" | "offline" | "test" | "normal";
export const STATUS_PRIORITY: Record<BannerTone, number> = { normal: 0, test: 1, offline: 2, alarm: 3, emergency: 4 };

export function worstTone(tones: BannerTone[]): BannerTone {
  return tones.reduce<BannerTone>((worst, tone) => (STATUS_PRIORITY[tone] > STATUS_PRIORITY[worst] ? tone : worst), "normal");
}

const ACK_ROLES = new Set(["superadmin", "reseller_admin", "company_admin", "system_operator"]);

/**
 * The page's headline status: colored by the worst status (red emergency, amber alarm, gray offline,
 * purple test, green normal) and clickable to expand into the active alarm list.
 */
export function StatusBanner({ tone, title, summary, alarms, systemNames, onViewAll }: {
  tone: BannerTone;
  title: string;
  summary: ReactNode;
  alarms: Alarm[];
  /** When given, the alarm list shows a System column (site-level banner). */
  systemNames?: Map<string, string>;
  onViewAll?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { data: me } = useMe(true);
  const acknowledge = useAcknowledgeAlarm();
  const canAck = ACK_ROLES.has(me?.role || "");
  const sorted = [...alarms].sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
  const unacked = sorted.filter((alarm) => !alarm.ack_at && !alarm.ack_by).length;

  return (
    <div className={`site-status-banner tone-${tone}${open ? " open" : ""}`}>
      <button type="button" className="status-banner-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <div>
          <h2>{title}</h2>
          <p>{summary}</p>
        </div>
        <span className="status-banner-toggle">
          {alarms.length ? `${alarms.length} active alarm${alarms.length === 1 ? "" : "s"}${unacked ? ` · ${unacked} unacknowledged` : ""}` : "No active alarms"}
          <i aria-hidden="true">{open ? "▲" : "▼"}</i>
        </span>
      </button>
      {open && (
        <div className="status-banner-body">
          {sorted.length ? (
            <table className="status-banner-alarms">
              <thead>
                <tr><th>Time</th>{systemNames && <th>System</th>}<th>Device</th><th>Alarm</th><th>Severity</th><th>Acknowledged</th></tr>
              </thead>
              <tbody>
                {sorted.map((alarm) => (
                  <tr key={alarm.id}>
                    <td className="mono">{new Date(alarm.occurred_at).toLocaleString()}</td>
                    {systemNames && <td>{systemNames.get(alarm.system_id) || alarm.system_id}</td>}
                    <td>{alarm.device_label || "—"}</td>
                    <td>{alarm.message}</td>
                    <td><StatusPill status={alarm.severity} /></td>
                    <td>
                      {alarm.ack_by
                        ? <span className="status-banner-acked" title={alarm.ack_comment || undefined}>{alarm.ack_by}{alarm.ack_at ? ` · ${new Date(alarm.ack_at).toLocaleString()}` : ""}</span>
                        : canAck
                          ? <button type="button" className="header-btn" disabled={acknowledge.isPending} onClick={() => acknowledge.mutate({ id: alarm.id })}>Acknowledge</button>
                          : <span className="status-banner-pending">Pending</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="status-banner-empty">No active alarms.</div>}
          {onViewAll && <button type="button" className="status-banner-all" onClick={onViewAll}>Open alarm history →</button>}
        </div>
      )}
    </div>
  );
}
