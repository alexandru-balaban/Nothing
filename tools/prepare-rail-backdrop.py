"""Build the offline, georeferenced context map used by the Zürich rail overview."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from io import BytesIO
import json
from math import asinh, floor, pi, radians, tan
from pathlib import Path
from urllib.request import urlopen

from PIL import Image, ImageOps

TARGET = Path(__file__).resolve().parents[1] / 'public' / 'data'
BOUNDS = [8.05, 47.18, 9.02, 47.58]
ZOOM = 12
WORLD = 256 * 2 ** ZOOM
LAYER = 'ch.swisstopo.swissimage'
URL = 'https://wmts.geo.admin.ch/1.0.0/' + LAYER + '/default/current/3857/'


def pixel(lon, lat):
    return (lon + 180) / 360 * WORLD, (1 - asinh(tan(radians(lat))) / pi) * WORLD / 2


def tile(pos):
    x, y = pos
    with urlopen(f'{URL}{ZOOM}/{x}/{y}.jpeg', timeout=45) as r:
        return pos, Image.open(BytesIO(r.read())).convert('RGB')


def main():
    west, south, east, north = BOUNDS
    x0, y0 = pixel(west, north)
    x1, y1 = pixel(east, south)
    tx, ty = floor(x0/256), floor(y0/256)
    nx, ny = floor(x1/256)-tx+1, floor(y1/256)-ty+1
    raw = Image.new('RGB', (256*nx, 256*ny))
    with ThreadPoolExecutor(max_workers=4) as pool:
        for (x, y), image in pool.map(tile, ((tx+i, ty+j) for i in range(nx) for j in range(ny))):
            raw.paste(image, ((x-tx)*256, (y-ty)*256))
    # Align directly with scene-terrain's local equirectangular metre grid.
    width, height = round(x1-x0), round(y1-y0)
    def row(v):
        lat = north + (south - north)*v/height
        return pixel(west, lat)[1] - ty*256
    mesh = []
    for top in range(0, height, 8):
        bottom = min(height, top+8)
        a, b = x0-tx*256, x1-tx*256
        mesh.append(((0,top,width,bottom),(a,row(top),a,row(bottom),b,row(bottom),b,row(top))))
    projected = raw.transform((width,height), Image.Transform.MESH, mesh, Image.Resampling.BILINEAR)
    # Reduce contrast behind the routes while retaining the aerial texture of streets and water.
    tone = ImageOps.colorize(ImageOps.grayscale(projected), black='#11232c', white='#8b9a9b')
    dark = Image.blend(tone, projected, .18)
    dark.save(TARGET/'rail-overview.webp', quality=88, method=6)
    meta = dict(bounds=BOUNDS, source='© swisstopo', layer=LAYER, zoom=ZOOM, url=URL,
                docs='https://docs.geo.admin.ch/visualize-data/wmts.html', retrieved=date.today().isoformat())
    (TARGET/'rail-overview.json').write_text(json.dumps(meta, indent=2)+'\n')

if __name__ == '__main__':
    main()
