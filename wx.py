# Our own copy of NOAA's wind and seas forecast (v239), for the whole ocean, four runs a day.
#   python wx.py OUT [--force]
# Source: NOAA's public cloud copy of the models (s3://noaa-gfs-bdp-pds, made for bulk reading, not an ERDDAP server):
#   GFS 0.5 deg: wind, gusts, rain rate, sea-level pressure. GFS-Wave 0.25 deg: seas, period, direction, and the main swell.
# Only the fields we use are read, by byte range. Public domain data.
# Written: OUT/wx/<YYYYMMDDHH>/<z>/<x>/<y>.gz and OUT/index.json (uploaded as wx/index.json by upload_tiles.mjs).
# A tile at zoom z has cells every 0.5 * 2^z deg and covers 10 * 2^z deg from lon -180 / lat -90, plus one cell on every
# side (23 x 23), so one spot's forecast is always one file. int16, value * scale, -32768 = none, ordered variable, cell,
# time; each cell's times are delta-coded, then all low bytes, then all high bytes, gzip.
# Times: every 3 h from 24 h before the run to 168 h after it. Hours before the run come from the runs before it.
import argparse, gzip, json, math, os, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import numpy as np

S3 = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com'
PUBLIC = os.environ.get('GT_PUBLIC', 'https://breakline-tiles.tcsudbrink.workers.dev')
BACK, AHEAD, STEP, KEEP, MAXZ, SIDE = 24, 168, 3, 4, 3, 23
VARS = [  # name, file, field as it reads in the .idx, scale, unit
    ('u', 'atm', ':UGRD:10 m above ground:', 2, 'kt'), ('v', 'atm', ':VGRD:10 m above ground:', 2, 'kt'),
    ('gust', 'atm', ':GUST:surface:', 1, 'kt'), ('rain', 'atm', ':PRATE:surface:', 10, 'mm/h'), ('pres', 'atm', ':PRMSL:mean sea level:', 5, 'hPa'),
    ('hs', 'wave', ':HTSGW:surface:', 20, 'm'), ('tp', 'wave', ':PERPW:surface:', 2, 's'), ('dir', 'wave', ':DIRPW:surface:', 0.1, 'deg'),
    ('sh', 'wave', ':SWELL:1 in sequence:', 20, 'm'), ('sp', 'wave', ':SWPER:1 in sequence:', 2, 's'), ('sdir', 'wave', ':SWDIR:1 in sequence:', 0.1, 'deg')]
MISS = -32768

def get(url, rng=None, tries=5):
    for k in range(tries):
        try:
            r = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; weather-tiles)', **({'Range': f'bytes={rng[0]}-{rng[1]}'} if rng else {})})
            with urllib.request.urlopen(r, timeout=60) as f: return f.read()
        except Exception as e:
            if getattr(e, 'code', 0) == 404 or k == tries - 1: raise
            time.sleep(2 ** k)

def url(kind, run, fh):
    d, h = run.strftime('%Y%m%d'), run.strftime('%H')
    return f'{S3}/gfs.{d}/{h}/atmos/gfs.t{h}z.pgrb2.0p50.f{fh:03d}' if kind == 'atm' else f'{S3}/gfs.{d}/{h}/wave/gridded/gfswave.t{h}z.global.0p25.f{fh:03d}.grib2'

def there(kind, run, fh):
    try: return get(url(kind, run, fh) + '.idx', tries=2) is not None
    except Exception: return False

