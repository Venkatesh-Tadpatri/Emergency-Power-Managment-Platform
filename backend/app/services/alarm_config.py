"""Alarm configuration: severity definitions and the point rules that raise alarms.

Answers "who sets which points alarm, their severity and delay, and where":

* **Platform defaults** (``platform_settings`` key ``alarm_config``) — edited by Super Admins on the
  Alarm Configuration page. Holds the severity definitions (what Critical / Warning / Info mean and
  how each is handled) and the rule list: which telemetry point alarms, on what condition, at what
  severity and after how long a delay.
* **Customer overrides** (``platform_settings`` key ``alarm_config:co:<customer id>``) — edited by Super
  Admins or the owning reseller's admins. A customer may switch a rule off/on, or change its severity,
  threshold and delay. Anything not overridden follows the platform default.

The alarm engine (``app.services.alarm_engine``) evaluates the *effective* rules for each customer.
"""

from __future__ import annotations

import copy
import re
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.platform_setting import PlatformSetting

PLATFORM_KEY = "alarm_config"
COMPANY_KEY_PREFIX = "alarm_config:co:"

SEVERITIES = ("critical", "warning", "info")
DEVICE_TYPES = ("generator", "ats", "fuel_tank", "any")
CONDITIONS = ("above", "below", "outside", "bit_set", "bit_clear", "bits_all_clear", "stale")
NUMERIC_CONDITIONS = ("above", "below", "outside")
WHEN_OPTIONS = ("always", "running")
MAX_DELAY_SECONDS = 86_400
MAX_RULES = 200
OVERRIDE_FIELDS = ("enabled", "severity", "threshold", "threshold_high", "delay_seconds")

DEVICE_TYPE_LABELS = {"generator": "Generator", "ats": "ATS", "fuel_tank": "Fuel tank", "any": "Any device / PLC"}
CONDITION_LABELS = {
    "above": "Above",
    "below": "Below",
    "outside": "Outside range",
    "bit_set": "Status bit ON",
    "bit_clear": "Status bit OFF",
    "bits_all_clear": "All status bits OFF",
    "stale": "No data for",
}

_ELECTRICAL = [
    ("voltage_l1_l2_v", "Voltage L1-L2", "V"),
    ("voltage_l2_l3_v", "Voltage L2-L3", "V"),
    ("voltage_l3_l1_v", "Voltage L3-L1", "V"),
    ("voltage_l1_n_v", "Voltage L1-N", "V"),
    ("voltage_l2_n_v", "Voltage L2-N", "V"),
    ("voltage_l3_n_v", "Voltage L3-N", "V"),
    ("current_l1_a", "Current L1", "A"),
    ("current_l2_a", "Current L2", "A"),
    ("current_l3_a", "Current L3", "A"),
    ("active_power_kw", "Active power", "kW"),
]

# The telemetry points each device reports (names match app.services.telemetry.METRIC_MAPPINGS).
POINT_CATALOG: dict[str, list[tuple[str, str, str]]] = {
    "generator": [
        ("status_word", "Controller status word", ""),
        *_ELECTRICAL,
        ("apparent_power_kva", "Apparent power", "kVA"),
        ("reactive_power_kvar", "Reactive power", "kvar"),
        ("frequency_hz", "Frequency", "Hz"),
        ("power_factor", "Power factor", ""),
        ("oil_pressure_psi", "Oil pressure", "psi"),
        ("coolant_temperature_c", "Coolant temperature", "°C"),
        ("battery_voltage", "Battery voltage", "V"),
        ("fuel_level_percent", "Fuel level", "%"),
        ("engine_hours", "Engine hours", "h"),
    ],
    "ats": [
        ("status_word", "ATS status word", ""),
        *_ELECTRICAL,
        ("time_to_bus_seconds", "Time on emergency", "s"),
        ("time_to_transfer_seconds", "Transfer time", "s"),
    ],
    "fuel_tank": [
        ("fuel_level_percent", "Tank level", "%"),
        ("fuel_volume_gallons", "Tank volume", "gal"),
    ],
    "any": [
        ("plc_error", "PLC error flag", ""),
        ("plc_warning", "PLC warning flag", ""),
        ("battery_low", "PLC battery low flag", ""),
        ("_stale", "Communication (time since last data)", "s"),
    ],
}

