"""Prepare the private dataset and standalone limited-budget Kaggle job."""
import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path

from backend.training.launch_expanded_training import TRAINING, OUTPUT
from backend.training.launch_surface_steel_controlled import functions_from
from backend.training.prepare_surface_specialists import ROOT


def build():
    source='\n\n'.join([
        (TRAINING/'expanded_training_core.py').read_text(),
        'import os\nimport random\nimport numpy as np\nfrom PIL import Image\ndef compute_ap(*args):\n    from ultralytics.utils.metrics import compute_ap as implementation\n    return implementation(*args)',
        "SPLITS=('train','val','test')",
        functions_from(TRAINING/'train_surface_expanded_repair.py',['clip_crop_boxes','write_sample']),
        functions_from(TRAINING/'prepare_surface_specialists.py',['sha256','read_boxes','copy_sample',
            'write_yaml','write_variant','audit_rows','prepare_aluminum']),
        functions_from(TRAINING/'audit_surface_regression.py',['overlap','score_rows','ap']),
        functions_from(TRAINING/'mine_surface_negatives.py',['absolute_boxes']),
        (TRAINING/'train_surface_aluminum_specialist.py').read_text(),
        "if __name__ == '__main__':\n    aluminum_main()\n"])
    compile(source,'train_aluminum.py','exec')
    folder=OUTPUT/'exp1222-aluminum-specialist'
    folder.mkdir(exist_ok=True)
    (folder/'train_aluminum.py').write_text(source)
    meta={'id':'phuoctv123/inspectai-aluminum-specialist-1222','title':'InspectAI Aluminum Specialist 1222',
          'code_file':'train_aluminum.py','language':'python','kernel_type':'script','is_private':True,
          'enable_gpu':True,'enable_internet':True,
          'dataset_sources':['phuoctv123/inspectai-aluminum-impurities-1222'],
          'kernel_sources':['phuoctv123/inspectai-surface-exp1222-s2','phuoctv123/inspectai-3cad-expansion-20261222'],
          'competition_sources':[]}
    (folder/'kernel-metadata.json').write_text(json.dumps(meta,indent=2))
    record=folder/'run.json'
    if not record.exists():
        record.write_text(json.dumps({'kernel':meta['id'],'status':'prepared','mode':'surface_aluminum',
           'created_at':datetime.now(timezone.utc).isoformat(),'device':'gpu','minutes_cap':40,
           'dataset_sources':meta['dataset_sources'],'kernel_sources':meta['kernel_sources'],'deployed':False},indent=2))
    upload=ROOT/'surface-specialists/external/upload'
    upload.mkdir(exist_ok=True)
    external=ROOT/'surface-specialists/external/fraunhofer-aluminum'
    manifest=json.loads((external/'membership.json').read_text())
    with zipfile.ZipFile(upload/'fraunhofer-aluminum.zip','w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as archive:
        for row in manifest['images']+manifest['train_crops']:
            name=Path(row['image'])
            label=Path(str(name).replace('images/','labels/')).with_suffix('.txt')
            archive.write(external/name,arcname=str(name))
            archive.write(external/label,arcname=str(label))
        archive.write(external/'membership.json',arcname='fraunhofer_membership.json')
        archive.write(external/'data_audit.json',arcname='fraunhofer_data_audit.json')
    (upload/'dataset-metadata.json').write_text(json.dumps({
        'id':'phuoctv123/inspectai-aluminum-impurities-1222','title':'InspectAI Aluminum Impurities 1222',
        'licenses':[{'name':'MIT'}]},indent=2))
    print(folder,upload)


if __name__=='__main__':
    build()
