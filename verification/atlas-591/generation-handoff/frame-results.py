"""Check native placement publication independently of browser exit status."""
import importlib.util
import json
import pathlib
import statistics
import sys

sibling = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("admission", sibling / "frame-admission.py")
admission = importlib.util.module_from_spec(spec)
spec.loader.exec_module(admission)

record = json.loads(pathlib.Path(sys.argv[1]).read_bytes())
row = admission.summarize(record)
dense = next(x["lifecycle"] for x in record["rows"] if x["test"] == "healthy-dense")
publications = dense.get("publications", [])
received = [x["elapsed"] for x in publications]
row["native_publications"] = len(publications)
row["native_publication_ms"] = (
    {"median": statistics.median(received), "max": max(received)} if received else None
)
row["both_renderer_scopes"] = False  # This fixture is WebGL only.
print(json.dumps(row, sort_keys=True), flush=True)
assert row["controls_pass"], "collision/withdrawal control changed"
assert row["natural"][0] > 0 and row["natural"][1:] == [0, 0], "natural blank or duplicate"
if record["arm"] == "staged-frame":
    assert publications, "variant did not exercise actual staged tile publication"
    assert all(x["committed"] and not x["pending"] and x["tiles"] for x in publications)
