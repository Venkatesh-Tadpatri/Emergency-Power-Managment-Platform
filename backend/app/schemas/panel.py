import re

from pydantic import BaseModel, ConfigDict, field_validator


def _clean_plc_serial(value: str | None) -> str | None:
    """PLC serial (MAC address) is optional. Blank -> None; otherwise 12 hex digits, separators removed."""
    if value is None:
        return None
    cleaned = re.sub(r"[\s:-]", "", value).upper()
    if not cleaned:
        return None
    if not re.fullmatch(r"[0-9A-F]{12}", cleaned):
        raise ValueError("PLC serial must be 12 hex digits (a MAC address), or left blank")
    return cleaned


class PanelBase(BaseModel):
    name: str
    panel_mqtt_id: str | None = None
    system_id: str
    connection_status: str = "unknown"
    plc_serial: str | None = None
    location: str | None = None
    slot_count: int = 10
    sync_status: str = "pending"


class PanelCreate(PanelBase):
    @field_validator("plc_serial")
    @classmethod
    def clean_plc_serial(cls, value: str | None) -> str | None:
        return _clean_plc_serial(value)


class PanelUpdate(BaseModel):
    name: str | None = None
    panel_mqtt_id: str | None = None
    system_id: str | None = None
    connection_status: str | None = None
    plc_serial: str | None = None
    location: str | None = None
    slot_count: int | None = None
    sync_status: str | None = None

    @field_validator("plc_serial")
    @classmethod
    def clean_plc_serial(cls, value: str | None) -> str | None:
        return _clean_plc_serial(value)


class PanelRead(PanelBase):
    model_config = ConfigDict(from_attributes=True)
    id: str
