# Tests scripts/add_elevation.py with a made-up elevation tile (no download). Needs numpy and rasterio. Run: python tests/test_add_elevation.py /tmp/out
import sys, json, os, importlib.util
import numpy as np
from rasterio.transform import Affine
spec = importlib.util.spec_from_file_location('ae', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts', 'add_elevation.py')); ae = importlib.util.module_from_spec(spec); spec.loader.exec_module(ae)
# Fake tile N35 W083: 1200x1200, 3 arcsec, elevation rises 1 m per pixel going east (col index), constant north-south.
res = 1/1200
arr = np.tile(np.arange(1200, dtype='float32'), (1200, 1))
ae._cache[(35, -83)] = (arr, Affine(res, 0, -83.0, 0, -res, 36.0))
d = sys.argv[1]; os.makedirs(d, exist_ok=True)
json.dump({'elements': [{'type': 'way', 'id': 1, 'center': {'lat': 35.5, 'lon': -82.5}, 'tags': {}, 'len': 1000,
  'pts': [[35.5, -82.6], [35.5, -82.5], [35.5, -82.55]]}], 'places': []}, open(d + '/35_-83.json', 'w'))
ae.main(d)
e = json.load(open(d + '/35_-83.json'))['elements'][0]
print(e)
assert 'pts' not in e and e['up'] == 120 and e['down'] == 60, e
# el5: center, N, E, S, W -> east higher by ~100 m / (90 m pixel) pixels
assert e['el5'][2] > e['el5'][0] > e['el5'][4] and abs(e['el5'][1] - e['el5'][0]) < 0.01
print('ok')
