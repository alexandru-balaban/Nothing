"""Prepare simplified OSM building footprints and heights for the Zürich city model."""
import requests,gzip,json,math,sys
from pathlib import Path
from shapely.geometry import Polygon
f=Path('/tmp/cst-zrh-buildings-osm.json')
if not f.exists():
 q='[out:json][timeout:90];area(3601682248)->.city;way["building"](area.city);out geom;'
 r=requests.get('https://overpass.osm.ch/api/interpreter',params={'data':q},timeout=115);r.raise_for_status();f.write_bytes(r.content)
data=json.loads(f.read_bytes())
print(len(data['elements']))
X,Y=8.53,47.386;SX=111320*math.cos(math.radians(Y));SY=111180
def uv(lon,lat):return (round((lon-X)*SX),round((Y-lat)*SY))
polys=[]
for b in data['elements']:
 tags=b['tags']
 if not b.get('geometry') or len(b['geometry'])<4 or tags.get('building') in ['garage','shed','greenhouse','carport','roof','hut','construction']:continue
 a=[uv(p['lon'],p['lat']) for p in b['geometry']]
 if a[-1]!=a[0]:continue
 p=Polygon(a)
 if p.area<36:continue
 p=p.simplify(1.15)
 if p.geom_type!='Polygon' or len(p.exterior.coords)<4:continue
 a=[[int(x),int(z)] for x,z in p.exterior.coords][:-1]
 try:
  height=float(str(tags.get('height') or '').replace('m','').strip())
 except ValueError:
  try:height=float(tags.get('building:levels',0))*3.2+1
  except ValueError:height=1
 if height<2:
  category=tags.get('building','yes')
  # heights of footprints without OSM height tags are illustrative and classified by use
  height= 8 if category in ['house','detached','semidetached_house','terrace'] else (14 if category in ['apartments','residential','commercial','retail'] else 10)
 polys.append([min(220,round(height)),a])
p=Path(__file__).resolve().parents[1] / 'public/data/map-structures.json.gz'
with gzip.open(p,'wt',compresslevel=8) as f:json.dump(polys,f,separators=(',',':'))
print('done',len(polys),p.stat().st_size)
