"""Check that exporting a later specialist preserves earlier successful output."""
import tempfile
import unittest
import zipfile
from pathlib import Path

from backend.training.train_anomaly_specialists import package_specialists


FILES = ('best.pt', 'metrics.json', 'results.csv', 'dataset/data_audit.json')


class SpecialistPackagingTests(unittest.TestCase):
    def test_incremental_archive_and_failed_replacement(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for mode in ('structure', 'electrical'):
                for name in FILES:
                    path = root / mode / name
                    path.parent.mkdir(exist_ok=True, parents=True)
                    path.write_text(f'{mode}/{name}')
            package_specialists(root, ['structure'])
            original = (root / 'results_bundle.zip').read_bytes()
            missing = root / 'electrical' / 'dataset/data_audit.json'
            missing.unlink()
            with self.assertRaises(FileNotFoundError):
                package_specialists(root, ['structure', 'electrical'])
            self.assertEqual((root / 'results_bundle.zip').read_bytes(), original)
            self.assertFalse((root / 'results_bundle.zip.partial').exists())
            missing.write_text('electrical/dataset/data_audit.json')
            package_specialists(root, ['structure', 'electrical'])
            with zipfile.ZipFile(root / 'results_bundle.zip') as archive:
                self.assertEqual(set(archive.namelist()), {
                    f'{mode}/{name}' for mode in ('structure', 'electrical') for name in FILES
                })
                self.assertIsNone(archive.testzip())


if __name__ == '__main__':
    unittest.main()
