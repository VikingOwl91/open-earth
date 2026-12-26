import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.update_data import normalize_feature, year_label


class TestVolcanoNormalization(unittest.TestCase):
    def normalize(self, **properties):
        return normalize_feature({'properties': properties, 'geometry': None})['properties']

    def test_gvp_wfs_field_names_are_mapped(self):
        # Property names as delivered by E3WebApp_HoloceneVolcanoes.
        p = self.normalize(VolcanoNumber=211020, VolcanoName='Vesuvius', VolcanoType='Stratovolcano', LastEruption=1944)
        self.assertEqual(p['Primary_Volcano_Type'], 'Stratovolcano')
        self.assertEqual(p['Last_Known_Eruption'], '1944 CE')
        self.assertEqual(p['LastEruption'], 1944)

    def test_missing_last_eruption_stays_empty(self):
        self.assertEqual(self.normalize(LastEruption=None)['Last_Known_Eruption'], '')

    def test_year_label(self):
        self.assertEqual(year_label(-8300), '8300 BCE')
        self.assertEqual(year_label(0), '')
        self.assertEqual(year_label('1944 CE'), '1944 CE')


if __name__ == '__main__':
    unittest.main()
