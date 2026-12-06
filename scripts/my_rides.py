#!/usr/bin/env python3
"""Build data/my_rides.json from your own MTB_DAQ ride recordings.

Reads every *_Smuggler.csv (any device name works: files ending in .csv with a gps_lat column) under the
recordings folder, takes one GPS fix per second, drops bench tests and very short files, groups rides that start
within 3 km of each other into one "ride area", and writes one entry per area: name, centre point, typical ride
length, number of rides, last ride date and a simplified track (a point every 100 m) for elevation gain.

The output stays on your computer: data/my_rides.json is listed in .gitignore because the repository is public
and ride tracks show where and when you ride. Names and ratings you type into that file are kept on the next run.

Usage:  python3 scripts/my_rides.py [recordings folder]   (default ~/Documents/MTB_DAQ)
Only the Python standard library is used. A cache (data/.my_rides_cache.json) makes repeat runs fast.
"""
import csv, glob, json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'data', 'my_rides.json')
CACHE = os.path.join(HERE, '..', 'data', '.my_rides_cache.json')
AREA_KM = 3.0          # rides starting closer than this belong to the same area
MIN_MI = 0.3           # shorter recordings are skipped
MAX_HACC_M = 15.0      # GPS fixes with worse horizontal accuracy are skipped
TRIM_M = 150           # metres dropped from each end of the stored track


def dist_m(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    return 2 * 6371000 * math.asin(math.sqrt(math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2))


def read_track(path):
    """One fix per second: [[lat, lon], ...], plus the recording's date from the file name (YYYYMMDD_...)."""
    pts, last, cols = [], None, None
    with open(path, errors='ignore') as fh:
        for line in fh:
            if line.startswith('#'):
                continue
            if cols is None:
                cols = line.strip().split(',')
                try:
                    il, io, ih = cols.index('gps_lat'), cols.index('gps_lon'), cols.index('gps_hacc_m')
                except ValueError:
                    return []
                continue
            p = line.split(',')
            if len(p) <= ih or p[il] in ('nan', ''):
                continue
            sec = p[0][:8]
            if sec == last:
                continue
            try:
                la, lo, h = float(p[il]), float(p[io]), float(p[ih])
            except ValueError:
                continue
            if h > MAX_HACC_M or la == 0:
                continue
            last = sec
            pts.append([round(la, 6), round(lo, 6)])
    return pts


def summarize(pts):
    if len(pts) < 60:
        return None
    la = [p[0] for p in pts]; lo = [p[1] for p in pts]
    if max(la) - min(la) < 0.002 and max(lo) - min(lo) < 0.002:
        return None  # did not move: bench test
    d = sum(dist_m(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
    if d / 1609.34 < MIN_MI:
        return None
    # Track every 100 m, ends trimmed.
    track, acc, run = [], 0.0, 0.0
    for i in range(1, len(pts)):
        s = dist_m(pts[i - 1], pts[i]); run += s; acc += s
        if TRIM_M <= run <= d - TRIM_M and acc >= 100:
            track.append([round(pts[i][0], 5), round(pts[i][1], 5)]); acc = 0.0
    return {'mi': round(d / 1609.34, 2), 'start': pts[0], 'lat': sum(la) / len(la), 'lon': sum(lo) / len(lo), 'track': track}


def main():
    root = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else '~/Documents/MTB_DAQ')
    files = sorted(set(glob.glob(os.path.join(root, '**', '*.csv'), recursive=True)))
    try:
        cache = json.load(open(CACHE))
    except Exception:
        cache = {}
    rides = []
    for f in files:
        st = os.stat(f)
        key = os.path.relpath(f, root) + '|%d|%d' % (st.st_size, int(st.st_mtime))
        if key not in cache:
            base = os.path.basename(f)
            if base.upper().startswith(('CONFIG', 'EVENTLOG')):
                cache[key] = None
            else:
                print('reading', os.path.relpath(f, root), file=sys.stderr)
                cache[key] = summarize(read_track(f))
        s = cache[key]
        if s:
            rel = os.path.relpath(f, root)
            folder = os.path.basename(os.path.dirname(rel)) if os.path.dirname(rel) else ''
            date = os.path.basename(f)[:8]
            rides.append(dict(s, folder=folder if folder.lower() not in ('archive', 'archived_data', 'daq_recordings') else '',
                              date=date[:4] + '-' + date[4:6] + '-' + date[6:8] if date.isdigit() else None))
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    json.dump(cache, open(CACHE, 'w'))

    # Group by start point.
    areas = []
    for r in sorted(rides, key=lambda r: r['date'] or ''):
        for a in areas:
            if dist_m(a['rides'][0]['start'], r['start']) <= AREA_KM * 1000:
                a['rides'].append(r); break
        else:
            areas.append({'rides': [r]})
    try:
        old = {a['id']: a for a in json.load(open(OUT)).get('areas', [])}
    except Exception:
        old = {}
    out = []
    for a in areas:
        rs = a['rides']
        lat = sum(r['lat'] for r in rs) / len(rs); lon = sum(r['lon'] for r in rs) / len(rs)
        aid = '%.3f,%.3f' % (rs[0]['start'][0], rs[0]['start'][1])
        longest = max(rs, key=lambda r: r['mi'])
        miles = sorted(r['mi'] for r in rs)
        folders = [r['folder'] for r in rs if r['folder']]
        e = {'id': aid, 'name': max(set(folders), key=folders.count) if folders else 'Ride area %.3f, %.3f' % (lat, lon),
             'rating': None, 'notes': '', 'lat': round(lat, 5), 'lon': round(lon, 5), 'rides': len(rs),
             'last': max(r['date'] or '' for r in rs) or None, 'typicalMi': miles[len(miles) // 2], 'longestMi': longest['mi'],
             'track': longest['track']}
        if aid in old:  # keep what you typed
            for k in ('name', 'rating', 'notes'):
                if old[aid].get(k) not in (None, ''):
                    e[k] = old[aid][k]
        out.append(e)
    json.dump({'_about': 'Your ride areas from MTB_DAQ recordings. Edit name, rating (0 white, 1 green, 2 blue, 3 black, 4 double black) '
                         'and notes; they are kept when scripts/my_rides.py runs again. Not in Git (.gitignore).',
               'built': __import__('datetime').date.today().isoformat(), 'areas': out}, open(OUT, 'w'), indent=1)
    print('%d rides in %d areas -> %s' % (len(rides), len(out), os.path.normpath(OUT)), file=sys.stderr)


if __name__ == '__main__':
    main()
