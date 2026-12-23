"""Create a YOLO manifest over existing and supplemental dataset directories.

Keep original holdouts addressable and reject duplicate data across sources.
No files in the datasets are modified.
"""
import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

import yaml

SPLITS = ('train', 'val', 'test')


def image_paths(root, split):
    return sorted(path for path in (root/'images'/split).rglob('*')
                  if path.is_file() and path.suffix.lower() in {'.jpg','.jpeg','.png','.webp'})


def classes(root):
    values=yaml.safe_load((root/'data.yaml').read_text())['names']
    return list(values) if isinstance(values,list) else [values[i] for i in sorted(values)]


def originals(root):
    """Read raw hashes from the existing producer manifests where available."""
    lookup={}
    p=root.parent/'split_membership.json'
    if p.is_file():
        for split, rows in json.loads(p.read_text()).items():
            for row in rows:
                lookup[(split,Path(row['name']).stem)]=row['sha256']
    mapping=root.parent/'expansion_membership.json'
    if mapping.is_file():
        for row in json.loads(mapping.read_text()):
            if row['mode']==root.name:
                lookup[(row['split'],Path(row['image']).stem)]=row['original_sha256']
    mapping=root/'membership.json'
    if mapping.is_file():
        for row in json.loads(mapping.read_text()):
            lookup[(row['split'],Path(row['image']).stem)]=row['original_sha256']
    return lookup


def build(base, supplements, output):
    roots=[base.resolve(),*[p.resolve() for p in supplements]]
    expected=classes(roots[0]); seen={}; counts={}; paths={split:[] for split in SPLITS}
    for root in roots:
        if classes(root)!=expected:
            raise ValueError(f'Class mapping differs: {root}')
        raw=originals(root)
        stat={}
        for split in SPLITS:
            items=image_paths(root,split)
            if items:
                paths[split].append(str(root/'images'/split))
            boxes=Counter()
            for image in items:
                digest=hashlib.sha256(image.read_bytes()).hexdigest()
                hashes={digest,raw.get((split,image.stem),digest)}
                for value in hashes:
                    previous=seen.get(value)
                    # Allow nothing ambiguous, even train duplicates across sources.
                    if previous is not None:
                        raise ValueError(f'Duplicate image: {previous} and {image}')
                    seen[value]=str(image)
                label=root/'labels'/split/image.relative_to(root/'images'/split).with_suffix('.txt')
                for line in label.read_text().splitlines():
                    category,x,y,w,h=map(float,line.split())
                    if category!=int(category) or not 0<=category<len(expected) or not (0<w<=1 and 0<h<=1 and w/2-1e-6<=x<=1-w/2+1e-6 and h/2-1e-6<=y<=1-h/2+1e-6):
                        raise ValueError(f'Invalid label: {label}')
                    boxes[expected[int(category)]]+=1
            stat[split]={'images':len(items),'boxes':dict(boxes)}
        counts[str(root)]=stat
    if not all(paths.values()):
        raise ValueError('Combined dataset lacks one or more required splits')
    output.mkdir(parents=True,exist_ok=True)
    def write(name, selected):
        (output/name).write_text(yaml.safe_dump({**selected,'names':dict(enumerate(expected))},sort_keys=False))
    write('combined.yaml',paths)
    write('original_holdout.yaml',{split:str(roots[0]/'images'/split) for split in SPLITS})
    if all(paths[split][1:] for split in SPLITS):
        write('supplemental_holdout.yaml',{split:paths[split][1:] for split in SPLITS})
    (output/'combined_manifest.json').write_text(json.dumps(counts,indent=2))
    return counts


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--base',required=True,type=Path)
    parser.add_argument('--supplement',required=True,type=Path,action='append')
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    print(json.dumps(build(args.base,args.supplement,args.output),indent=2))


if __name__=='__main__':
    main()
