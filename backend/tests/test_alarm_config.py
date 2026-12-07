import copy
from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

from app.models.alarm import Alarm
from app.models.asset_alarm_disable import AssetAlarmDisable
from app.services import alarm_config
from app.services.alarm_engine import AlarmEngine, DeviceRef, evaluate_condition
from tests.test_operational_device_sync import make_db


def engine_for(db):
    engine = AlarmEngine(session_factory=lambda: db)
    db.close = lambda: None  # the engine closes its session; keep the shared test session open
    return engine


def gen(system):
    return DeviceRef("generator", "GEN-1", "GEN-1", system.id, system.company_id)


def active(db):
    return db.query(Alarm).filter(Alarm.status == "active").all()


def test_defaults_are_valid_and_round_trip():
    db, _system, _panel = make_db()
    config = alarm_config.get_platform_config(db)
    assert alarm_config.validate_config(copy.deepcopy(config))["rules"] == config["rules"]
    assert set(config["severities"]) == {"critical", "warning", "info"}


def test_builtin_rules_cannot_be_deleted_and_bad_thresholds_rejected():
    config = alarm_config.default_config()
    with pytest.raises(HTTPException):
        alarm_config.validate_config({**config, "rules": config["rules"][1:]})
    broken = copy.deepcopy(config)
    frequency = next(rule for rule in broken["rules"] if rule["key"] == "gen_frequency")
    frequency["threshold"], frequency["threshold_high"] = 62, 58
    with pytest.raises(HTTPException):
        alarm_config.validate_config(broken)


def test_custom_rule_is_accepted_and_point_must_match_device():
    config = alarm_config.default_config()
    custom = {"key": "gen_high_kw", "device_type": "generator", "point": "active_power_kw", "label": "High load",
              "condition": "above", "threshold": 450, "severity": "warning", "delay_seconds": 60, "enabled": True}
    saved = alarm_config.validate_config({**config, "rules": config["rules"] + [custom]})
    assert saved["rules"][-1]["builtin"] is False
    with pytest.raises(HTTPException):
        alarm_config.validate_config({**config, "rules": config["rules"] + [{**custom, "device_type": "fuel_tank"}]})


def test_customer_overrides_apply_and_drop_unchanged_values():
    db, system, _panel = make_db()
    rules = alarm_config.get_platform_config(db)["rules"]
    overrides = alarm_config.validate_overrides(
        {"gen_low_fuel": {"threshold": 40, "severity": "critical", "delay_seconds": 300}}, rules)
    assert overrides == {"gen_low_fuel": {"threshold": 40.0, "severity": "critical"}}  # 300 s is the default
    alarm_config.save_company_overrides(db, system.company_id, overrides, "admin")
    effective = {rule["key"]: rule for rule in alarm_config.get_effective_config(db, system.company_id)["rules"]}
    assert effective["gen_low_fuel"]["threshold"] == 40.0
    assert effective["gen_low_fuel"]["overridden"] == ["severity", "threshold"]
    assert effective["gen_critical_fuel"]["overridden"] == []


def test_condition_evaluation():
    rules = {rule["key"]: rule for rule in alarm_config.default_config()["rules"]}
    assert evaluate_condition(rules["gen_common_fault"], {"status_word": 2}, None) is True
    assert evaluate_condition(rules["gen_common_fault"], {"status_word": 1}, None) is False
    assert evaluate_condition(rules["gen_low_fuel"], {}, None) is None
    # Low oil pressure is ignored while the generator is stopped.
    assert evaluate_condition(rules["gen_low_oil_pressure"], {"oil_pressure_psi": 0, "status_word": 0}, None) is False
    assert evaluate_condition(rules["gen_low_oil_pressure"], {"oil_pressure_psi": 5, "status_word": 1}, None) is True
    assert evaluate_condition(rules["ats_no_source"], {"status_word": 0b0101}, None) is True
    assert evaluate_condition(rules["comm_loss"], {}, 301) is True


def test_alarm_raises_after_delay_and_auto_clears():
    db, system, _panel = make_db()
    engine = engine_for(db)
    device = gen(system)
    engine.evaluate(device, {"fuel_level_percent": 40}, now=1000)  # low fuel: < 50 %, 300 s delay
    assert active(db) == []
    engine.evaluate(device, {"fuel_level_percent": 40}, now=1299)
    assert active(db) == []
    engine.evaluate(device, {"fuel_level_percent": 40}, now=1300)
    [alarm] = active(db)
    assert (alarm.rule_key, alarm.severity, alarm.source) == ("gen_low_fuel", "warning", "rule")
    assert "40" in alarm.message and "limit 50" in alarm.message
    engine.evaluate(device, {"fuel_level_percent": 40}, now=1400)
    assert len(active(db)) == 1  # not raised twice
    engine.evaluate(device, {"fuel_level_percent": 80}, now=1500)  # warning auto-clears
    assert active(db) == []


