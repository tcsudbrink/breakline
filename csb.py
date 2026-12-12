"""Volunteer boat sonar (NOAA's Crowdsourced Bathymetry, IHO DCDB) -> depth cells for the 3-D bottom and chart shading.

NOAA publishes it only as raw soundings: one CSV per boat per day, ~200 MB a day, on the public AWS bucket
noaa-dcdb-bathymetry-pds (csb/csv/YYYY/MM/DD/*.csv: UNIQUE_ID,FILE_UUID,LON,LAT,DEPTH,TIME,PLATFORM_NAME,PROVIDER).
Depths are metres below the boat's transducer, not corrected for tide; good to about a metre, which is plenty for
filling the holes between survey soundings offshore.

  python csb.py part 2024-06 parts/      one month -> parts/2024-06.parquet (median depth and count per cell)
  python csb.py merge parts/ site_csb    all months -> site_csb/csb/<YYYYMMDD>/<lat>_<lon>.gz + site_csb/index.json
                                         (dated, so a monthly rebuild never fights the year-long tile cache)

Cells are 0.001 deg (~110 m north-south). Only the Americas and the Pacific islands (-45 to 62 N, -180 to -30 E).
A tile is one 1 x 1 deg square, gzipped little-endian records: uint16 row (0-999, from its south edge),
uint16 col (0-999, from its west edge), uint16 depth in decimetres, uint8 soundings (capped at 255) = 7 bytes.
"""
import gzip, json, os, sys, time
from datetime import datetime, timezone

import duckdb
import numpy as np

BUCKET = 's3://noaa-dcdb-bathymetry-pds/csb/csv'
COLS = "{'UNIQUE_ID':'VARCHAR','FILE_UUID':'VARCHAR','LON':'DOUBLE','LAT':'DOUBLE','DEPTH':'DOUBLE','TIME':'VARCHAR','PLATFORM_NAME':'VARCHAR','PROVIDER':'VARCHAR'}"
BOX = 'LAT BETWEEN -45 AND 62 AND LON BETWEEN -180 AND -30'
VER = datetime.now(timezone.utc).strftime('%Y%m%d')
MIN_N = 3          # a cell needs this many soundings (from any boats) to be used


def con():
    c = duckdb.connect()
    c.sql("INSTALL httpfs; LOAD httpfs; SET s3_region='us-east-1'; SET threads=8;")
    return c


def part(month, out):
    os.makedirs(out, exist_ok=True)
    y, m = month.split('-')
    dst = os.path.join(out, f'{month}.parquet')
    t = time.time()
    c = con()
    # one boat's file can have a run of junk (0 m in a marina, a wild spike): the per-cell median shrugs those off
    q = f"""COPY (
      SELECT floor(LAT * 1000)::INTEGER AS la, floor(LON * 1000)::INTEGER AS lo, median(DEPTH)::FLOAT AS d, count(*)::INTEGER AS n
      FROM read_csv('{BUCKET}/{y}/{m}/*/*.csv', header=true, columns={COLS}, ignore_errors=true, union_by_name=false)
      WHERE DEPTH BETWEEN 0.5 AND 6000 AND {BOX}
      GROUP BY 1, 2) TO '{dst}' (FORMAT parquet)"""
    try:
        c.sql(q)
    except duckdb.IOException as e:      # a month with no files (the first months of 2017)
        if 'No files found' not in str(e):
            raise
        print(f'{month}: no files')
        return
    n = c.sql(f"SELECT count(*), sum(n) FROM '{dst}'").fetchone()
    print(f'{month}: {n[0]:,} cells from {n[1]:,} soundings in {time.time() - t:.0f} s')


def merge(parts, out):
    c = con()
    src = os.path.join(parts, '**', '*.parquet').replace('\\', '/')
    # months are combined weighted by their soundings: a route run every week outweighs one pass
    rows = c.sql(f"""SELECT la, lo, (sum(d * n) / sum(n))::FLOAT AS d, sum(n)::BIGINT AS n FROM '{src}'
                     GROUP BY 1, 2 HAVING sum(n) >= {MIN_N}""").fetchnumpy()
    la, lo, d, n = rows['la'], rows['lo'], rows['d'], rows['n']
    print(f'{len(la):,} cells with {MIN_N}+ soundings')
    tla, tlo = np.floor_divide(la, 1000), np.floor_divide(lo, 1000)
    key = (tla.astype(np.int64) + 90) * 1000 + (tlo + 180)
    order = np.lexsort((lo, la, key))
    la, lo, d, n, tla, tlo, key = (a[order] for a in (la, lo, d, n, tla, tlo, key))
    edges = np.flatnonzero(np.diff(key)) + 1
    base = os.path.join(out, 'csb', VER)
    os.makedirs(base, exist_ok=True)
    tiles = {}
    for s, e in zip(np.r_[0, edges], np.r_[edges, len(key)]):
        a, b = int(tla[s]), int(tlo[s])
        rec = np.zeros(e - s, dtype=[('r', '<u2'), ('c', '<u2'), ('d', '<u2'), ('n', 'u1')])
        rec['r'] = la[s:e] - a * 1000
        rec['c'] = lo[s:e] - b * 1000
        rec['d'] = np.clip(np.round(d[s:e] * 10), 1, 65535)
        rec['n'] = np.minimum(n[s:e], 255)
        name = f'{a}_{b}'
        with open(os.path.join(base, f'{name}.gz'), 'wb') as f:
            f.write(gzip.compress(rec.tobytes(), 9, mtime=0))
        tiles[name] = int(e - s)
    idx = {'layers': {}, 'csb': {'ver': VER, 'built': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                                 'cell': 0.001, 'min_n': MIN_N, 'tiles': tiles}}
    with open(os.path.join(out, 'index.json'), 'w') as f:
        json.dump(idx, f, separators=(',', ':'))
    print(f'{len(tiles)} tiles written to {base}')


if __name__ == '__main__':
    if sys.argv[1] == 'part':
        part(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == 'merge':
        merge(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == 'months':     # the matrix for the workflow: every month from 2017-01 to last month
        now = datetime.now(timezone.utc)
        ms = [f'{y}-{m:02d}' for y in range(2017, now.year + 1) for m in range(1, 13) if (y, m) < (now.year, now.month)]
        print(json.dumps(ms))
