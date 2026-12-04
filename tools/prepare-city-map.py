"""Rebuild the offline city basemap from OpenFreeMap and Mapzen Terrarium tiles."""
import os,math,io,sys,requests,time,gzip,collections
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed
import json,mercantile as mt,mapbox_vector_tile as vt,numpy as np
from PIL import Image
from shapely.geometry import shape,box,LineString
from shapely import simplify
import contourpy
os.chdir(Path(__file__).resolve().parents[1])
cache_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('/tmp/cst-tiles')
cache_dir.mkdir(parents=True, exist_ok=True)
X=8.53;Y=47.386;SX=111320*math.cos(math.radians(Y));SY=111180
B=(8.37,47.298,8.625,47.47)
def uv(lon,lat): return [round((lon-X)*SX),round((Y-lat)*SY)]
url=requests.get('https://tiles.openfreemap.org/planet',timeout=15).json()['tiles'][0]
def read_tile(tile,terrain=False):
 x,y,z=tile
 f=cache_dir / (f'd{z}_{x}_{y}.png' if terrain else f'v{z}_{x}_{y}.pbf')
 if not f.exists():
  u=(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png' if terrain else url.format(x=x,y=y,z=z))
  for attempt in range(3):
   try:
    r=requests.get(u,timeout=22);r.raise_for_status(); f.write_bytes(r.content);break
   except Exception:
    if attempt==2: raise
 return tile, f.read_bytes()
data={'roads':[],'buildings':[],'water':[],'green':[],'contours':[], 'elevation':{}}
tiles=list(mt.tiles(*B,14))
td=list(mt.tiles(*B,12))
with ThreadPoolExecutor(12) as pool:
 for i,(tile,_) in enumerate(pool.map(read_tile,tiles)):
  if i%30==0: print('fetched',i,flush=True)
 for tile,_ in pool.map(lambda t:read_tile(t,True),td):pass
cache={}
for t in td:
 im=np.asarray(Image.open(io.BytesIO(read_tile(t,True)[1]))).astype(np.float32)
 cache[(t.x,t.y)]=im[:,:,0]*256+im[:,:,1]+im[:,:,2]/256-32768
def elevation(x,y):
 lon=X+x/SX;lat=Y-y/SY;w=(lon+180)/360*4096;v=(1-math.asinh(math.tan(math.radians(lat)))/math.pi)*.5*4096
 arr=cache.get((int(w),int(v)))
 if arr is None:return 405
 return float(arr[min(255,int((v%1)*256)),min(255,int((w%1)*256))])
mn=uv(B[0],B[3]);mx=uv(B[2],B[1]);sp=75
xs=np.arange(mn[0],mx[0]+sp,sp);ys=np.arange(mn[1],mx[1]+sp,sp)
dem=np.array([[round(elevation(x,y)) for x in xs] for y in ys])
data['elevation']={'x':mn[0],'z':mn[1],'step':sp,'nx':len(xs),'nz':len(ys),'heights':dem.ravel().tolist()}
cg=contourpy.contour_generator(x=xs,y=ys,z=dem)
for level in np.arange(410,1100,18):
 for l in cg.lines(level):
  sg=LineString(l).simplify(17)
  if sg.length>260:data['contours'].append([int(level),[[round(x),round(y)] for x,y in sg.coords]])
def splitgeoms(g):
 if g.geom_type in ['Polygon','LineString']:yield g
 elif hasattr(g,'geoms'):
  for p in g.geoms:yield from splitgeoms(p)

for i,t in enumerate(tiles):
 j=vt.decode(read_tile(t)[1],default_options={'y_coord_down':True})
 bbox=mt.bounds(t);n=2**t.z
 def ll(x,y):
  return [(t.x+x/4096)/n*360-180,math.degrees(math.atan(math.sinh(math.pi*(1-2*(t.y+y/4096)/n))))]
 def coords(c):return [uv(*ll(x,y)) for x,y,*_ in c]
 for lyr,group in [('transportation','roads'),('water','water'),('landcover','green'),('building','buildings')]:
  for f in j.get(lyr,{}).get('features',[]):
   p=f['properties'];c=p.get('class');sub=p.get('subclass')
   if group=='roads':
    if c not in ('motorway','trunk','primary','secondary','tertiary','minor','service','transit','rail','path'):continue
    if c=='path' and sub not in ('cycleway','pedestrian'):continue
   if group=='green' and c not in ('wood','grass','farmland'):continue
   g=shape(f['geometry'])
   if group=='roads' and 'LineString' not in g.geom_type:continue
   if g.bounds[0]<0 or g.bounds[1]<0 or g.bounds[2]>4096 or g.bounds[3]>4096:
    try:g=g.intersection(box(0,0,4096,4096))
    except:continue
   for obj in splitgeoms(g):
    if obj.is_empty:continue
    if group=='roads' and obj.geom_type=='LineString':
     simplified=obj.simplify(8)
     if simplified.length<12:continue
     line=coords(simplified.coords);data[group].append([c,line])
    elif obj.geom_type=='Polygon':
     if group=='buildings' and obj.area<150:continue
     o=obj.simplify(4 if group=='buildings' else 12)
     if o.geom_type!='Polygon' or len(o.exterior.coords)<4:continue
     ring=coords(o.exterior.coords)[:-1]
     if group=='buildings':
      data[group].append([int(p.get('render_height') or 5),ring])
     else: data[group].append([c,ring]+[coords(h.coords)[:-1] for h in o.interiors if len(h.coords)>3])
 if i%25==0:print('decoded',i,flush=True)
 print('',end='',flush=True)

data['source']={'vector':'OpenStreetMap contributors via OpenFreeMap / OpenMapTiles, 2026-11-22','vector_license':'ODbL 1.0','elevation':'Mapzen terrain tiles / AWS Open Data, SRTM','center':[X,Y],'metresPerDegree':[SX,SY]}
with gzip.open('public/data/map-city.json.gz','wt',compresslevel=8) as f:json.dump(data,f,separators=(',',':'))
print('done', {k:len(v) for k,v in data.items()}, flush=True)
