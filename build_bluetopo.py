"""Index of NOAA BlueTopo tiles for the 3-D bottom view -> data/bluetopo.json
BlueTopo (NOAA National Bathymetric Source, public domain) is the best survey-built depth for US waters, 2 to 16 m cells, as
cloud-optimized GeoTIFFs the browser can read a piece at a time. This keeps one row per tile: name, file date, UTM zone,
cell size, and its lat/lon box in 0.001 degrees. If a tile has been re-issued since, the app looks up its new file name.
Run now and then:  python build_bluetopo.py"""
import json, os, re, sqlite3, struct, tempfile, urllib.request
B = "https://noaa-ocs-nationalbathymetry-pds.s3.amazonaws.com/"
x = urllib.request.urlopen(B + "?list-type=2&prefix=BlueTopo/_BlueTopo_Tile_Scheme/").read().decode()
key = sorted(re.findall(r"<Key>([^<]+\.gpkg)", x))[-1]
f = os.path.join(tempfile.gettempdir(), "bluetopo.gpkg"); urllib.request.urlretrieve(B + key, f)
c = sqlite3.connect(f); t = c.execute("select table_name from gpkg_contents").fetchone()[0]
rows = []
for geom, tile, link, res, utm in c.execute(f'select geom, tile, GeoTIFF_Link, Resolution, UTM from "{t}"'):
    m = link and re.search(r"_(\d{8})\.tiff$", link)
    if not m: continue
    w, e, s, n = struct.unpack(("<" if geom[3] & 1 else ">") + "4d", geom[8:40])
    rows.append([tile, int(m[1]), int(utm), int(res.rstrip("m")), *(round(v * 1000) for v in (w, s, e, n))])
rows.sort(key=lambda r: (r[4], r[5]))
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "bluetopo.json")
json.dump({"made": key.split("_")[-2], "rows": rows}, open(out, "w"), separators=(",", ":"))
print(len(rows), "tiles", os.path.getsize(out) // 1024, "KB")
