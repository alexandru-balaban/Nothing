"""Extract an observed Zürich day from two official CC0 City of Zürich datasets.

Usage: python tools/prepare-traffic.py /tmp/cst_drive_ways.json [2026-11-17]
Requires requests, shapely, pyproj, numpy. Same highway snapshot as prepare-network.py.
"""
import json
import math
import re
import sys
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import requests
from pyproj import Transformer
from shapely.geometry import LineString
from shapely.ops import substring

site=Path(__file__).resolve().parents[1]
day=date.fromisoformat(sys.argv[2]) if len(sys.argv)>2 else date(2026,11,17)
next_day=day+timedelta(days=1)
base="https://data.stadt-zuerich.ch"
portal=base+"/dataset/"
miv_slug="sid_dav_verkehrszaehlung_miv_od2031"
class_slug="ugz_verkehrsdaten_stundenwerte_rosengartenbruecke"
def records(slug,field):
    catalog=requests.get(base+'/api/3/action/package_show',params={'id':slug},timeout=30).json()['result']
    resource=next(r for r in catalog['resources'] if f'{day.year}.csv' in r['name'])
    resource_id=resource['id']
    sql=f"""SELECT * FROM "{resource_id}" WHERE "{field}" >= '{day}' AND "{field}" < '{next_day}' LIMIT 10000"""
    response=requests.get(base+'/api/3/action/datastore_search_sql',params={'sql':sql},timeout=50)
    response.raise_for_status()
    rows=response.json()['result']['records']
    assert 0<len(rows)<10000,'No records or data truncated'
    return rows,resource['url']
miv, miv_file=records(miv_slug,'MessungDatZeit')
classified, class_file=records(class_slug,'Datum')
# The class resource uses UTC+1 year-round; use a winter date to preserve
# direct hour alignment with local DAV data without daylight-saving shifts.
from zoneinfo import ZoneInfo
from datetime import datetime
assert datetime(day.year,day.month,day.day,12,tzinfo=ZoneInfo('Europe/Zurich')).utcoffset()==timedelta(hours=1)
transform=Transformer.from_crs(2056,4326,always_xy=True)
scale=np.array([75330.,111170.])
def norm(s):
    return re.sub('[^a-z0-9]','',s.lower().replace('ä','a').replace('ö','o').replace('ü','u').replace('é','e'))
def key(s):
    return norm(s.split(' (')[0])
def road_item(w):
    xy=[np.array([g['lon'],g['lat']])*scale for g in w['geometry'] if g]
    return {'pts':np.asarray(xy),'nodes':w['nodes'],'tags':w['tags'],'id':w['id']}
by_name=defaultdict(list)
for w in json.loads(Path(sys.argv[1]).read_text())['elements']:
    t=w.get('tags',{})
    if t.get('highway') in {'service','cycleway'} or not t.get('name') or None in w['geometry']:continue
    if len(w['nodes'])<2:continue
    by_name[key(t['name'])].append(road_item(w))
directions=defaultdict(list)
for r in miv: directions[r['MSID']].append(r)
stations={}; corridors=[];seen=[]
center=np.array([8.539,47.377])*scale
destinations={'Oerlikon':[8.545,47.411],'Höngg':[8.497,47.401],'Altstetten':[8.484,47.392],'Affoltern':[8.511,47.423],
              'Bucheggplatz':[8.537,47.399],'Hardplatz':[8.512,47.381],'Hardbrücke':[8.516,47.386],
              'Bahnhof':[8.540,47.378],'See':[8.548,47.361],'Heimplatz':[8.548,47.371],
              'Escher Wyss Platz':[8.523,47.391],'Limmatplatz':[8.531,47.384],'Nord':[8.54,47.45]}
def candidate_names(s):
    original=key(s)
    names=[original]
    if '(' in s:names.append(key(s.split('(')[1].rstrip(')')).replace('strassse','strasse'))
    return [v for n in names for v in by_name.get(n,[])]
def trace(station,roads):
    # Build a continuous section of the observed station's named OSM road.
    point=np.array([station['lon'],station['lat']])*scale
    from shapely.geometry import Point
    mark=Point(point)
    lines=[LineString(w['pts']) for w in roads]
    ix=min(range(len(roads)),key=lambda i:lines[i].distance(mark))
    if lines[ix].distance(mark)>140:return None
    source=roads[ix];used={source['id']};coords=source['pts'].tolist();ids=list(source['nodes'])
    def extend(which):
        # Join same-name ways by shared OSM endpoints, preferring straight travel.
        for _ in range(80):
            end=ids[-1] if which==1 else ids[0]
            direct=np.array(coords[-1])-coords[-2] if which==1 else np.array(coords[0])-coords[1]
            options=[]
            for w in roads:
                if w['id'] in used:continue
                if w['nodes'][0]==end: points=w['pts'];ns=w['nodes']
                elif w['nodes'][-1]==end:points=w['pts'][::-1];ns=w['nodes'][::-1]
                else:continue
                heading=points[1]-points[0]
                score=np.dot(direct,heading)/max(.01,np.linalg.norm(direct)*np.linalg.norm(heading))
                if score>-.2:options.append((score,w,points,ns))
            if not options:break
            _,w,pts,ns=max(options,key=lambda x:x[0]); used.add(w['id'])
            if which==1: coords.extend(pts[1:].tolist());ids.extend(ns[1:])
            else: coords[:0]=pts[:0:-1].tolist();ids[:0]=ns[:0:-1]
            if LineString(coords).length>1400:break
    extend(1);extend(-1)
    line=LineString(coords)
    at=line.project(mark)
    part=substring(line,max(0,at-360),min(line.length,at+360))
    if part.length<60:return None
    return source, np.array(part.simplify(2.0).coords),float(part.length)
