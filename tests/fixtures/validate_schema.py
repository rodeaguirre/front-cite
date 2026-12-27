"""Validates an export against schemas/ with the third-party `jsonschema` package.
Exit 3 when jsonschema is not installed, so callers can skip."""
import json
import sys
from pathlib import Path

try:
    import jsonschema
    from referencing import Registry, Resource
except ImportError:
    sys.exit(3)

root = Path(__file__).resolve().parents[2] / "schemas"
citation = json.loads((root / "citation.schema.json").read_text(encoding="utf-8"))
export = json.loads((root / "export.schema.json").read_text(encoding="utf-8"))
registry = Registry().with_resources([
    (citation["$id"], Resource.from_contents(citation)),
    ("https://frontend-cite.invalid/schemas/citation.schema.json", Resource.from_contents(citation)),
])
doc = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
validator = jsonschema.Draft202012Validator(export, registry=registry)
errors = sorted(validator.iter_errors(doc), key=lambda e: list(e.path))
for e in errors:
    print(f"{list(e.path)}: {e.message}", file=sys.stderr)
sys.exit(1 if errors else 0)