def newest():
    now = datetime.now(timezone.utc); r = now.replace(hour=now.hour // 6 * 6, minute=0, second=0, microsecond=0)
    for _ in range(6):
        if there('atm', r, AHEAD) and there('wave', r, AHEAD): return r
        r -= timedelta(hours=6)
    return None

LOCK = threading.Lock()                 # eccodes reads its tables once and is not safe to enter from two threads
def decode(b):
    with LOCK: return _decode(b)
def _decode(b):
    import eccodes as ec
    h = ec.codes_new_from_message(b)
    try:
        ni, nj = ec.codes_get(h, 'Ni'), ec.codes_get(h, 'Nj')
        assert ec.codes_get(h, 'jScansPositively') == 0 and ec.codes_get(h, 'iScansNegatively') == 0
        assert ec.codes_get(h, 'latitudeOfFirstGridPointInDegrees') == 90 and ec.codes_get(h, 'longitudeOfFirstGridPointInDegrees') == 0
        ec.codes_set(h, 'missingValue', 1e20)
        v = np.asarray(ec.codes_get_values(h), dtype=np.float32).reshape(nj, ni)
        v[v > 1e19] = np.nan
        return v[::-1]            # rows south to north, lon 0..360
    finally: ec.codes_release(h)

def half(v, circ=False):
    """0.25 deg waves onto the 0.5 deg grid: the mean of the sea cells within a quarter degree, so points by the beach keep their seas."""
    ny, nx = v.shape; out_n = np.zeros((ny // 2 + 1, nx // 2), np.float32); out_s = np.zeros_like(out_n); out_c = np.zeros_like(out_n)
    if circ: a, b = np.sin(np.radians(v)), np.cos(np.radians(v))
    for dj in (-1, 0, 1):
        jj = np.arange(0, ny, 2) + dj; ok = (jj >= 0) & (jj < ny); jj = np.clip(jj, 0, ny - 1)
        for di in (-1, 0, 1):
            ii = (np.arange(0, nx, 2) + di) % nx; w = (4 if dj == di == 0 else 2 if dj * di == 0 else 1) * ok[:, None]
            s = v[np.ix_(jj, ii)]; m = np.isfinite(s) * w; out_n += m
            if circ: out_s += np.nan_to_num(a[np.ix_(jj, ii)]) * m; out_c += np.nan_to_num(b[np.ix_(jj, ii)]) * m
            else: out_s += np.nan_to_num(s) * m
    with np.errstate(all='ignore'):
        r = np.degrees(np.arctan2(out_s, out_c)) % 360 if circ else out_s / out_n
    r[out_n == 0] = np.nan
    return r

CONV = {'u': 1.943844, 'v': 1.943844, 'gust': 1.943844, 'rain': 3600, 'pres': 0.01}
def step(run, t):
    """Every variable at time t, as {name: int16 (361, 720)}. Up to the run's start, from the run before (3 or 6 h ahead)."""
    r = run
    if t <= run:
        r = t.replace(hour=t.hour // 6 * 6)
        if r == t: r -= timedelta(hours=6)
    fh = int((t - r).total_seconds() // 3600); out = {}
    for kind in ('atm', 'wave'):
        u = url(kind, r, fh); lines = get(u + '.idx').decode().splitlines()
        at = [int(x.split(':')[1]) for x in lines]
        for name, k, field, scale, _ in VARS:
            if k != kind: continue
            hit = [i for i, x in enumerate(lines) if field in x and ' ave ' not in x and ' acc ' not in x]
            if not hit: raise RuntimeError(f'{field} is not in {u}')
            i = hit[0]; end = next((a for a in at[i + 1:] if a > at[i]), '')
            v = decode(get(u, (at[i], end - 1 if end else '')))
            if kind == 'wave': v = half(v, name in ('dir', 'sdir'))
            assert v.shape == (361, 720), (name, v.shape)
            v = np.roll(v, 360, axis=1) * CONV.get(name, 1)          # lon -180..179.5
            q = np.where(np.isfinite(v), np.round(np.nan_to_num(v) * scale), MISS).astype(np.int16)
            out[name] = q
    return out

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--force', action='store_true'); a = ap.parse_args()
    def done(built):
        if os.environ.get('GITHUB_OUTPUT'): open(os.environ['GITHUB_OUTPUT'], 'a').write(f'built={"true" if built else "false"}\n')
    try: idx = json.loads(get(f'{PUBLIC}/wx/index.json?t={int(time.time())}', tries=3))
    except Exception as e:
        if getattr(e, 'code', 0) != 404: print('could not read the published index:', e); 
        idx = {'layers': {'wx': {'days': {}}}}
    have = idx['layers']['wx']['days']
    run = newest()
    if run is None:
        print('::error::no complete NOAA run in the last 36 hours'); done(False); sys.exit(1)
    key = run.strftime('%Y%m%d%H'); print('newest complete run', key, '| have', sorted(have))
    if key in have and not a.force: done(False); return
    import eccodes                                                       # noqa: fail here, not in the threads
    ts = [run + timedelta(hours=h) for h in range(-BACK, AHEAD + 1, STEP)]
    with ThreadPoolExecutor(8) as ex: got = list(ex.map(lambda t: step(run, t), ts))
    cube = np.stack([np.stack([g[n] for g in got]) for n, *_ in VARS])    # var, time, lat, lon
    # a bad read must not go out: the sea must have wind and seas at every time
    land = cube[5, len(ts) // 2] == MISS
    for i, (n, *_r) in enumerate(VARS):
        miss = (cube[i] == MISS).mean(axis=(1, 2)); lo, hi = [float(x) / VARS[i][3] for x in np.percentile(cube[i][cube[i] != MISS], [0.1, 99.9])]
        print(f'{n:5} {lo:8.1f} to {hi:8.1f} {VARS[i][4]}, missing {miss.min():.2f}-{miss.max():.2f}')
        if miss.max() > (0.02 if VARS[i][1] == 'atm' else 0.75): raise SystemExit(f'::error::{n} has a hole ({miss.max():.2f} missing)')
    if not (2 < np.percentile(np.hypot(cube[0], cube[1]) / VARS[0][3], 50) < 30): raise SystemExit('::error::wind does not look right')
    nfiles = nbytes = 0
    for z in range(MAXZ + 1):
        k = 2 ** z; span = 20 * k                                          # half-degree cells across one tile
        for ty in range(math.ceil(360 / span)):
            for tx in range(math.ceil(720 / span)):
                jj = ty * span + (np.arange(SIDE) - 1) * k; ii = (tx * span + (np.arange(SIDE) - 1) * k) % 720; ok = (jj >= 0) & (jj <= 360)
                if land[np.ix_(np.clip(jj, 0, 360), ii)].all(): continue     # no sea in it
                c = cube[:, :, np.clip(jj, 0, 360)][:, :, :, ii].copy(); c[:, :, ~ok] = MISS
                c = c.transpose(0, 2, 3, 1)                                # var, lat, lon, time
                d = np.diff(c, axis=3, prepend=np.int16(0)).astype('<i2')       # wraps, and so does the reader
                b = np.frombuffer(d.tobytes(), np.uint8).reshape(-1, 2).T.tobytes()
                p = os.path.join(a.out, 'wx', key, str(z), str(tx)); os.makedirs(p, exist_ok=True)
                zb = gzip.compress(b, 9, mtime=0); open(os.path.join(p, f'{ty}.gz'), 'wb').write(zb); nfiles += 1; nbytes += len(zb)
    print(f'{nfiles} tiles, {nbytes / 1e6:.1f} MB, {nbytes / nfiles / 1e3:.0f} kB each')
    have[key] = {'t0': int(ts[0].timestamp()), 'n': len(ts)}
    old = sorted(have)[:-KEEP]
    for x in old: have.pop(x)
    idx['v'] = 1; idx['step'] = STEP * 3600; idx['side'] = SIDE; idx['maxz'] = MAXZ; idx['vars'] = [[n, s] for n, _, _, s, _ in VARS]
    idx['layers']['wx']['expired'] = old
    json.dump(idx, open(os.path.join(a.out, 'index.json'), 'w')); done(True)

if __name__ == '__main__': main()