# Status-word bit meanings, as decoded by app.services.telemetry.latest_system_snapshot().
STATUS_BITS: dict[str, dict[int, str]] = {
    "generator": {0: "Running", 1: "Common fault", 2: "Not in AUTO"},
    "ats": {0: "Utility available", 1: "Connected to utility", 2: "Generator available", 3: "Connected to generator"},
}

DEFAULT_SEVERITIES: dict[str, dict[str, Any]] = {
    "critical": {
        "label": "Critical",
        "definition": "Loss of emergency power, or a condition that will prevent the emergency power system from carrying the load. Immediate response required.",
        "response_target": "Immediate (within 15 minutes)",
        "notify_email": True,
        "auto_clear": False,
    },
    "warning": {
        "label": "Warning",
        "definition": "An abnormal condition that reduces readiness or redundancy but the load is still protected. Respond within the shift.",
        "response_target": "Same shift (within 4 hours)",
        "notify_email": True,
        "auto_clear": True,
    },
    "info": {
        "label": "Info",
        "definition": "Informational notification recorded for history and reporting. No response required.",
        "response_target": "No response required",
        "notify_email": False,
        "auto_clear": True,
    },
}


def _rule(key, device_type, point, label, message, condition, severity, delay, *, threshold=None,
          threshold_high=None, bit=None, bits=None, when="always", enabled=True) -> dict[str, Any]:
    return {
        "key": key, "device_type": device_type, "point": point, "label": label, "message": message,
        "condition": condition, "threshold": threshold, "threshold_high": threshold_high, "bit": bit,
        "bits": bits, "severity": severity, "delay_seconds": delay, "enabled": enabled, "when": when,
        "builtin": True,
    }


DEFAULT_RULES: list[dict[str, Any]] = [
    # Generator
    _rule("gen_common_fault", "generator", "status_word", "Generator common fault", "Generator common fault / shutdown", "bit_set", "critical", 0, bit=1),
    _rule("gen_not_in_auto", "generator", "status_word", "Generator not in AUTO", "Generator control switch is not in AUTO — it will not start on a utility failure", "bit_set", "critical", 60, bit=2),
    _rule("gen_low_oil_pressure", "generator", "oil_pressure_psi", "Low oil pressure", "Low engine oil pressure", "below", "critical", 10, threshold=20, when="running"),
    _rule("gen_high_coolant_temp", "generator", "coolant_temperature_c", "High coolant temperature", "High engine coolant temperature", "above", "critical", 30, threshold=105),
    _rule("gen_low_battery", "generator", "battery_voltage", "Low starting battery", "Generator starting battery voltage low", "below", "warning", 120, threshold=23.5),
    _rule("gen_low_fuel", "generator", "fuel_level_percent", "Low fuel", "Generator fuel level low", "below", "warning", 300, threshold=50),
    _rule("gen_critical_fuel", "generator", "fuel_level_percent", "Critical low fuel", "Generator fuel level critically low", "below", "critical", 60, threshold=25),
    _rule("gen_frequency", "generator", "frequency_hz", "Frequency out of range", "Generator output frequency out of range", "outside", "warning", 15, threshold=58, threshold_high=62, when="running"),
    _rule("gen_running", "generator", "status_word", "Generator running", "Generator is running", "bit_set", "info", 0, bit=0, enabled=False),
    # ATS
    _rule("ats_utility_unavailable", "ats", "status_word", "Utility power unavailable", "Normal (utility) source unavailable at the ATS", "bit_clear", "critical", 10, bit=0),
    _rule("ats_on_emergency", "ats", "status_word", "ATS on emergency", "ATS transferred to the emergency source", "bit_set", "warning", 0, bit=3),
    _rule("ats_no_source", "ats", "status_word", "ATS load not connected", "ATS is not connected to either source — load is de-energized", "bits_all_clear", "critical", 5, bits=[1, 3]),
    _rule("ats_slow_transfer", "ats", "time_to_transfer_seconds", "Slow transfer", "ATS transfer time exceeded the 10-second limit", "above", "warning", 0, threshold=10),
    _rule("ats_generator_unavailable", "ats", "status_word", "Emergency source unavailable", "Emergency (generator) source unavailable at the ATS", "bit_clear", "warning", 30, bit=2, enabled=False),
    # Fuel tank
    _rule("tank_low_level", "fuel_tank", "fuel_level_percent", "Tank low level", "Fuel tank level low", "below", "warning", 300, threshold=50),
    _rule("tank_critical_level", "fuel_tank", "fuel_level_percent", "Tank critical level", "Fuel tank level critically low", "below", "critical", 60, threshold=25),
    # Any device / PLC
    _rule("plc_error", "any", "plc_error", "PLC error", "PLC reported an error", "above", "critical", 0, threshold=0),
    _rule("plc_warning", "any", "plc_warning", "PLC warning", "PLC reported a warning", "above", "warning", 0, threshold=0),
    _rule("plc_battery_low", "any", "battery_low", "PLC battery low", "PLC backup battery low", "above", "warning", 0, threshold=0),
    _rule("comm_loss", "any", "_stale", "Communication lost", "No telemetry received from the device", "stale", "critical", 0, threshold=300),
]


