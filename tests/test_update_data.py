import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts import update_data

EMPTY = {'type': 'FeatureCollection', 'features': []}


def collection(count, **properties):
    return {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': dict(properties), 'geometry': {'type': 'Point', 'coordinates': [0, 0]}}
        for _ in range(count)
    ]}


class TestEruptionSnapshot(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.previous = {**collection(3, Volcano_Name='Etna'), 'openEarth': {'fetchedAt': '2026-01-01T00:00:00+00:00'}}
        (self.out / 'eruptions.json').write_text(json.dumps(self.previous), encoding='utf-8')

    def read(self, name):
        return json.loads((self.out / name).read_text(encoding='utf-8'))

    def run_main(self, eruptions):
        def fake_get(url):
            if url == update_data.URLS['volcano_wfs']:
                return json.dumps(collection(501, VolcanoNumber=211060, VolcanoName='Etna')).encode()
            if url == update_data.URLS['activity']:
                return b'<rss><channel></channel></rss>'
            if url == update_data.URLS['eruptions']:
                if isinstance(eruptions, Exception):
                    raise eruptions
                return json.dumps(eruptions).encode()
            return json.dumps(EMPTY).encode()

        with patch.object(update_data, 'OUT', self.out), patch.object(update_data, 'get', fake_get), redirect_stdout(StringIO()):
            update_data.main()

    def test_failed_fetch_keeps_previous_eruptions_and_refreshes_the_rest(self):
        for failure in (OSError('HTTP 503'), EMPTY):
            with self.subTest(failure=failure):
                with self.assertRaises(SystemExit) as ctx:
                    self.run_main(failure)
                self.assertNotIn(ctx.exception.code, (None, 0))
                self.assertEqual(self.read('eruptions.json'), self.previous)
                self.assertEqual(self.read('manifest.json')['counts']['eruptions'], 3)
                self.assertEqual(len(self.read('volcanoes.json')['features']), 501)

    def test_successful_fetch_replaces_previous_eruptions(self):
        self.run_main(collection(1001, VolcanoName='Etna', StartDateYear=2024))
        snapshot = self.read('eruptions.json')
        self.assertEqual(len(snapshot['features']), 1001)
        self.assertEqual(snapshot['openEarth']['fetchedAt'], self.read('manifest.json')['generatedAt'])


if __name__ == '__main__':
    unittest.main()
