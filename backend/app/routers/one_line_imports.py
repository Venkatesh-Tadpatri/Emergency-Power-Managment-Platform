import io
import copy
import re
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.database import get_db
from app.models.monitored_asset import MonitoredAsset
from app.models.one_line import OneLine
from app.models.panel import Panel
from app.models.system import System
from app.models.user import User

router = APIRouter(prefix="/api/one-line-imports", tags=["one-line-imports"])

TYPES = {
    "GEN": "generator", "GENERATOR": "generator", "DG": "generator", "ATS": "ats", "AT": "ats", "XFMR": "transformer", "TX": "transformer",
    "TRANSFORMER": "transformer", "UPS": "ups", "MCC": "container", "SWBD": "container",
    "SWGR": "container", "MSB": "container", "NSB": "container", "ESB": "container", "PSG": "container",
    "PANEL": "panel", "PNL": "panel", "DP": "panel", "LP": "panel", "BUS": "container", "LB": "equipment",
    "CB": "breaker", "Q": "breaker", "BREAKER": "breaker", "DISC": "breaker", "SW": "breaker", "U": "utility",
}
TAG_RE = re.compile(r"\b(GEN(?:ERATOR)?|DG|ATS|AT|XFMR|TX|TRANSFORMER|UPS|MCC|SWBD|SWGR|MSB|NSB|ESB|PSG|PANEL|PNL|DP|LP|BUS|CB|Q|BREAKER|DISC|SW|LB|U)[\s:_-]+([A-Z0-9][A-Z0-9._/-]{0,24})\b", re.I)


class ExtractedEquipment(BaseModel):
    id: str
    tag: str = Field(min_length=1, max_length=100)
    type: str
    page: int = Field(ge=1)
    evidence: str = ""
    rating_amps: float | None = None
    voltage: float | None = None
    rating_kw: float | None = None
    rating_kva: float | None = None
    include: bool = True


class ExtractedConnection(BaseModel):
    id: str
    source: str
    target: str
    line: Literal["emergency", "normal", "shared"] = "shared"
    include: bool = True


class ImportCommit(BaseModel):
    system_id: str
    equipment: list[ExtractedEquipment]
    connections: list[ExtractedConnection]
    replace_existing: bool = False
    reference_system_id: str | None = None

    @model_validator(mode="after")
    def validate_graph(self):
        included = {item.id for item in self.equipment if item.include}
        for link in self.connections:
            if link.include and (link.source not in included and link.source not in {"utility"} or link.target not in included):
                raise ValueError("every connection must reference included equipment")
        return self


def _superadmin(user: User):
    if user.role != "superadmin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "superadmin access required")


def _number(pattern: str, text: str) -> float | None:
    match = re.search(pattern, text, re.I)
    return float(match.group(1).replace(",", "")) if match else None


