from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models.one_line import OneLine


MCC_CONTAINER_NAMES = {"MCC-MG", "MCC-BLR", "MCC-CHW"}


def _migrate_mcc_container_types(value: object) -> bool:
    """Move the known MCC containers from the legacy Distribution Gear type."""
    changed = False
    if isinstance(value, dict):
        if value.get("name") in MCC_CONTAINER_NAMES and value.get("type") == "container":
            meta = value.get("meta")
            if isinstance(meta, dict) and meta.get("containerType") == "Distribution Gear":
                meta["containerType"] = "Motor Control Panel"
                changed = True
        for child in value.values():
            changed = _migrate_mcc_container_types(child) or changed
    elif isinstance(value, list):
        for child in value:
            changed = _migrate_mcc_container_types(child) or changed
    return changed


def get_one_line(db: Session, system_id: str) -> OneLine | None:
    one_line = db.query(OneLine).filter(OneLine.system_id == system_id).first()
    if one_line and _migrate_mcc_container_types(one_line.data):
        # Persist the correction when an affected one-line is first read, so the
        # existing MCC records are corrected without losing their topology.
        flag_modified(one_line, "data")
        db.commit()
        db.refresh(one_line)
    return one_line


def upsert_one_line(db: Session, system_id: str, data: dict) -> OneLine:
    existing = get_one_line(db, system_id)
    if existing:
        existing.data = data
        db.commit()
        db.refresh(existing)
        return existing
    # id is left unset — the shared before_insert listener (app/models/base.py) assigns a readable
    # OLN-0001-style id, same convention every other table uses, instead of a raw UUID.
    one_line = OneLine(system_id=system_id, data=data)
    db.add(one_line)
    db.commit()
    db.refresh(one_line)
    return one_line
