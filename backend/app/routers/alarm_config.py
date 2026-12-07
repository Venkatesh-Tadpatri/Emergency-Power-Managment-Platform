"""Alarm Configuration API.

Who sets what:
* Super Admin — platform defaults: severity definitions and every alarm rule (point, condition,
  threshold, severity, delay, on/off), plus custom rules. Can also set any customer's overrides.
* Reseller Admin — overrides (on/off, severity, threshold, delay) for its own reseller and any of its
  customers, sites and systems.
Each level inherits from the one above: platform -> reseller -> customer -> site -> system.
Archived items (or items under an archived parent) cannot be configured.
* Customer Admin / operators / viewers — read-only view of the configuration that applies to them.
"""

from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.permissions import (
    can_view_company,
    can_view_reseller,
    can_view_site,
    can_view_system,
    require_authenticated_with_role,
    require_role,
)
from app.database import get_db
from app.models.user import User
from app.services import alarm_config
from app.services.alarm_engine import alarm_engine

router = APIRouter(prefix="/api/alarm-config", tags=["alarm-config"])


def _actor(user: User) -> str:
    return user.display_name or user.email


def _platform_payload(db: Session, user: User) -> dict[str, Any]:
    return {
        **alarm_config.get_platform_config(db),
        **alarm_config.platform_meta(db),
        "catalog": alarm_config.catalog(),
        "can_edit": user.role == "superadmin",
    }


@router.get("")
def get_platform_alarm_config(db: Session = Depends(get_db), user: User = Depends(require_authenticated_with_role())):
    return _platform_payload(db, user)


@router.get("/severities")
def get_severity_definitions(db: Session = Depends(get_db), _user: User = Depends(get_current_user)):
    """Severity names and definitions, for legends and filters anywhere in the app."""
    return alarm_config.get_platform_config(db)["severities"]


@router.put("")
def update_platform_alarm_config(
    payload: dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_role("superadmin")),
):
    config = alarm_config.validate_config(payload)
    alarm_config.save_platform_config(db, config, _actor(user))
    alarm_engine.invalidate()
    return _platform_payload(db, user)


@router.post("/reset")
def reset_platform_alarm_config(db: Session = Depends(get_db), user: User = Depends(require_role("superadmin"))):
    alarm_config.reset_platform_config(db)
    alarm_engine.invalidate()
    return _platform_payload(db, user)


def _target_or_404(db: Session, user: User, scope: str, scope_id: str) -> list[tuple[str, Any]]:
    if scope not in alarm_config.SCOPES:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown configuration level")
    chain = alarm_config.scope_chain(db, scope, scope_id)
    if not chain or chain[-1][0] != scope:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "not found")
    target = chain[-1][1]
    reseller_id = chain[0][1].id if chain[0][0] == "reseller" else None
    visible = {
        "reseller": lambda: can_view_reseller(user, db, target.id),
        "company": lambda: can_view_company(user, db, target.id, target.reseller_id),
        "site": lambda: can_view_site(user, db, target),
        "system": lambda: can_view_system(user, db, target),
    }[scope]()
    if not visible or reseller_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "not found")
    return chain


def _archived(chain: list[tuple[str, Any]]) -> bool:
    return any(alarm_config.is_archived(level, row) for level, row in chain)


def _can_edit(user: User, chain: list[tuple[str, Any]]) -> bool:
    if _archived(chain):
        return False
    if user.role == "superadmin":
        return True
    return user.role == "reseller_admin" and user.reseller_id == chain[0][1].id


def _scope_payload(db: Session, user: User, scope: str, chain: list[tuple[str, Any]]) -> dict[str, Any]:
    target = chain[-1][1]
    inherited, effective = alarm_config.layered_rules(db, scope, target.id)
    platform = alarm_config.get_platform_config(db)
    return {
        "scope": scope,
        "scope_label": alarm_config.SCOPE_LABELS[scope],
        "target": {"id": target.id, "name": target.name},
        "path": [{"scope": level, "label": alarm_config.SCOPE_LABELS[level], "id": row.id, "name": row.name} for level, row in chain],
        "parent_label": alarm_config.SCOPE_LABELS[chain[-2][0]] if len(chain) > 1 else "Platform",
        "severities": platform["severities"],
        "rules": effective,
        "defaults": {rule["key"]: {field: rule.get(field) for field in alarm_config.OVERRIDE_FIELDS} for rule in inherited},
        "override_count": len(alarm_config.get_overrides(db, scope, target.id)),
        "archived": _archived(chain),
        **alarm_config.scope_meta(db, scope, target.id),
        "catalog": alarm_config.catalog(),
        "can_edit": _can_edit(user, chain),
    }


@router.get("/scopes/{scope}/{scope_id}")
def get_scope_alarm_config(scope: str, scope_id: str, db: Session = Depends(get_db), user: User = Depends(require_authenticated_with_role())):
    return _scope_payload(db, user, scope, _target_or_404(db, user, scope, scope_id))


def _require_edit(user: User, chain: list[tuple[str, Any]]) -> None:
    if _archived(chain):
        raise HTTPException(status.HTTP_409_CONFLICT, "Archived items cannot be configured. Restore it first.")
    if not _can_edit(user, chain):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only Super Admins and the owning reseller's admins can change alarm settings.")


@router.put("/scopes/{scope}/{scope_id}")
def update_scope_alarm_config(
    scope: str,
    scope_id: str,
    payload: dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_authenticated_with_role()),
):
    chain = _target_or_404(db, user, scope, scope_id)
    _require_edit(user, chain)
    inherited, _effective = alarm_config.layered_rules(db, scope, scope_id)
    overrides = alarm_config.validate_overrides(payload.get("overrides", {}), inherited)
    alarm_config.save_overrides(db, scope, scope_id, overrides, _actor(user))
    alarm_engine.invalidate()
    return _scope_payload(db, user, scope, chain)


@router.delete("/scopes/{scope}/{scope_id}")
def reset_scope_alarm_config(scope: str, scope_id: str, db: Session = Depends(get_db), user: User = Depends(require_authenticated_with_role())):
    chain = _target_or_404(db, user, scope, scope_id)
    _require_edit(user, chain)
    alarm_config.save_overrides(db, scope, scope_id, {}, _actor(user))
    alarm_engine.invalidate()
    return _scope_payload(db, user, scope, chain)