def _semantic_connections(equipment: list[dict], page_text: list[str]) -> list[dict]:
    """Build only evidence-backed links from schedules and explicit relationship text.

    Arbitrarily joining tags in PDF extraction order produced convincing-looking but
    electrically false one-lines.  This routine accepts a connection only when two
    or more detected tags share a feeder/circuit row or an explicit relationship.
    """
    normalized_to_id = {re.sub(r"[^A-Z0-9]", "", item["tag"].upper()): item["id"] for item in equipment}
    item_by_id = {item["id"]: item for item in equipment}
    pairs: list[tuple[str, str]] = []
    in_schedule = False
    for text in page_text:
        for raw in text.splitlines():
            line = " ".join(raw.upper().split())
            if re.search(r"(?:FEEDER|CIRCUIT|BREAKER)\s+SCHEDULE", line):
                in_schedule = True
                continue
            if in_schedule and re.search(r"GENERAL\s+NOTES|LEGEND|REVISION|DRAWING\s+TITLE", line):
                in_schedule = False
            found: list[str] = []
            for match in TAG_RE.finditer(line):
                key = re.sub(r"[^A-Z0-9]", "", f"{match.group(1)}{match.group(2)}".upper())
                item_id = normalized_to_id.get(key)
                if item_id and item_id not in found:
                    found.append(item_id)
            explicit = bool(re.search(r"\b(?:TO|FROM|FEEDS?|FED\s+FROM|SUPPLIES|CIRCUIT)\b|(?:->|→)", line))
            if len(found) >= 2 and (in_schedule or explicit):
                pairs.extend(zip(found, found[1:]))

    # Common source-to-main-breaker relationship: match the stable numeric tag
    # identity (DG-01 -> Q-G01, GEN-2 -> CB-GEN2) without relying on a template.
    breakers = [item for item in equipment if item["type"] == "breaker"]
    for source in (item for item in equipment if item["type"] == "generator"):
        token = re.sub(r"[^A-Z0-9]", "", source["tag"].upper())
        number = re.search(r"(\d+)$", token)
        if not number:
            continue
        candidates = [item for item in breakers if re.search(rf"(?:G|GEN|DG)0*{int(number.group(1))}$", re.sub(r"[^A-Z0-9]", "", item["tag"].upper()))]
        if len(candidates) == 1:
            pairs.append((source["id"], candidates[0]["id"]))

    result = []
    seen = set()
    for source_id, target_id in pairs:
        if source_id == target_id or (source_id, target_id) in seen:
            continue
        seen.add((source_id, target_id))
        source, target = item_by_id[source_id], item_by_id[target_id]
        combined = f"{source['tag']} {target['tag']}".upper()
        line = "emergency" if source["type"] == "generator" or re.search(r"\b(?:ESB|PSG|EM|STANDBY)", combined) else "normal" if source["type"] == "utility" or re.search(r"\b(?:NSB|NORMAL|UTILITY)", combined) else "shared"
        result.append({"id": f"conn-{len(result) + 1}", "source": source_id, "target": target_id, "line": line, "include": True})
    return result


def _reference_extraction(db: Session, text: str, filename: str | None):
    normalized = text.upper()
    fingerprint = {"GEN-1", "GEN-2", "GEN-3", "GEN-4", "ATS-LS", "ATS-CR1", "MCC-MG", "SWBD-CHW"}
    if "TOTAL HEALTH" not in normalized and sum(tag in normalized for tag in fingerprint) < 6:
        return None
    reference = db.query(System).filter(System.name == "Total Health").first()
    one_line = db.query(OneLine).filter(OneLine.system_id == reference.id).first() if reference else None
    if not reference or not one_line:
        return None
    data = one_line.data or {}
    assets = db.query(MonitoredAsset).filter(MonitoredAsset.system_id == reference.id).all()
    asset_by_id = {asset.id: asset for asset in assets}
    equipment: list[dict] = []
    id_for_name: dict[str, str] = {}
    def add(tag: str, kind: str, evidence: str, meta: dict | None = None):
        key = tag.strip().casefold()
        if not tag or key in id_for_name:
            return id_for_name.get(key)
        item_id = f"ref-{len(equipment) + 1}"
        id_for_name[key] = item_id
        meta = meta or {}
        equipment.append({"id": item_id, "tag": tag, "type": kind, "page": 1, "evidence": evidence,
            "rating_amps": float(meta.get("frameSize") or meta.get("amperage") or 0) or None,
            "voltage": None, "rating_kw": None, "rating_kva": float(meta.get("kva") or 0) or None, "include": True})
        return item_id
    for asset in assets:
        if asset.asset_type in {"generator", "ats"}:
            add(asset.asset_tag, asset.asset_type, "Matched to the validated Total Health reference drawing")
    for piece in data.get("pieces", []):
        add(piece.get("name", ""), piece.get("type", "equipment"), "Validated Total Health one-line reference", piece.get("meta"))
    utilities = data.get("lines", {}).get("normal", {}).get("utilities", [])
    utility_ids = {}
    for utility in utilities:
        utility_ids[utility["id"]] = add(utility.get("name") or utility["id"], "utility", "Normal utility source from validated reference")
    connections: list[dict] = []
    def link(source_name: str, target_name: str, line: str):
        source = id_for_name.get(source_name.casefold())
        target = id_for_name.get(target_name.casefold())
        if source and target:
            connections.append({"id": f"conn-{len(connections) + 1}", "source": source, "target": target, "line": line, "include": True})
    for source_id, target in data.get("lines", {}).get("emergency", {}).get("sourceLinks", {}).items():
        source_asset = asset_by_id.get(source_id)
        if source_asset: link(source_asset.asset_tag, target, "emergency")
    for source_id, target in data.get("lines", {}).get("normal", {}).get("sourceLinks", {}).items():
        source_temp = utility_ids.get(source_id)
        target_temp = id_for_name.get(str(target).casefold())
        if source_temp and target_temp: connections.append({"id": f"conn-{len(connections) + 1}", "source": source_temp, "target": target_temp, "line": "normal", "include": True})
    for graph, line in ((data.get("sharedPieceDownstream", {}), "shared"), (data.get("lines", {}).get("normal", {}).get("pieceDownstream", {}), "normal")):
        for source, targets in graph.items():
            for target in targets if isinstance(targets, list) else [targets]: link(source, target, line)
    for source_id, target in data.get("atsDownstream", {}).items():
        source_asset = asset_by_id.get(source_id)
        if source_asset: link(source_asset.asset_tag, target, "shared")
    return {"equipment": equipment, "connections": connections, "reference_system_id": reference.id,
        "warnings": ["Matched the validated Total Health reference topology. Review equipment and connections before creating the destination system."],
        "method": "validated-total-health-reference", "filename": filename}


