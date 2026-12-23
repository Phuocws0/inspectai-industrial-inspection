"""Build two standalone private Kaggle jobs; existing serving weights stay intact."""

import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
JOBS = {
    "anomalies": {
        "source": "train_assembly.py",
        "flag": "--improve-anomalies",
        "datasets": ["pmhuy454/mvtec-loco", "lephonghao/metal-parts-defect-detection-dataset-mpdd"],
        "baseline": "phuoctv123/inspectai-assembly-yolo11-20261221",
    },
    "surface": {
        "source": "train_surface.py",
        "flag": "--improve",
        "datasets": ["kaustubhdikshit/neu-surface-defect-database"],
        "baseline": "phuoctv123/inspectai-surface-yolo11-20261221",
    },
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--push", action="store_true")
    parser.add_argument("--kaggle", default="kaggle", help="Path to authenticated Kaggle CLI")
    parser.add_argument("--tag", default=datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S"))
    args = parser.parse_args()
    if not args.tag.replace("-", "").isalnum():
        parser.error("tag must contain letters, digits or hyphens")
    run_dir = ROOT / "backend/data/training/improvement" / args.tag
    run_dir.mkdir(parents=True, exist_ok=False)
    state = {"created_at": datetime.now(timezone.utc).isoformat(), "deployed": False, "jobs": {}}
    state_file = run_dir / "jobs.json"
    for mode, job in JOBS.items():
        folder = run_dir / mode
        folder.mkdir()
        source = (ROOT / "backend/training" / job["source"]).read_text()
        entry = '\nif __name__ == "__main__":\n    main()\n'
        if source.count(entry) != 1:
            raise ValueError("Unexpected script entry point")
        source = source.replace(entry, '\nif __name__ == "__main__":\n    sys.argv.append(' + repr(job["flag"]) + ')\n    main()\n')
        compile(source, job["source"], "exec")
        (folder / job["source"]).write_text(source)
        slug = f"phuoctv123/inspectai-{mode}-improvement-{args.tag}"
        metadata = {"id": slug, "title": f"InspectAI {mode} improvement {args.tag}",
                    "code_file": job["source"], "language": "python", "kernel_type": "script",
                    "is_private": True, "enable_gpu": True, "enable_internet": True,
                    "dataset_sources": job["datasets"], "competition_sources": [],
                    "kernel_sources": [job["baseline"]]}
        (folder / "kernel-metadata.json").write_text(json.dumps(metadata, indent=2))
        state["jobs"][mode] = {"kernel": slug, "status": "prepared", "directory": str(folder)}
        state_file.write_text(json.dumps(state, indent=2))
        if args.push:
            subprocess.run([args.kaggle, "kernels", "push", "-p", str(folder)], check=True)
            state["jobs"][mode]["status"] = "submitted"
            state_file.write_text(json.dumps(state, indent=2))
        print(f"{mode}: {slug}", flush=True)
    print(f"Run record: {state_file}", flush=True)


if __name__ == "__main__":
    main()
