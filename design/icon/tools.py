"""Draws the icons of the compile tools. Run: python tools.py, then node render.mjs"""
import pathlib
from draw import box, flat
here = pathlib.Path(__file__).parent
WHITE, ORANGE = ('#ffffff', '#eceef2', '#a9aeb9'), ('#ffa883', '#ff7b4a', '#c9481c')  # as in Mallet's own icon

def tile(small, body, pts):
    """Puts shapes given in their own units in the middle of the dark tile."""
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]; room = 432 if small else 372
    k = min(room / (max(xs) - min(xs)), room / (max(ys) - min(ys))); ox, oy = 256 - k * (max(xs) + min(xs)) / 2, 256 - k * (max(ys) + min(ys)) / 2
    at = lambda p: (p[0] * k + ox, p[1] * k + oy); e = 0 if small else 12
    s = '<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#4a4e58"/><stop offset="1" stop-color="#33363d"/></linearGradient><linearGradient id="l" x2="0" y2="1"><stop stop-color="#ff7b4a" stop-opacity=".85"/><stop offset="1" stop-color="#ff7b4a" stop-opacity=".25"/></linearGradient></defs>'
    s += f'<rect x="{e}" y="{e}" width="{512 - 2*e}" height="{512 - 2*e}" rx="{96 if small else 108}" fill="url(#g)"/>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">{s}{body(at, k)}</svg>'
def solid(faces):
    return lambda at: ''.join('<polygon points="%s" fill="%s" %s/>' % (' '.join('%.1f,%.1f' % at(p) for p in f), c, '' if c.startswith('url') else f'stroke="{c}" stroke-width="2" stroke-linejoin="round"') for f, c in faces)
def shapes(small, faces): return tile(small, lambda at, k: solid(faces)(at), [p for f, _ in faces for p in f])

def mbsp(small):  # blocks that make a room
    g = .06 if small else .09
    b = lambda x, y, z, c: box((x + g, y + g, z), (x + 1 - g, y + 1 - g, z + 1 - 2 * g), c)
    return shapes(small, b(0, 0, 0, WHITE) + b(0, 0, 1, ORANGE) + b(1, 0, 0, ORANGE) + b(0, 1, 0, WHITE))
def mvis(small):  # an eye with a block for its iris
    def body(at, k):
        p = lambda x, y: '%.1f,%.1f' % at((x, y)); r = .66 if small else .62
        lid = f'<path d="M{p(-2.6, 0)}Q{p(0, -3.5)} {p(2.6, 0)}Q{p(0, 3.5)} {p(-2.6, 0)}Z" fill="#ffffff" stroke="#ffffff" stroke-width="{.24*k:.1f}" stroke-linejoin="round"/>'
        return lid + solid(box((-r, -r, -r), (r, r, r), ORANGE))(at)
    return tile(small, body, [(-2.72, -1.8), (2.72, 1.8)])
def mray(small):  # a lamp, and the light it throws on the floor
    h, w = 3.1, 1.6 if small else 1.75
    floor = [([flat(p) for p in [(-w, -w, 0), (w, -w, 0), (w, w, 0), (-w, w, 0)]], '#ffa883')]
    a = .8; beam = [([flat((-a, a, h)), flat((a, -a, h)), flat((w, -w, 0)), flat((w, w, 0)), flat((-w, w, 0))], 'url(#l)')]
    return shapes(small, floor + beam + box((-a, -a, h), (a, a, h + .75), WHITE))
for n, f in (('mbsp', mbsp), ('mvis', mvis), ('mray', mray)):
    for small in (False, True): (here / f'{n}{"-small" if small else ""}.svg').write_text(f(small))