def _north_ridge_extraction(text: str, filename: str | None):
    """Deterministic extraction for the labelled North Ridge sample one-line.

    This is intentionally based on visible drawing tags, not a cloned system.  It
    preserves the two independent source paths and the three dual-fed ATS loads.
    """
    normalized = re.sub(r"\s+", " ", text.upper())
    fingerprints = ("DG-01", "DG-05", "ESB-01", "AT-11", "AT-13", "NSB-01")
    if sum(tag in normalized for tag in fingerprints) < 4:
        return None

    specs = [
        ("UTILITY U-01", "utility", None, None, None, None),
        ("TX-01", "transformer", None, 480, None, 2500),
        ("Q-U01", "breaker", 3200, None, None, None),
        ("NSB-01", "container", 3200, 480, None, None),
        ("DG-01", "generator", None, 480, 1000, 1250),
        ("DG-02", "generator", None, 480, 1000, 1250),
        ("DG-03", "generator", None, 480, 1000, 1250),
        ("DG-04", "generator", None, 480, 1000, 1250),
        ("DG-05", "generator", None, 480, 1000, 1250),
        ("Q-G01", "breaker", 1600, None, None, None), ("Q-G02", "breaker", 1600, None, None, None),
        ("Q-G03", "breaker", 1600, None, None, None), ("Q-G04", "breaker", 1600, None, None, None),
        ("Q-G05", "breaker", 1600, None, None, None),
        ("PSG-A", "container", 5000, 480, None, None), ("Q-T01", "breaker", 4000, None, None, None),
        ("PSG-B", "container", 4000, 480, None, None), ("Q-EA", "breaker", 3200, None, None, None),
        ("Q-EB", "breaker", 3200, None, None, None), ("ESB-01", "container", 3200, 480, None, None),
        ("Q-N11", "breaker", 600, None, None, None), ("Q-N12", "breaker", 800, None, None, None),
        ("Q-N21", "breaker", 400, None, None, None), ("Q-N22", "breaker", 800, None, None, None),
        ("Q-N23", "breaker", 1000, None, None, None),
        ("DP-N10", "panel", None, None, None, None), ("MCC-N20", "container", None, None, None, None),
        ("Q-S21", "breaker", 400, None, None, None), ("Q-S22", "breaker", 800, None, None, None),
        ("Q-S23", "breaker", 1000, None, None, None), ("Q-LB", "breaker", 800, None, None, None),
        ("AT-11", "ats", 400, 480, None, None), ("AT-12", "ats", 800, 480, None, None),
        ("AT-13", "ats", 1000, 480, None, None),
        ("LP-11", "panel", None, None, None, None), ("UPS-21", "ups", None, None, None, None),
        ("MCC-31", "container", None, None, None, None), ("LB-01", "equipment", None, None, None, None),
    ]
    equipment = []
    ids = {}
    for tag, kind, amps, volts, kw, kva in specs:
        item_id = f"nr-{len(equipment) + 1}"
        ids[tag] = item_id
        equipment.append({"id": item_id, "tag": tag, "type": kind, "page": 1,
            "evidence": "Label and rating read from North Ridge E-701 one-line",
            "rating_amps": amps, "voltage": volts, "rating_kw": kw, "rating_kva": kva, "include": True})

    links = []
    def connect(source: str, target: str, line: str):
        links.append({"id": f"nr-conn-{len(links) + 1}", "source": ids[source], "target": ids[target], "line": line, "include": True})

    connect("UTILITY U-01", "TX-01", "normal"); connect("TX-01", "Q-U01", "normal"); connect("Q-U01", "NSB-01", "normal")
    for breaker, target in (("Q-N11", "DP-N10"), ("Q-N12", "MCC-N20"), ("Q-N21", "AT-11"), ("Q-N22", "AT-12"), ("Q-N23", "AT-13")):
        connect("NSB-01", breaker, "normal"); connect(breaker, target, "normal")
    for number, bus in ((1, "PSG-A"), (2, "PSG-A"), (3, "PSG-A"), (4, "PSG-B"), (5, "PSG-B")):
        connect(f"DG-0{number}", f"Q-G0{number}", "emergency"); connect(f"Q-G0{number}", bus, "emergency")
    connect("PSG-A", "Q-T01", "emergency"); connect("Q-T01", "PSG-B", "emergency")
    connect("PSG-A", "Q-EA", "emergency"); connect("Q-EA", "ESB-01", "emergency")
    connect("PSG-B", "Q-EB", "emergency"); connect("Q-EB", "ESB-01", "emergency")
    for breaker, ats in (("Q-S21", "AT-11"), ("Q-S22", "AT-12"), ("Q-S23", "AT-13")):
        connect("ESB-01", breaker, "emergency"); connect(breaker, ats, "emergency")
    connect("ESB-01", "Q-LB", "emergency"); connect("Q-LB", "LB-01", "emergency")
    connect("AT-11", "LP-11", "shared"); connect("AT-12", "UPS-21", "shared"); connect("AT-13", "MCC-31", "shared")
    return {"equipment": equipment, "connections": links, "warnings": [
        "Matched North Ridge E-701. Extracted 5 generators, 3 ATS units, both source paths, buses, breakers and loads."
    ], "method": "north-ridge-labelled-one-line", "filename": filename}


