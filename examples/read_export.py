#!/usr/bin/env python3
"""Independent reader for a Frontend Cite export (citations.json).

Uses only the Python standard library and imports nothing from Frontend Cite,
to show that a closed session is readable without the tool, a browser or a
server. Usage: python3 examples/read_export.py path/to/citations.json
"""
import json
import sys
from pathlib import Path

REQUIRED = ("schemaVersion", "sessionId", "id", "kind", "captureState", "page", "evidence", "status")


def main(path: str) -> int:
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if doc.get("schemaVersion") != "1.0":
        print(f"unsupported schemaVersion {doc.get('schemaVersion')}", file=sys.stderr)
        return 2
    base = Path(path).parent
    problems = 0
    for c in doc["citations"]:
        missing = [k for k in REQUIRED if k not in c]
        if missing:
            print(f"{c.get('id', '?')}: missing {', '.join(missing)}", file=sys.stderr)
            problems += 1
            continue
        ev = c["evidence"]
        text = ev.get("transcriptEdited") or ev.get("transcriptOriginal") or "-"
        shot = ev.get("screenshot")
        if shot and not (base / shot).is_file():
            print(f"{c['id']}: screenshot {shot} not found", file=sys.stderr)
            problems += 1
        where = c["page"]["origin"] + c["page"]["path"]
        print(f"{c['id']}\t{c['kind']}\t{where}\t{text}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