def default_config() -> dict[str, Any]:
    return {"severities": copy.deepcopy(DEFAULT_SEVERITIES), "rules": copy.deepcopy(DEFAULT_RULES)}


def catalog() -> dict[str, Any]:
    """Static metadata the configuration page needs to build its editors."""
    return {
        "severities": list(SEVERITIES),
        "device_types": [{"value": value, "label": DEVICE_TYPE_LABELS[value]} for value in DEVICE_TYPES],
        "conditions": [{"value": value, "label": CONDITION_LABELS[value]} for value in CONDITIONS],
        "points": {
            device_type: [{"point": point, "label": label, "unit": unit} for point, label, unit in points]
            for device_type, points in POINT_CATALOG.items()
        },
        "status_bits": {device_type: {str(bit): label for bit, label in bits.items()} for device_type, bits in STATUS_BITS.items()},
        "max_delay_seconds": MAX_DELAY_SECONDS,
    }


def point_unit(device_type: str, point: str) -> str:
    for name, _label, unit in POINT_CATALOG.get(device_type, []) + POINT_CATALOG["any"]:
        if name == point:
            return unit
    return ""


# ---------------------------------------------------------------- validation

def _bad(message: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, message)


def _number(value: Any, label: str) -> float | None:
    if value is None or value == "":
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _bad(f"{label} must be a number.")
    return float(value)


