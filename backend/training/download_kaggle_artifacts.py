"""Download only the model artifacts needed by InspectAI from private Kaggle kernels.

Run after the Kaggle training kernels finish. Kaggle CLI authentication is read by
the official Python SDK; no token is stored in this project.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from urllib.request import urlopen

from kaggle import api
from kagglesdk.kernels.types.kernels_api_service import ApiDownloadKernelOutputRequest


ROOT = Path(__file__).resolve().parents[2]
WEIGHTS = ROOT / "backend" / "data" / "weights"
SURFACE_KERNEL = "inspectai-surface-yolo11-20261221"
ASSEMBLY_KERNEL = "inspectai-assembly-yolo11-20261221"
FILES = {
    "surface": [
        "surface/best.pt",
        "surface/metrics.json",
        "surface/dataset_manifest.json",
        "surface/results.csv",
        *[f"surface/demo_images/{name}.jpg" for name in (
            "crazing_241",
            "inclusion_241",
            "patches_241",
            "pitted_surface_241",
            "rolled-in_scale_241",
            "scratches_241",
        )],
    ],
    "components": [
        "components/best.pt",
        "components/metrics.json",
        "components/dataset_manifest.json",
        "components/results.csv",
    ],
    "anomalies": [
        "anomalies/best.pt",
        "anomalies/metrics.json",
        "anomalies/dataset_manifest.json",
        "anomalies/results.csv",
        "anomalies/demo_images/screw_bag_test_logical_anomalies_031.jpg",
        "anomalies/demo_images/splicing_connectors_test_structural_anomalies_050.jpg",
        "anomalies/demo_images/splicing_connectors_test_good_068.jpg",
    ],
}


def component_demo_files() -> list[str]:
    source = ROOT / "backend" / "data" / "training" / "screws" / "mvtec_screws_test.json"
    if not source.is_file():
        return []
    images = json.loads(source.read_text())["images"]
    names = sorted(Path(info["file_name"]).stem for info in images)
    stride = max(1, len(names) // 12)
    selected = names[::stride][:12]
    return [path for stem in selected for path in (
        f"components/demo_images/{stem}.jpg",
        f"components/demo_images/{stem}.txt",
    )]


def download(client, kernel_slug: str, file_path: str, force: bool) -> None:
    relative = Path(file_path)
    target = WEIGHTS / relative
    if target.exists() and not force:
        print(f"skip existing {relative}")
        return

    request = ApiDownloadKernelOutputRequest()
    request.owner_slug = "phuoctv123"
    request.kernel_slug = kernel_slug
    request.version_number = 1
    request.file_path = file_path

    try:
        redirect = client.kernels.kernels_api_client.download_kernel_output(request)
        with urlopen(redirect.url, timeout=120) as response:
            payload = response.read()
    except Exception as error:
        raise RuntimeError(
            f"Could not download {file_path} from the private Kaggle kernel. "
            "Check Kaggle login, kernel completion, and output path."
        ) from error

    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + ".partial")
    temporary.write_bytes(payload)
    temporary.replace(target)
    print(f"downloaded {relative} ({len(payload):,} bytes)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="replace existing local artifacts")
    args = parser.parse_args()

    with api.build_kaggle_client() as client:
        for mode, files in FILES.items():
            kernel = SURFACE_KERNEL if mode == "surface" else ASSEMBLY_KERNEL
            all_files = files + (component_demo_files() if mode == "components" else [])
            for file_path in all_files:
                download(client, kernel, file_path, args.force)


if __name__ == "__main__":
    main()