def test_delay_resets_when_condition_drops_out():
    db, system, _panel = make_db()
    engine = engine_for(db)
    device = gen(system)
    engine.evaluate(device, {"fuel_level_percent": 40}, now=0)
    engine.evaluate(device, {"fuel_level_percent": 60}, now=200)
    engine.evaluate(device, {"fuel_level_percent": 40}, now=250)
    engine.evaluate(device, {"fuel_level_percent": 40}, now=400)
    assert active(db) == []


def test_critical_latches_until_acknowledged():
    db, system, _panel = make_db()
    engine = engine_for(db)
    device = gen(system)
    engine.evaluate(device, {"status_word": 2}, now=0)
    [alarm] = active(db)
    engine.evaluate(device, {"status_word": 0}, now=10)
    assert active(db) == [alarm]  # critical does not auto-clear
    assert engine.condition_cleared(alarm)
    alarm.ack_at = datetime.now(timezone.utc)
    db.commit()
    engine.evaluate(device, {"status_word": 0}, now=20)
    assert active(db) == []


def test_customer_can_switch_a_rule_off():
    db, system, _panel = make_db()
    rules = alarm_config.get_platform_config(db)["rules"]
    alarm_config.save_company_overrides(db, system.company_id, alarm_config.validate_overrides({"gen_common_fault": {"enabled": False}}, rules), None)
    engine = engine_for(db)
    engine.evaluate(gen(system), {"status_word": 2}, now=0)
    assert active(db) == []


def test_suppressed_asset_does_not_raise():
    db, system, _panel = make_db()
    db.add(AssetAlarmDisable(system_id=system.id, record_key="gen:GEN-1", asset_name="GEN-1",
                             disabled_at=datetime.now(timezone.utc), indefinite=True, reason="Maintenance"))
    db.commit()
    engine = engine_for(db)
    engine.evaluate(gen(system), {"status_word": 2}, now=0)
    assert active(db) == []


def test_communication_loss_only_with_stale_checks():
    db, system, _panel = make_db()
    engine = engine_for(db)
    device = gen(system)
    stamp = datetime.fromtimestamp(0, timezone.utc)
    engine.evaluate(device, {"status_word": 0}, stamp, now=400)  # packet path: no stale check
    assert active(db) == []
    engine.evaluate(device, {"status_word": 0}, stamp, now=400, include_stale=True)
    [alarm] = active(db)
    assert alarm.rule_key == "comm_loss"


def test_hierarchy_levels_inherit_and_override():
    db, system, _panel = make_db()
    rules = alarm_config.get_platform_config(db)["rules"]
    reseller_id = system.company.reseller_id
    alarm_config.save_overrides(db, "reseller", reseller_id, alarm_config.validate_overrides({"gen_low_fuel": {"threshold": 45}}, rules), None)
    inherited, _ = alarm_config.layered_rules(db, "company", system.company_id)
    alarm_config.save_overrides(db, "company", system.company_id, alarm_config.validate_overrides({"gen_low_fuel": {"severity": "critical"}}, inherited), None)
    inherited, _ = alarm_config.layered_rules(db, "site", system.site_id)
    # Same as the inherited value -> dropped, so the site does not pin it.
    assert alarm_config.validate_overrides({"gen_low_fuel": {"threshold": 45}}, inherited) == {}
    alarm_config.save_overrides(db, "site", system.site_id, alarm_config.validate_overrides({"gen_low_fuel": {"delay_seconds": 60}}, inherited), None)

    _, effective = alarm_config.layered_rules(db, "system", system.id)
    fuel = next(rule for rule in effective if rule["key"] == "gen_low_fuel")
    assert (fuel["threshold"], fuel["severity"], fuel["delay_seconds"]) == (45.0, "critical", 60)
    assert fuel["overridden"] == []
    assert fuel["inherited_from"] == {"threshold": "Reseller", "severity": "Customer", "delay_seconds": "Site"}


def test_engine_uses_system_level_rules():
    db, system, _panel = make_db()
    rules = alarm_config.get_platform_config(db)["rules"]
    alarm_config.save_overrides(db, "system", system.id, alarm_config.validate_overrides({"gen_common_fault": {"enabled": False}}, rules), None)
    engine = engine_for(db)
    engine.evaluate(gen(system), {"status_word": 2}, now=0)
    assert active(db) == []


def test_archived_items_are_detected_through_the_chain():
    db, system, _panel = make_db()
    system.site.status = "archived"
    db.commit()
    chain = alarm_config.scope_chain(db, "system", system.id)
    assert [level for level, _row in chain] == ["reseller", "company", "site", "system"]
    assert any(alarm_config.is_archived(level, row) for level, row in chain)