def _delay(value: Any, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value:
        raise _bad(f"{label}: delay must be a whole number of seconds.")
    if not 0 <= int(value) <= MAX_DELAY_SECONDS:
        raise _bad(f"{label}: delay must be between 0 and {MAX_DELAY_SECONDS} seconds (24 hours).")
    return int(value)


def _check_thresholds(rule: dict[str, Any], label: str) -> None:
    condition = rule["condition"]
    if condition in ("above", "below", "stale") and rule.get("threshold") is None:
        raise _bad(f"{label}: a threshold is required.")
    if condition == "stale" and rule["threshold"] < 10:
        raise _bad(f"{label}: the communication timeout must be at least 10 seconds.")
    if condition == "outside":
        low, high = rule.get("threshold"), rule.get("threshold_high")
        if low is None or high is None:
            raise _bad(f"{label}: both the low and the high limit are required.")
        if low >= high:
            raise _bad(f"{label}: the low limit must be below the high limit.")


def validate_severities(raw: Any) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        raise _bad("Severity definitions are required.")
    result: dict[str, dict[str, Any]] = {}
    for severity in SEVERITIES:
        item = raw.get(severity)
        if not isinstance(item, dict):
            raise _bad(f"The {severity} severity definition is missing.")
        label = str(item.get("label") or "").strip()
        definition = str(item.get("definition") or "").strip()
        if not label or len(label) > 30:
            raise _bad(f"The {severity} severity needs a name of 1–30 characters.")
        if not definition or len(definition) > 500:
            raise _bad(f"The {label} definition must be 1–500 characters.")
        result[severity] = {
            "label": label,
            "definition": definition,
            "response_target": str(item.get("response_target") or "").strip()[:100],
            "notify_email": bool(item.get("notify_email")),
            "auto_clear": bool(item.get("auto_clear")),
        }
    return result


_KEY_PATTERN = re.compile(r"^[a-z0-9_]{2,48}$")


def validate_rule(raw: Any, builtin_keys: set[str]) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise _bad("Each rule must be an object.")
    label = str(raw.get("label") or "").strip()
    if not label or len(label) > 80:
        raise _bad("Each rule needs a name of 1–80 characters.")
    key = str(raw.get("key") or "").strip()
    if not _KEY_PATTERN.match(key):
        raise _bad(f"{label}: invalid rule key.")
    device_type = raw.get("device_type")
    if device_type not in DEVICE_TYPES:
        raise _bad(f"{label}: unknown device type.")
    point = raw.get("point")
    if point not in {name for name, _l, _u in POINT_CATALOG[device_type]}:
        raise _bad(f"{label}: '{point}' is not a point reported by a {DEVICE_TYPE_LABELS[device_type]}.")
    condition = raw.get("condition")
    if condition not in CONDITIONS:
        raise _bad(f"{label}: unknown condition.")
    if (condition == "stale") != (point == "_stale"):
        raise _bad(f"{label}: the 'No data for' condition is only for the communication point.")
    if condition.startswith("bit") and point != "status_word":
        raise _bad(f"{label}: status bit conditions apply to the status word only.")
    if point == "status_word" and not condition.startswith("bit"):
        raise _bad(f"{label}: the status word must use a status bit condition.")
    severity = raw.get("severity")
    if severity not in SEVERITIES:
        raise _bad(f"{label}: unknown severity.")
    when = raw.get("when") or "always"
    if when not in WHEN_OPTIONS or (when == "running" and device_type != "generator"):
        raise _bad(f"{label}: 'only while running' applies to generator rules only.")
    message = str(raw.get("message") or "").strip() or label
    if len(message) > 200:
        raise _bad(f"{label}: the alarm message must be at most 200 characters.")
    bit = raw.get("bit")
    bits = raw.get("bits")
    valid_bits = set(STATUS_BITS.get(device_type, {}))
    if condition in ("bit_set", "bit_clear"):
        if not isinstance(bit, int) or isinstance(bit, bool) or bit not in valid_bits:
            raise _bad(f"{label}: choose a status bit.")
        bits = None
    elif condition == "bits_all_clear":
        if not isinstance(bits, list) or not bits or any(not isinstance(b, int) or isinstance(b, bool) or b not in valid_bits for b in bits):
            raise _bad(f"{label}: choose at least one status bit.")
        bits = sorted(set(bits))
        bit = None
    else:
        bit = bits = None
    rule = {
        "key": key, "device_type": device_type, "point": point, "label": label, "message": message,
        "condition": condition,
        "threshold": _number(raw.get("threshold"), f"{label} threshold") if condition in (*NUMERIC_CONDITIONS, "stale") else None,
        "threshold_high": _number(raw.get("threshold_high"), f"{label} high limit") if condition == "outside" else None,
        "bit": bit, "bits": bits, "severity": severity,
        "delay_seconds": _delay(raw.get("delay_seconds", 0), label),
        "enabled": bool(raw.get("enabled", True)), "when": when,
        "builtin": key in builtin_keys,
    }
    _check_thresholds(rule, label)
    return rule


def validate_config(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise _bad("Invalid alarm configuration.")
    severities = validate_severities(raw.get("severities"))
    rules_raw = raw.get("rules")
    if not isinstance(rules_raw, list):
        raise _bad("The rule list is required.")
    if len(rules_raw) > MAX_RULES:
        raise _bad(f"At most {MAX_RULES} alarm rules are allowed.")
    builtin_keys = {rule["key"] for rule in DEFAULT_RULES}
    rules = [validate_rule(item, builtin_keys) for item in rules_raw]
    keys = [rule["key"] for rule in rules]
    if len(keys) != len(set(keys)):
        raise _bad("Two rules share the same key.")
    missing = builtin_keys - set(keys)
    if missing:
        raise _bad("Built-in rules cannot be deleted — switch them off instead.")
    return {"severities": severities, "rules": rules}


def validate_overrides(raw: Any, platform_rules: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        raise _bad("Invalid customer overrides.")
    by_key = {rule["key"]: rule for rule in platform_rules}
    result: dict[str, dict[str, Any]] = {}
    for key, override in raw.items():
        base = by_key.get(key)
        if base is None:
            raise _bad(f"Unknown alarm rule '{key}'.")
        if not isinstance(override, dict):
            raise _bad(f"{base['label']}: invalid override.")
        clean: dict[str, Any] = {}
        if "enabled" in override and override["enabled"] is not None:
            clean["enabled"] = bool(override["enabled"])
        if override.get("severity") is not None:
            if override["severity"] not in SEVERITIES:
                raise _bad(f"{base['label']}: unknown severity.")
            clean["severity"] = override["severity"]
        if override.get("delay_seconds") is not None:
            clean["delay_seconds"] = _delay(override["delay_seconds"], base["label"])
        if base["condition"] in (*NUMERIC_CONDITIONS, "stale"):
            for field in ("threshold", "threshold_high"):
                if override.get(field) is not None:
                    if field == "threshold_high" and base["condition"] != "outside":
                        continue
                    clean[field] = _number(override[field], f"{base['label']} {field.replace('_', ' ')}")
        if clean:
            _check_thresholds({**base, **clean}, base["label"])
            # Drop values equal to the platform default so the override stays a true difference.
            clean = {field: value for field, value in clean.items() if base.get(field) != value}
        if clean:
            result[key] = clean
    return result


# ---------------------------------------------------------------- storage

def _row(db: Session, key: str) -> PlatformSetting | None:
    return db.get(PlatformSetting, key)


def _merge_defaults(stored: dict[str, Any]) -> dict[str, Any]:
    """Stored config plus any built-in rule added in a later release."""
    config = default_config()
    if isinstance(stored.get("severities"), dict):
        for severity in SEVERITIES:
            if isinstance(stored["severities"].get(severity), dict):
                config["severities"][severity] = {**config["severities"][severity], **stored["severities"][severity]}
    if isinstance(stored.get("rules"), list):
        stored_rules = [rule for rule in stored["rules"] if isinstance(rule, dict) and rule.get("key")]
        stored_keys = {rule["key"] for rule in stored_rules}
        config["rules"] = stored_rules + [rule for rule in config["rules"] if rule["key"] not in stored_keys]
    return config


def get_platform_config(db: Session) -> dict[str, Any]:
    row = _row(db, PLATFORM_KEY)
    return _merge_defaults(row.value if row and isinstance(row.value, dict) else {})


def _meta(row: PlatformSetting | None) -> dict[str, Any]:
    return {"updated_by": row.updated_by if row else None, "updated_at": row.updated_at.isoformat() if row and row.updated_at else None}


def platform_meta(db: Session) -> dict[str, Any]:
    return _meta(_row(db, PLATFORM_KEY))


def _save(db: Session, key: str, value: dict[str, Any] | None, updated_by: str | None) -> None:
    row = _row(db, key)
    if value is None:
        if row is not None:
            db.delete(row)
    elif row is None:
        db.add(PlatformSetting(key=key, value=value, updated_by=updated_by))
    else:
        row.value = copy.deepcopy(value)  # new object so SQLAlchemy detects the JSON change
        row.updated_by = updated_by
    db.commit()


def save_platform_config(db: Session, config: dict[str, Any], updated_by: str | None) -> None:
    _save(db, PLATFORM_KEY, config, updated_by)


def reset_platform_config(db: Session) -> None:
    _save(db, PLATFORM_KEY, None, None)


# ---------------------------------------------------------------- hierarchy overrides
# Overrides can be set at each level of the hierarchy. Every level inherits the effective rules of
# the level above it: platform -> reseller -> customer -> site -> system.

SCOPES = ("reseller", "company", "site", "system")
SCOPE_LABELS = {"platform": "Platform", "reseller": "Reseller", "company": "Customer", "site": "Site", "system": "System"}
_SCOPE_PREFIX = {"reseller": "re", "company": "co", "site": "si", "system": "sy"}


def scope_key(scope: str, scope_id: str) -> str:
    return f"alarm_config:{_SCOPE_PREFIX[scope]}:{scope_id}"


def company_key(company_id: str) -> str:
    return scope_key("company", company_id)


def get_overrides(db: Session, scope: str, scope_id: str) -> dict[str, dict[str, Any]]:
    row = _row(db, scope_key(scope, scope_id))
    stored = row.value.get("overrides") if row and isinstance(row.value, dict) else None
    return stored if isinstance(stored, dict) else {}


def scope_meta(db: Session, scope: str, scope_id: str) -> dict[str, Any]:
    return _meta(_row(db, scope_key(scope, scope_id)))


def save_overrides(db: Session, scope: str, scope_id: str, overrides: dict[str, dict[str, Any]], updated_by: str | None) -> None:
    _save(db, scope_key(scope, scope_id), {"overrides": overrides} if overrides else None, updated_by)


def get_company_overrides(db: Session, company_id: str) -> dict[str, dict[str, Any]]:
    return get_overrides(db, "company", company_id)


def save_company_overrides(db: Session, company_id: str, overrides: dict[str, dict[str, Any]], updated_by: str | None) -> None:
    save_overrides(db, "company", company_id, overrides, updated_by)


def scope_chain(db: Session, scope: str, scope_id: str) -> list[tuple[str, Any]]:
    """The hierarchy from the reseller down to (and including) the target, as (scope, row) pairs.

    Returns an empty list when the target does not exist.
    """
    from app.models.company import Customer
    from app.models.reseller import Reseller
    from app.models.site import Site
    from app.models.system import System

    model = {"reseller": Reseller, "company": Customer, "site": Site, "system": System}.get(scope)
    target = db.get(model, scope_id) if model else None
    if target is None:
        return []
    chain: list[tuple[str, Any]] = [(scope, target)]
    if scope == "system":
        chain.insert(0, ("site", db.get(Site, target.site_id)))
        chain.insert(0, ("company", db.get(Customer, target.company_id)))
    elif scope == "site":
        chain.insert(0, ("company", db.get(Customer, target.customer_id)))
    if scope != "reseller":
        company = chain[0][1]
        chain.insert(0, ("reseller", db.get(Reseller, company.reseller_id) if company else None))
    return [(level, row) for level, row in chain if row is not None]


def is_archived(scope: str, row: Any) -> bool:
    return bool(row.archived) if scope == "system" else getattr(row, "status", None) == "archived"


def _apply(rules: list[dict[str, Any]], overrides: dict[str, dict[str, Any]], level: str, inherited: dict[str, dict[str, str]]) -> list[dict[str, Any]]:
    result = []
    for rule in rules:
        override = {field: value for field, value in overrides.get(rule["key"], {}).items() if field in OVERRIDE_FIELDS}
        for field in override:
            inherited.setdefault(rule["key"], {})[field] = level
        result.append({**rule, **override})
    return result


def layered_rules(db: Session, scope: str | None, scope_id: str | None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(rules inherited from the levels above, effective rules at this level).

    Each effective rule carries ``overridden`` (fields set at this level) and ``inherited_from``
    (field -> level label, for fields set by a level above it).
    """
    platform_rules = get_platform_config(db)["rules"]
    if not scope or not scope_id:
        return platform_rules, [{**rule, "overridden": [], "inherited_from": {}} for rule in platform_rules]
    chain = scope_chain(db, scope, scope_id)
    origins: dict[str, dict[str, str]] = {}
    rules = platform_rules
    for level, row in chain[:-1]:
        rules = _apply(rules, get_overrides(db, level, row.id), SCOPE_LABELS[level], origins)
    inherited = rules
    own = get_overrides(db, scope, scope_id)
    effective = []
    for rule in inherited:
        override = {field: value for field, value in own.get(rule["key"], {}).items() if field in OVERRIDE_FIELDS}
        effective.append({
            **rule, **override,
            "overridden": sorted(override),
            "inherited_from": {field: label for field, label in origins.get(rule["key"], {}).items() if field not in override},
        })
    return inherited, effective


def effective_rules(platform_rules: list[dict[str, Any]], overrides: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Single-layer helper: platform rules with one set of overrides applied."""
    result = []
    for rule in platform_rules:
        override = {field: value for field, value in overrides.get(rule["key"], {}).items() if field in OVERRIDE_FIELDS}
        result.append({**rule, **override, "overridden": sorted(override)})
    return result


def get_effective_config(db: Session, scope: str | None = None, scope_id: str | None = None) -> dict[str, Any]:
    """Severities plus the effective rules at a hierarchy level (platform defaults when no scope)."""
    if scope and scope not in SCOPES:  # backwards compatibility: get_effective_config(db, company_id)
        scope, scope_id = "company", scope
    return {"severities": get_platform_config(db)["severities"], "rules": layered_rules(db, scope, scope_id)[1]}