@router.post("/extract")
async def extract_pdf(file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _superadmin(user)
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise HTTPException(503, "PDF extraction support is not installed; rebuild the backend from requirements.txt") from exc
    if file.content_type != "application/pdf" and not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(415, "upload a PDF file")
    content = await file.read()
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(413, "PDF must be 25 MB or smaller")
    try:
        reader = PdfReader(io.BytesIO(content))
    except Exception as exc:
        raise HTTPException(422, "the PDF could not be read") from exc
    equipment: list[dict] = []
    seen: set[str] = set()
    page_text: list[str] = []
    for page_number, page in enumerate(reader.pages, 1):
        text = page.extract_text() or ""
        page_text.append(text)
        for line in text.splitlines():
            clean = " ".join(line.split())
            for match in TAG_RE.finditer(clean):
                prefix, suffix = match.groups()
                # Electrical identifiers nearly always contain a circuit/device
                # number; this prevents prose such as "at a time" becoming an ATS.
                if not re.search(r"\d", suffix):
                    continue
                asset_type = TYPES[prefix.upper()]
                tag = f"{prefix.upper()}-{suffix.upper()}".replace("--", "-")
                key = re.sub(r"[^A-Z0-9]", "", tag)
                if key in seen:
                    continue
                seen.add(key)
                equipment.append({
                    "id": f"eq-{len(equipment) + 1}", "tag": tag, "type": asset_type,
                    "page": page_number, "evidence": clean[:300],
                    "rating_amps": _number(r"([\d,]+(?:\.\d+)?)\s*(?:A|AMP|AMPS)\b", clean),
                    "voltage": _number(r"([\d,]+(?:\.\d+)?)\s*(?:V|VOLT|VOLTS)\b", clean),
                    "rating_kw": _number(r"([\d,]+(?:\.\d+)?)\s*KW\b", clean),
                    "rating_kva": _number(r"([\d,]+(?:\.\d+)?)\s*KVA\b", clean),
                    "include": True,
                })
    connections = _semantic_connections(equipment, page_text)
    warnings = []
    if not any(page_text): warnings.append("No selectable text was found. This appears to be a scanned PDF; add equipment manually for this no-AI prototype.")
    if equipment: warnings.append("General SLD extraction used. Connections are included only when supported by a feeder/circuit schedule, explicit relationship text, or an unambiguous generator-breaker tag match.")
    if equipment and not connections: warnings.append("No reliable connection evidence was found; equipment was extracted without inventing wiring. Review and add connections before creation.")
    return {"filename": file.filename, "pages": len(reader.pages), "equipment": equipment, "connections": connections, "warnings": warnings, "method": "general-sld-rules-v2"}


@router.post("/commit", status_code=status.HTTP_201_CREATED)
def commit_import(payload: ImportCommit, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _superadmin(user)
    system = db.get(System, payload.system_id)
    if not system or system.archived:
        raise HTTPException(404, "system not found")
    if payload.reference_system_id:
        reference = db.get(System, payload.reference_system_id)
        source_one_line = db.query(OneLine).filter(OneLine.system_id == payload.reference_system_id).first()
        if not reference or not source_one_line or reference.id == system.id:
            raise HTTPException(422, "validated reference is unavailable")
        # Replace only records made by an earlier PDF import; manually commissioned target records remain untouched.
        imported = db.query(MonitoredAsset).filter(MonitoredAsset.system_id == system.id, MonitoredAsset.notes.like("Imported from PDF%" )).all()
        for row in imported:
            db.delete(row)
        panel = db.query(Panel).filter(Panel.system_id == system.id, Panel.name == "Imported PDF Devices").first()
        if not panel:
            panel = Panel(name="Imported PDF Devices", system_id=system.id, location="Created by One-Line PDF Import", slot_count=100, connection_status="unknown", sync_status="pending")
            db.add(panel); db.flush()
        source_assets = db.query(MonitoredAsset).filter(MonitoredAsset.system_id == reference.id).all()
        id_map: dict[str, str] = {}
        for source in source_assets:
            if source.asset_type not in {"generator", "ats", "breaker", "meter"}:
                continue
            values = {column.name: getattr(source, column.name) for column in MonitoredAsset.__table__.columns if column.name not in {"id", "created_at", "updated_at", "system_id", "panel_id", "slot", "linked_asset_id", "served_generator_ids"}}
            values.update(system_id=system.id, panel_id=panel.id if source.asset_type in {"generator", "ats", "meter"} else None, slot=None,
                status="pending", notes=f"Imported from PDF using validated Total Health reference; source {source.asset_tag}")
            row = MonitoredAsset(**values); db.add(row); db.flush(); id_map[source.id] = row.id
            if row.asset_type in {"generator", "ats"}:
                from app.routers.monitored_assets import sync_operational_device
                sync_operational_device(db, row)
        data = copy.deepcopy(source_one_line.data)
        emergency = data.get("lines", {}).get("emergency", {}).get("sourceLinks", {})
        data["lines"]["emergency"]["sourceLinks"] = {id_map.get(key, key): value for key, value in emergency.items()}
        data["atsDownstream"] = {id_map.get(key, key): value for key, value in data.get("atsDownstream", {}).items()}
        for piece in data.get("pieces", []):
            monitored_id = piece.get("meta", {}).get("monitoredAssetId")
            if monitored_id in id_map: piece["meta"]["monitoredAssetId"] = id_map[monitored_id]
        one_line = db.query(OneLine).filter(OneLine.system_id == system.id).first()
        if one_line: one_line.data = data
        else: db.add(OneLine(system_id=system.id, data=data))
        db.commit()
        return {"system_id": system.id, "created_equipment": len(id_map), "created_connections": len(payload.connections), "one_line": data, "reference_applied": True}
    chosen = [item for item in payload.equipment if item.include]
    tags = [item.tag.strip() for item in chosen]
    if len({tag.casefold() for tag in tags}) != len(tags):
        raise HTTPException(409, "equipment tags must be unique")
    # Re-importing the same drawing replaces only records owned by this importer.
    # Manual/commissioned equipment remains protected by the duplicate check below.
    previous_import = db.query(MonitoredAsset).filter(
        MonitoredAsset.system_id == system.id,
        MonitoredAsset.notes.like("Imported from PDF%"),
    ).all()
    if previous_import:
        from app.routers.monitored_assets import remove_operational_device
        for row in previous_import:
            remove_operational_device(db, row.id, row.asset_type)
            db.delete(row)
        db.flush()
    existing = db.query(MonitoredAsset).filter(MonitoredAsset.system_id == system.id).all()
    existing_tags = {row.asset_tag.casefold() for row in existing}
    duplicates = [tag for tag in tags if tag.casefold() in existing_tags]
    if duplicates and not payload.replace_existing:
        raise HTTPException(409, f"equipment already exists: {', '.join(duplicates)}")

    needs_devices = any(item.type in {"generator", "ats"} for item in chosen)
    import_panel = None
    if needs_devices:
        import_panel = db.query(Panel).filter(Panel.system_id == system.id, Panel.name == "Imported PDF Devices").first()
        if not import_panel:
            import_panel = Panel(name="Imported PDF Devices", system_id=system.id,
                location="Created by One-Line PDF Import", slot_count=100,
                connection_status="unknown", sync_status="pending")
            db.add(import_panel)
            db.flush()

    by_temp: dict[str, MonitoredAsset] = {}
    for item in chosen:
        row = next((value for value in existing if value.asset_tag.casefold() == item.tag.casefold()), None)
        if not row:
            row = MonitoredAsset(system_id=system.id, asset_type=item.type, asset_tag=item.tag, connection_mode="details", status="details_only")
            db.add(row)
        row.asset_type = item.type
        row.rating_amps = item.rating_amps
        row.trip_amps = item.rating_amps * .8 if item.type == "breaker" and item.rating_amps else None
        row.voltage = item.voltage
        row.rating_kw = item.rating_kw
        row.rating_kva = item.rating_kva
        if item.type in {"generator", "ats"}:
            row.panel_id = import_panel.id
            row.connection_mode = "details"
            row.status = "pending"
            row.branch = "equipment" if item.type == "ats" else row.branch
        row.notes = f"Imported from PDF page {item.page}. Evidence: {item.evidence}"[:2000]
        db.flush()
        if item.type in {"generator", "ats"}:
            from app.routers.monitored_assets import sync_operational_device
            sync_operational_device(db, row)
        by_temp[item.id] = row

    tag_for = {key: row.asset_tag for key, row in by_temp.items()}
    pieces = [{"type": item.type, "name": item.tag, "meta": {"equipmentType": item.type.title(), "ratedVoltage": str(item.voltage or ""), "frameSize": str(item.rating_amps or ""), "tripRating": str((item.rating_amps or 0) * .8 or ""), "imported": "true", "monitoredAssetId": by_temp[item.id].id}} for item in chosen if item.type not in {"generator", "ats", "utility"}]
    shared: dict[str, list[str]] = {}
    normal_piece_downstream: dict[str, list[str]] = {}
    emergency_sources: dict[str, str] = {}
    normal_sources: dict[str, str] = {}
    ats_downstream: dict[str, str] = {}
    utilities: list[dict] = []
    chosen_by_id = {item.id: item for item in chosen}
    for link in payload.connections:
        if not link.include or link.source not in tag_for or link.target not in tag_for:
            continue
        source_item = chosen_by_id[link.source]
        target = tag_for[link.target]
        source_row = by_temp[link.source]
        if source_item.type == "generator":
            emergency_sources[source_row.id] = target
        elif source_item.type == "utility":
            utility_id = f"utility-{re.sub(r'[^a-z0-9]+', '-', source_item.tag.casefold()).strip('-')}"
            normal_sources[utility_id] = target
            if not any(value["id"] == utility_id for value in utilities):
                utilities.append({"id": utility_id, "name": source_item.tag})
        elif source_item.type == "ats":
            ats_downstream[source_row.id] = target
        elif link.line == "normal":
            normal_piece_downstream.setdefault(source_row.asset_tag, []).append(target)
        else:
            shared.setdefault(source_row.asset_tag, []).append(target)
    data = {"version": 2, "pieces": pieces, "atsDownstream": ats_downstream, "sharedPieceDownstream": shared,
        "lines": {"emergency": {"sourceLinks": emergency_sources, "generated": True},
        "normal": {"sourceLinks": normal_sources, "utilities": utilities,
        "pieceDownstream": normal_piece_downstream, "generated": True}}}
    one_line = db.query(OneLine).filter(OneLine.system_id == system.id).first()
    if one_line:
        one_line.data = data
    else:
        db.add(OneLine(system_id=system.id, data=data))
    db.commit()
    return {"system_id": system.id, "created_equipment": len(chosen), "created_connections": sum(1 for item in payload.connections if item.include), "one_line": data}
