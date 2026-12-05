"""Adds elevation data to the trail index tiles written by build_trail_index.js.

For each trail segment with sample points (pts, every ~100 m along the mapped line) it stores:
  up, down : total rise and drop in meters along the line, counting changes of 1 m or more between samples
  el5      : elevations (m) at the segment center and 100 m north, east, south and west of it
and then removes pts to keep the tiles small.

Elevation source: Copernicus DEM GLO-90 (90 m), public cloud-optimized GeoTIFFs on AWS
(https://registry.opendata.aws/copernicus-dem/), read with rasterio. Bilinear interpolation.
Usage: python scripts/add_elevation.py data/trails
"""
import glob, json, math, os, sys
import numpy as np
import rasterio

DEM_URL = 'https://copernicus-dem-90m.s3.amazonaws.com/{n}/{n}.tif'
_cache = {}


def dem_tile(lat_i, lon_i):
    key = (lat_i, lon_i)
    if key in _cache:
        return _cache[key]
    ns = 'N' if lat_i >= 0 else 'S'
    ew = 'E' if lon_i >= 0 else 'W'
    name = 'Copernicus_DSM_COG_30_%s%02d_00_%s%03d_00_DEM' % (ns, abs(lat_i), ew, abs(lon_i))
    try:
        with rasterio.open('/vsicurl/' + DEM_URL.format(n=name)) as src:
            arr = src.read(1).astype('float32')
            _cache[key] = (arr, src.transform)
    except Exception as e:  # ocean tiles do not exist
        print('no DEM tile', name, type(e).__name__)
        _cache[key] = None
    return _cache[key]


def elev(lat, lon):
    t = dem_tile(math.floor(lat), math.floor(lon))
    if t is None:
        return None
    arr, tr = t
    col = (lon - tr.c) / tr.a - 0.5
    row = (lat - tr.f) / tr.e - 0.5
    r0, c0 = int(math.floor(row)), int(math.floor(col))
    r0 = min(max(r0, 0), arr.shape[0] - 2)
    c0 = min(max(c0, 0), arr.shape[1] - 2)
    fr, fc = min(max(row - r0, 0), 1), min(max(col - c0, 0), 1)
    a = arr[r0:r0 + 2, c0:c0 + 2]
    v = a[0, 0] * (1 - fr) * (1 - fc) + a[0, 1] * (1 - fr) * fc + a[1, 0] * fr * (1 - fc) + a[1, 1] * fr * fc
    return float(v)


def cross(lat, lon, d=100.0):
    dlat = d / 111320.0
    dlon = d / (111320.0 * math.cos(math.radians(lat)))
    return [(lat, lon), (lat + dlat, lon), (lat, lon + dlon), (lat - dlat, lon), (lat, lon - dlon)]


def main(folder):
    files = sorted(glob.glob(os.path.join(folder, '*_*.json')))
    done = 0
    for f in files:
        if os.path.basename(f) == 'index.json':
            continue
        with open(f) as fh:
            tile = json.load(fh)
        for e in tile.get('elements', []):
            pts = e.pop('pts', None)
            if pts and len(pts) > 1:
                z = [elev(p[0], p[1]) for p in pts]
                if all(v is not None for v in z):
                    up = down = 0.0
                    for a, b in zip(z, z[1:]):
                        d = b - a
                        if d >= 1:
                            up += d
                        elif d <= -1:
                            down -= d
                    e['up'], e['down'] = round(up), round(down)
            c = e.get('center')
            if c:
                z5 = [elev(a, b) for a, b in cross(c['lat'], c['lon'])]
                if all(v is not None for v in z5):
                    e['el5'] = [round(v, 1) for v in z5]
            done += 1
        with open(f, 'w') as fh:
            json.dump(tile, fh, separators=(',', ':'))
    print('elevation added to', done, 'segments;', sum(1 for v in _cache.values() if v is not None), 'DEM tiles read')


if __name__ == '__main__':
    main(sys.argv[1])
