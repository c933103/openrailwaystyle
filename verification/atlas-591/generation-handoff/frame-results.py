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
independent = dense.get("independentWrites", [])
frames = [f for f in dense["frames"] if f["phase"] == "repeat-independent"]
row["independent"] = {
    "writes": len(independent),
    "readbacks": sum(bool(w.get("visibleAt")) for w in independent),
    "readback_ms": [round(w["visibleAt"] - w["submittedAt"], 2) for w in independent if w.get("visibleAt")],
    "frames": len(frames),
    "blanks": sum(admission.blank(f) for f in frames),
    "duplicates": sum(bool((f["pixels"]["provider"] or f["pixels"]["providerAtCurated"]) and f["pixels"]["curated"]) for f in frames),
    "in_window_publications": sum(frames[0]["ms"] <= x["at"] <= frames[-1]["ms"] for x in publications) if frames else 0
}
print(json.dumps(row, sort_keys=True), flush=True)
assert row["independent"]["writes"] == row["independent"]["readbacks"] == 3, "unmatched repeat fixture"
assert row["controls_pass"], "collision/withdrawal control changed"
assert row["natural"][0] > 0 and row["natural"][1:] == [0, 0], "natural blank or duplicate"
if record["arm"] == "staged-frame":
    assert publications, "variant did not exercise actual staged tile publication"
    assert all(x["committed"] and not x["pending"] and x["tiles"] for x in publications)
