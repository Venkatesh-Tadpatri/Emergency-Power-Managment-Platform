"""Alarm engine: turns live telemetry into alarms using the configured alarm rules.

For every device packet (and every 5 seconds from the latest cached values) each enabled rule for the
device's customer is evaluated:

* condition true  -> start (or continue) its delay timer; once the condition has held for the rule's
  delay, an ``Alarm`` (source="rule") is raised and, if the severity says so, emailed.
* condition false -> the delay timer is dropped; an active alarm from that rule is cleared when the
  severity auto-clears, or once it has been acknowledged (latching severities stay active until then).
* point missing   -> nothing changes (no data is not "normal").

System-wide and per-asset alarm suppressions are honoured: a suppressed condition keeps its timer and
raises once the suppression ends, if it is still present.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Iterable

from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.alarm import Alarm
from app.models.asset_alarm_disable import AssetAlarmDisable
from app.models.base import utcnow
from app.models.system import System
from app.services import alarm_config

logger = logging.getLogger(__name__)

CONFIG_TTL_SECONDS = 30
TICK_SECONDS = 5


@dataclass(frozen=True)
class DeviceRef:
    device_type: str
    device_id: str
    device_name: str
    system_id: str
    company_id: str


def generator_running(fields: dict[str, Any]) -> bool:
    """Same rule as the live overview: the running bit, or evidence of load."""
    status_word = int(fields.get("status_word") or 0)
    active_kw = fields.get("active_power_kw")
    currents = (fields.get("current_l1_a"), fields.get("current_l2_a"), fields.get("current_l3_a"))
    return bool(status_word & 1) or (isinstance(active_kw, (int, float)) and active_kw > 1) or any(
        isinstance(current, (int, float)) and current > 5 for current in currents
    )


def rule_applies(rule: dict[str, Any], device_type: str) -> bool:
    return rule.get("enabled") and rule["device_type"] in (device_type, "any")


def evaluate_condition(rule: dict[str, Any], fields: dict[str, Any], age_seconds: float | None) -> bool | None:
    """True/False, or None when the rule cannot be evaluated from this data."""
    condition = rule["condition"]
    if condition == "stale":
        return None if age_seconds is None else age_seconds >= float(rule["threshold"])
    value = fields.get(rule["point"])
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if rule.get("when") == "running" and not generator_running(fields):
        return False
    if condition == "above":
        return value > rule["threshold"]
    if condition == "below":
        return value < rule["threshold"]
    if condition == "outside":
        return value < rule["threshold"] or value > rule["threshold_high"]
    word = int(value)
    if condition == "bit_set":
        return bool(word & (1 << rule["bit"]))
    if condition == "bit_clear":
        return not word & (1 << rule["bit"])
    if condition == "bits_all_clear":
        return all(not word & (1 << bit) for bit in rule["bits"])
    return None


def _fmt(value: Any) -> str:
    if isinstance(value, float):
        return f"{value:.1f}".rstrip("0").rstrip(".")
    return str(value)


def alarm_message(rule: dict[str, Any], fields: dict[str, Any], age_seconds: float | None) -> str:
    unit = alarm_config.point_unit(rule["device_type"], rule["point"])
    suffix = f" {unit}" if unit else ""
    condition = rule["condition"]
    if condition == "stale":
        minutes = int((age_seconds or 0) // 60)
        return f"{rule['message']} (no data for {minutes} min)" if minutes else rule["message"]
    value = fields.get(rule["point"])
    if condition in ("above", "below") and rule["point"] not in ("plc_error", "plc_warning", "battery_low"):
        return f"{rule['message']} — {_fmt(value)}{suffix} (limit {_fmt(rule['threshold'])}{suffix})"
    if condition == "outside":
        return f"{rule['message']} — {_fmt(value)}{suffix} (range {_fmt(rule['threshold'])}–{_fmt(rule['threshold_high'])}{suffix})"
    return rule["message"]


class AlarmEngine:
    def __init__(self, session_factory: Callable[[], Session] = SessionLocal) -> None:
        self.session_factory = session_factory
        self._lock = threading.RLock()
        self._pending: dict[tuple[str, str], float] = {}
        self._active: dict[tuple[str, str], str] = {}  # (device_id, rule_key) -> alarm id
        self._config: dict[str, tuple[float, dict[str, Any]]] = {}
        self._loaded = False
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._snapshot_provider: Callable[[], tuple[bool, Iterable[tuple[DeviceRef, dict[str, Any], datetime]]]] | None = None

    # ------------------------------------------------------------ lifecycle
    def start(self, snapshot_provider) -> None:
        self._snapshot_provider = snapshot_provider
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="alarm-engine", daemon=True)
        self._thread.start()
        logger.info("Alarm engine started")

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)

    def _run(self) -> None:
        while not self._stop.wait(TICK_SECONDS):
            try:
                self.tick()
            except Exception:
                logger.exception("Alarm engine tick failed")

    def tick(self, now: float | None = None) -> None:
        if not self._snapshot_provider:
            return
        connected, snapshots = self._snapshot_provider()
        for device, fields, received_at in snapshots:
            self.evaluate(device, fields, received_at, now=now, include_stale=connected)

    # ------------------------------------------------------------ config
    def invalidate(self) -> None:
        """Drop every cached rule set — a change at any level can affect the systems below it."""
        with self._lock:
            self._config.clear()

    def _rules_for(self, db: Session, system_id: str) -> dict[str, Any]:
        """Effective rules for one system: platform -> reseller -> customer -> site -> system."""
        with self._lock:
            cached = self._config.get(system_id)
            if cached and time.monotonic() - cached[0] < CONFIG_TTL_SECONDS:
                return cached[1]
        config = alarm_config.get_effective_config(db, "system", system_id)
        with self._lock:
            self._config[system_id] = (time.monotonic(), config)
        return config

    def _ensure_loaded(self, db: Session) -> None:
        if self._loaded:
            return
        rows = db.query(Alarm).filter(Alarm.source == "rule", Alarm.status == "active").all()
        with self._lock:
            for row in rows:
                if row.device_id and row.rule_key:
                    self._active[(row.device_id, row.rule_key)] = row.id
            self._loaded = True

    # ------------------------------------------------------------ evaluation
    def evaluate(self, device: DeviceRef, fields: dict[str, Any], received_at: datetime | None = None,
                 now: float | None = None, include_stale: bool = False) -> None:
        now = time.time() if now is None else now
        age = None
        if include_stale and received_at is not None:
            stamp = received_at if received_at.tzinfo else received_at.replace(tzinfo=timezone.utc)
            age = max(0.0, now - stamp.timestamp())
        db = self.session_factory()
        try:
            self._ensure_loaded(db)
            config = self._rules_for(db, device.system_id)
            for rule in config["rules"]:
                key = (device.device_id, rule["key"])
                if not rule_applies(rule, device.device_type):
                    # A rule switched off clears its timer; an alarm it raised clears like a recovery.
                    with self._lock:
                        self._pending.pop(key, None)
                        active_id = self._active.get(key)
                    if active_id:
                        self._recover(db, key, active_id, force=True)
                    continue
                if rule["condition"] == "stale" and not include_stale:
                    continue
                result = evaluate_condition(rule, fields, age)
                if result is None:
                    continue
                if result:
                    with self._lock:
                        started = self._pending.setdefault(key, now)
                        already = key in self._active
                    if not already and now - started >= rule["delay_seconds"]:
                        self._raise(db, device, rule, config["severities"], fields, age)
                else:
                    with self._lock:
                        self._pending.pop(key, None)
                        active_id = self._active.get(key)
                    if active_id:
                        severity = config["severities"].get(rule["severity"], {})
                        self._recover(db, key, active_id, force=bool(severity.get("auto_clear")))
        finally:
            db.close()

    def _suppressed(self, db: Session, device: DeviceRef) -> bool:
        system = db.get(System, device.system_id)
        if system is None or system.alarms_disabled:
            return True
        name = (device.device_name or "").strip().lower()
        for row in db.query(AssetAlarmDisable).filter(AssetAlarmDisable.system_id == device.system_id).all():
            if (row.asset_name or "").strip().lower() == name:
                return True
        return False

    def _raise(self, db: Session, device: DeviceRef, rule: dict[str, Any], severities: dict[str, Any],
               fields: dict[str, Any], age: float | None) -> None:
        if self._suppressed(db, device):
            return
        alarm = Alarm(
            system_id=device.system_id,
            device_label=device.device_name,
            severity=rule["severity"],
            message=alarm_message(rule, fields, age)[:500],
            status="active",
            occurred_at=utcnow(),
            source="rule",
            rule_key=rule["key"],
            device_id=device.device_id,
        )
        db.add(alarm)
        db.commit()
        with self._lock:
            self._active[(device.device_id, rule["key"])] = alarm.id
        logger.warning("Alarm raised id=%s system=%s device=%s rule=%s severity=%s", alarm.id, device.system_id, device.device_name, rule["key"], rule["severity"])
        if severities.get(rule["severity"], {}).get("notify_email"):
            self._notify(alarm.id)

    def _recover(self, db: Session, key: tuple[str, str], alarm_id: str, force: bool) -> None:
        alarm = db.get(Alarm, alarm_id)
        if alarm is None or alarm.status != "active":
            with self._lock:
                self._active.pop(key, None)
            return
        if not force and not alarm.ack_at:
            return  # latching severity: stays active until acknowledged
        alarm.status = "cleared"
        alarm.cleared_at = utcnow()
        db.commit()
        with self._lock:
            self._active.pop(key, None)
        logger.info("Alarm cleared id=%s rule=%s", alarm_id, key[1])

    def condition_cleared(self, alarm: Alarm) -> bool:
        """For acknowledgement: has this rule alarm's condition already returned to normal?"""
        if alarm.source != "rule" or not alarm.device_id or not alarm.rule_key:
            return False
        key = (alarm.device_id, alarm.rule_key)
        with self._lock:
            return key not in self._pending

    def forget(self, alarm: Alarm) -> None:
        if alarm.device_id and alarm.rule_key:
            with self._lock:
                self._active.pop((alarm.device_id, alarm.rule_key), None)

    def _notify(self, alarm_id: str) -> None:
        def send() -> None:
            from app.services.alarm_disable import control_recipients
            from app.services.email import alarm_raised_email, send_email

            db = self.session_factory()
            try:
                alarm = db.get(Alarm, alarm_id)
                if alarm is None:
                    return
                system = alarm.system
                recipients = control_recipients(db, system)
                if not recipients:
                    return
                severity_label = alarm_config.get_platform_config(db)["severities"].get(alarm.severity, {}).get("label", alarm.severity)
                send_email(recipients, alarm_raised_email(
                    system_name=system.name,
                    site_name=system.site.name if system.site else "",
                    device=alarm.device_label or "",
                    severity=severity_label,
                    message=alarm.message,
                    occurred_at=alarm.occurred_at.strftime("%d %b %Y, %H:%M UTC"),
                ))
            except Exception:
                logger.exception("Alarm email failed alarm_id=%s", alarm_id)
            finally:
                db.close()

        threading.Thread(target=send, name="alarm-email", daemon=True).start()


alarm_engine = AlarmEngine()
