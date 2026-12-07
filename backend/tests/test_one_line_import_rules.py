import re

from app.routers.one_line_imports import TAG_RE, TYPES, _semantic_connections


def _extract(text: str):
    equipment = []
    seen = set()
    for match in TAG_RE.finditer(text):
        prefix, suffix = match.groups()
        if not re.search(r"\d", suffix):
            continue
        tag = f"{prefix.upper()}-{suffix.upper()}".replace("--", "-")
        key = re.sub(r"[^A-Z0-9]", "", tag)
        if key in seen:
            continue
        seen.add(key)
        equipment.append({"id": f"eq-{len(equipment) + 1}", "tag": tag, "type": TYPES[prefix.upper()]})
    return equipment


def test_general_sld_tag_families_and_evidence_backed_connections():
    text = """DG-01 1000 kW Q-G01 1600A
AT-11 400A ATS-22 800A GEN-3 CB-GEN3
TX-01 NSB-01 ESB-01 PSG-A1 MCC-31 DP-N10 LP-11 UPS-21 U-01
BREAKER / FEEDER SCHEDULE
Q-G01 DG-01 TO ESB-01
Q-N21 NSB-01 TO AT-11
GENERAL NOTES
"""
    equipment = _extract(text)
    by_tag = {item["tag"]: item for item in equipment}

    assert by_tag["DG-01"]["type"] == "generator"
    assert by_tag["GEN-3"]["type"] == "generator"
    assert by_tag["AT-11"]["type"] == "ats"
    assert by_tag["ATS-22"]["type"] == "ats"
    assert by_tag["Q-G01"]["type"] == "breaker"
    assert by_tag["NSB-01"]["type"] == "container"
    assert by_tag["U-01"]["type"] == "utility"

    connections = _semantic_connections(equipment, [text])
    linked = {(next(item["tag"] for item in equipment if item["id"] == link["source"]),
               next(item["tag"] for item in equipment if item["id"] == link["target"])) for link in connections}
    assert ("DG-01", "Q-G01") in linked
    assert any("AT-11" in pair for pair in linked)


def test_prose_does_not_become_at_equipment():
    assert _extract("Only one source may operate at a time.") == []
