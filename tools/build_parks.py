"""Build app/src/main/assets/parks.json: simplified park boundaries for offline park detection.

Sources (official open data):
  - National parks and reserves: Natural Resources Canada, Canada Lands (CLSS) ArcGIS service
  - Alberta parks and protected areas: Government of Alberta ArcGIS service
  - BC parks, ecological reserves and protected areas: BC Geographic Warehouse WFS
Run by .github/workflows/parks.yml. A source that fails keeps its previous entries.
"""
import json, os, sys, time, urllib.parse, urllib.request
from shapely.geometry import shape, mapping
from shapely.validation import make_valid

OUT = 'app/src/main/assets/parks.json'
UA = 'TrailPlanner-build/1.0 (github.com/sleepovr/trail-planner)'
TOL = 0.0003  # degrees, about 20-30 m: plenty for "which park is this route in"

def get(url, params=None, tries=4):
    if params: url += '?' + urllib.parse.urlencode(params)
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception as e:
            last = e; print('  retry', i + 1, 'after', e, flush=True); time.sleep(10 * (i + 1))
    raise last

def arcgis(base, fields):
    feats, off = [], 0
    while True:
        j = get(base + '/query', {'where': '1=1', 'outFields': fields, 'f': 'geojson', 'outSR': 4326,
                                  'returnGeometry': 'true', 'maxAllowableOffset': TOL, 'geometryPrecision': 5,
                                  'resultOffset': off, 'resultRecordCount': 200})
        fs = j.get('features', [])
        feats += fs; off += len(fs)
        print('  got', len(feats), flush=True)
        if not fs or not (j.get('exceededTransferLimit') or j.get('properties', {}).get('exceededTransferLimit')):
            break
    return feats

def pick(props, *cands):
    keys = {k.upper(): k for k in props}
    for c in cands:
        if c.upper() in keys and props[keys[c.upper()]]: return str(props[keys[c.upper()]]).strip()
    for k, v in props.items():
        if any(c in k.upper() for c in ('NAME',)) and isinstance(v, str) and v.strip(): return v.strip()
    return ''

def pack(geom):
    g = shape(geom)
    if not g.is_valid: g = make_valid(g)
    g = g.simplify(TOL, preserve_topology=True)
    if g.is_empty: return None, None
    polys = []
    for p in (getattr(g, 'geoms', None) or [g]):
        if p.geom_type != 'Polygon': continue
        rings = [p.exterior] + list(p.interiors)
        polys.append([[[round(x, 4), round(y, 4)] for x, y in r.coords] for r in rings])
    if not polys: return None, None
    return polys, [round(v, 4) for v in g.bounds]

def build(kind, feats, namefn, typefn=lambda p: ''):
    out = []
    for f in feats:
        props = f.get('properties') or {}
        name = namefn(props)
        if not name or not f.get('geometry'): continue
        polys, bbox = pack(f['geometry'])
        if polys: out.append({'n': name, 'k': kind, 't': typefn(props), 'b': bbox, 'g': polys})
    print(kind, len(out), 'areas', flush=True)
    return out

old = {}
if os.path.exists(OUT):
    for e in json.load(open(OUT)).get('parks', []): old.setdefault(e['k'], []).append(e)

parks, srcs = [], {}
def source(kind, fn):
    try:
        res = fn(); parks.extend(res); srcs[kind] = time.strftime('%Y-%m-%d')
    except Exception as e:
        print('SOURCE FAILED', kind, e, flush=True)
        parks.extend(old.get(kind, [])); srcs[kind] = 'kept previous'

source('np', lambda: build('np', arcgis(
    'https://proxyinternet.nrcan-rncan.gc.ca/arcgis/rest/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/1',
    'adminAreaNameEng,adminAreaNameFra'), lambda p: pick(p, 'adminAreaNameEng', 'adminAreaNameFra')))

def ab_feats():
    fs = arcgis('https://geospatial.alberta.ca/titan/rest/services/boundary/parks_protected_areas_alberta/MapServer/0', '*')
    if fs: print('  Alberta fields:', list((fs[0].get('properties') or {}).keys()), flush=True)
    return fs
def ab_type(p):
    for k, v in p.items():
        if any(c in k.upper() for c in ('TYPE', 'DESIG', 'CLASS')) and isinstance(v, str): return v
    return ''
source('ab', lambda: [e for e in build('ab', ab_feats(), lambda p: pick(p, 'PARK_NAME', 'NAME', 'SITE_NAME', 'PROTECTED_AREA_NAME'), ab_type)
                      if 'NATIONAL PARK' not in e['n'].upper()])

def bc_feats():
    j = get('https://openmaps.gov.bc.ca/geo/pub/wfs', {'service': 'WFS', 'version': '2.0.0', 'request': 'GetFeature',
            'typeNames': 'pub:WHSE_TANTALIS.TA_PARK_ECORES_PA_SVW', 'outputFormat': 'application/json', 'srsName': 'EPSG:4326',
            'propertyName': 'PROTECTED_LANDS_NAME,PROTECTED_LANDS_DESIGNATION,SHAPE'})
    return j.get('features', [])
source('bc', lambda: build('bc', bc_feats(), lambda p: pick(p, 'PROTECTED_LANDS_NAME'), lambda p: str(p.get('PROTECTED_LANDS_DESIGNATION') or '')))

if len(parks) < 50:
    print('Too few parks, not writing', len(parks)); sys.exit(1)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({'built': time.strftime('%Y-%m-%d'), 'sources': srcs, 'parks': parks}, open(OUT, 'w'), separators=(',', ':'))
print('wrote', OUT, len(parks), 'areas,', os.path.getsize(OUT) // 1024, 'KB', srcs)