for msid,rows in sorted(directions.items()):
    if len(rows)!=24 or len({r['MessungDatZeit'] for r in rows})!=24 or any(r['AnzFahrzeugeStatus']!='Gemessen' for r in rows):continue
    rows.sort(key=lambda r:r['MessungDatZeit']);r=rows[0]
    hourly=[int(t['AnzFahrzeuge']) for t in rows]
    if min(hourly)<0: continue
    lon,lat=transform.transform(float(r['EKoord']),float(r['NKoord']))
    st=stations.setdefault(r['ZSID'],dict(id=r['ZSID'],name=r['ZSName'],lon=round(lon,6),lat=round(lat,6),series=[0]*24,directions=[]))
    st['directions'].append({'id':msid,'label':r['Richtung'],'series':hourly})
    st['series']=[a+b for a,b in zip(st['series'],hourly)]
    roads=candidate_names(r['Achse'])
    track=trace({'lon':lon,'lat':lat},roads) if roads else None
    if not track:continue
    road,pts,length=track
    direction=r['Richtung']; loc=np.array([lon,lat])*scale
    goal=None
    if direction=='einwärts':goal=center
    elif direction=='auswärts':goal=2*loc-center
    elif direction in destinations:goal=np.array(destinations[direction])*scale
    elif by_name.get(key(direction)):
        goal=np.mean(np.vstack([q['pts'] for q in by_name[key(direction)]]),axis=0)
    heading='modeled from detector direction'
    if goal is None:
        # Ensure opposite detector streams have opposite visual directions.
        if len(st['directions'])%2==0:pts=pts[::-1]
        heading='illustrative, paired opposing streams'
    elif np.dot(pts[-1]-pts[0],goal-loc)<0:pts=pts[::-1]
    corridors.append({'id':msid,'stationId':st['id'],'name':r['Achse'],'directionLabel':direction,
                      'path':np.round(pts/scale,6).tolist(),'series':hourly,'km':round(length/1000,4),
                      'headingMethod':heading,'osmWayId':road['id']})
class_series=[dict(car=0,van=0,truck=0,bus=0,other=0) for h in range(24)]
counts_by_direction={}
for r in classified:
    assert r['Intervall']=='h1' and r['Anzahl'] not in {'',None}
    tup=(r['Datum'],r['Richtung'],r['Spur'],r['Klasse.ID'])
    if tup in counts_by_direction:raise ValueError('Duplicate detector classification')
    counts_by_direction[tup]=1
    h=int(r['Datum'][11:13]); c=int(r['Klasse.ID']);n=int(r['Anzahl'])
    category='car' if c in (3,4) else 'van' if c in (5,6,7) else 'truck' if c in (8,9,10) else 'bus' if c in (1,11) else 'other'
    class_series[h][category]+=n
assert len(classified)==7*12*24
stations=list(stations.values())
for s in stations:assert all(v>=0 for v in s['series'])
totals=[sum(s['series'][i] for s in stations) for i in range(24)]
document={'date':str(day),'timezone':'Europe/Zurich','stations':stations,'corridors':corridors,'classSeries':class_series,
          'series':totals,'observedDirections':sum(len(s['directions']) for s in stations),
          'rawSites':len(set(r['ZSID'] for r in miv)),'renderedSites':len(set(c['stationId'] for c in corridors)),
          'classSite':'Rosengartenbrücke','classStatus':sorted(set(r['Status'] for r in classified)),
          'sourceCity':portal+miv_slug,'sourceClasses':portal+class_slug,'sources':[miv_file,class_file],
          'license':'City of Zürich CC0. OpenStreetMap contributors, ODbL for road geometry.',
          'measurement':'Directional vehicle passages in each local clock hour; a vehicle crossing multiple sites can be counted more than once. Only detector streams measured for all 24 hours are included.',
          'classMethod':'Hourly SWISS10 counts across seven lanes at Rosengartenbrücke. Passenger cars 3–4; vans 5–7; trucks 8–10; buses 1,11; other 0,2. Truck and van body classification cannot identify business purpose.',
          'animation':'Illustrative positions on short OSM sections matched by road name and proximity to counters. Class proportions outside Rosengarten use a proxy; vehicle paths, spacing, congestion response and speeds are modeled.'}
(site/'public/data/traffic.json').write_text(json.dumps(document,ensure_ascii=False,separators=(',',':')))
print(len(stations),document['observedDirections'],len(corridors),document['renderedSites'],totals, class_series[8])
