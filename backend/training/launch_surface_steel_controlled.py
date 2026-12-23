"""Build the reproducible steel-only CPU job without calling Kaggle by default."""
import ast
import json
from datetime import datetime, timezone
from pathlib import Path

from backend.training.launch_expanded_training import TRAINING, OUTPUT, without_entry_point


def functions_from(file,names):
    text=file.read_text()
    nodes={x.name:x for x in ast.parse(text).body if isinstance(x,ast.FunctionDef)}
    return '\n\n'.join(ast.get_source_segment(text,nodes[name]) for name in names)


def build():
    source='\n\n'.join([
        without_entry_point((TRAINING/'train_surface.py').read_text()),
        (TRAINING/'expanded_training_core.py').read_text(),
        'import os\nimport random\nimport numpy as np\nfrom PIL import Image',
        functions_from(TRAINING/'train_surface_expanded_repair.py',['write_sample']),
        functions_from(TRAINING/'prepare_surface_specialists.py',['sha256','read_boxes','copy_sample',
            'write_yaml','write_variant','audit_rows','prepare_steel']),
        "SPLITS = ('train','val','test')",
        (TRAINING/'train_surface_steel_controlled.py').read_text(),
        "if __name__ == '__main__':\n    steel_main()\n"])
    compile(source,'train_steel.py','exec')
    folder=OUTPUT/'exp1222-steel-control'
    folder.mkdir(exist_ok=True)
    (folder/'train_steel.py').write_text(source)
    meta={'id':'phuoctv123/inspectai-steel-control-1222','title':'InspectAI Steel Control 1222',
          'code_file':'train_steel.py','language':'python','kernel_type':'script','is_private':True,
          'enable_gpu':False,'enable_internet':True,'dataset_sources':['kaustubhdikshit/neu-surface-defect-database'],
          'kernel_sources':['phuoctv123/inspectai-surface-yolo11-20261221'],'competition_sources':[]}
    (folder/'kernel-metadata.json').write_text(json.dumps(meta,indent=2))
    run=folder/'run.json'
    if not run.exists():
        run.write_text(json.dumps({'kernel':meta['id'],'status':'prepared','mode':'surface_steel',
           'created_at':datetime.now(timezone.utc).isoformat(),'device':'cpu','gpu_minutes_requested':0,
           'epochs_per_arm':12,'minutes_per_arm':25,'deployed':False},indent=2))
    print(folder)


if __name__=='__main__':
    build()
