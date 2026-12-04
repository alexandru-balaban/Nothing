"""Extract federal planning polygons and a 300 m corridor/hub occupancy grid.

Usage: python tools/prepare-infrastructure.py [downloaded LV95 GeoPackage]
Requires the pyproj and shapely Python packages. Inputs are public FOT geodata.
"""
from pathlib import Path
import json
import math
import sqlite3
import sys
import tempfile
from urllib.request import urlretrieve
from shapely import from_wkb, contains_xy
from shapely.geometry import mapping
from shapely.ops import transform, unary_union
from pyproj import Transformer

SOURCE = 'https://data.geo.admin.ch/ch.bav.sachplan-unterirdischer-guetertransport_kraft/unterirdischer-guetertransport_kraft/sachplan-unterirdischer-guetertransport_kraft_2056.gpkg'
GPKG = Path(sys.argv[1]) if len(sys.argv)>1 else Path(tempfile.gettempdir())/'cst-sug-inforce-2056.gpkg'
if not GPKG.exists():
    urlretrieve(SOURCE,GPKG)
db=sqlite3.connect(GPKG)
rows=db.execute("select geom,PLM_NAME_D,PLM_TYPE_D,COOR_LE_D,VALID_FROM from sug_sp_unterirdischer_guetertransport_kraft_plmeasures_polygon where PLM_TYPE_D in ('Planungskorridor','Planungsperimeter (PP) Hub')")
project=Transformer.from_crs(2056,4326,always_xy=True).transform
features=[]
shapes=[]
for blob,name,kind,stage,date in rows:
    length=8+{0:0,1:32,2:48,3:48,4:64}[(blob[3]>>1)&7]
    s=transform(project,from_wkb(blob[length:]).simplify(16,preserve_topology=True))
    features.append({'type':'Feature','properties':{'name':name,'kind':kind,'stage':stage,'validFrom':date[:10]},'geometry':mapping(s)})
    shapes.append(s)
union=unary_union(shapes)
# Same local equirectangular metres as the browser. Fixed network area allows
# moving a candidate around the full western corridor as well as the city.
west,east=7.64,8.68
south,north=47.21,47.53
km_lon,km_lat,step=75.33,111.17,.3
nx=math.ceil((east-west)*km_lon/step)+1
ny=math.ceil((north-south)*km_lat/step)+1
xs=[west+x*step/km_lon for x in range(nx)]
tiles=[''.join('1' if flag else '0' for flag in contains_xy(union,xs,south+y*step/km_lat)) for y in range(ny)]
out={'type':'FeatureCollection','source':SOURCE,'sourceTitle':'Swiss Federal Office of Transport · in-force sectoral plan, 25 June 2025','features':features,'grid':{'west':west,'south':south,'stepKm':step,'nx':nx,'ny':ny,'rows':tiles}}
dest=Path(__file__).resolve().parents[1]/'public'/'data'/'planning-corridors.json'
dest.write_text(json.dumps(out,separators=(',',':'),ensure_ascii=False))
print(dest,len(features),nx,ny)
