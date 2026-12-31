"""Draws the Mallet icon. Run: python draw.py, then node render.mjs"""
import math, pathlib
here = pathlib.Path(__file__).parent
C, S = math.cos(math.radians(30)), 0.5
flat = lambda p: ((p[0] - p[1]) * C, (p[0] + p[1]) * S - p[2])
def box(a, b, cols):
    (x0, y0, z0), (x1, y1, z1) = a, b
    return [([flat(q) for q in l], c) for l, c in zip((
        [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)],
        [(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)],
        [(x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)]), cols)]
def icon(small):
    h = .95 if small else .8                       # a thicker handle survives at 16 pixels
    faces = box((-h, -h, -3.7), (h, h, .6), ('#ffffff', '#eceef2', '#a9aeb9')) + box((-2.75, -1.6, .6), (2.75, 1.6, 3.4), ('#ffa883', '#ff7b4a', '#c9481c'))
    pts = [p for f, _ in faces for p in f]; xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    room = 432 if small else 384
    k = min(room / (max(xs) - min(xs)), room / (max(ys) - min(ys))); ox, oy = 256 - k * (max(xs) + min(xs)) / 2, 256 - k * (max(ys) + min(ys)) / 2
    s = '<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#4a4e58"/><stop offset="1" stop-color="#33363d"/></linearGradient></defs>'
    s += f'<rect x="{0 if small else 12}" y="{0 if small else 12}" width="{512 if small else 488}" height="{512 if small else 488}" rx="{96 if small else 108}" fill="url(#g)"/>'
    for f, c in faces: s += f'<polygon points="{" ".join(f"{x*k+ox:.1f},{y*k+oy:.1f}" for x, y in f)}" fill="{c}" stroke="{c}" stroke-width="2" stroke-linejoin="round"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">{s}</svg>'
(here / 'mallet.svg').write_text(icon(False)); (here / 'mallet-small.svg').write_text(icon(True))
