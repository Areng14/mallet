#include "common.hlsl"
// Light straight from lamps and glowing patches, or with SUN from suns: `count` of each point's lights a dispatch, three numbers for each set.
float3 reach(float3 p, float3 d, float far, uint skip) { return pass(p, d, far); }
#include "lamp.hlsl"
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  Run b = runs[own[i]]; Face f = faces[b.face]; Point q = points[i]; float3 p = q.pos + lift(f, q); bool bumped = b.sets > 1; uint o = b.out0 + (i - b.first) * b.stride, s;
  Bumps m = bumps(f, q.normal);
  // Added up in the same order however the work is cut, so that the answer never depends on the speed of the card.
  precise float3 sum[4]; for (s = 0; s < 4; s++) sum[s] = fresh || s >= b.sets ? 0 : float3(result[o + s * 3], result[o + s * 3 + 1], result[o + s * 3 + 2]);
  uint end = min(first + count, b.lights);
  for (uint j = first; j < end; j++) {
    uint at = list[b.light + j]; Light l = lights[at & 0x7fffffff]; float4 k; float3 hue = l.color;
#if SUN
    float3 d = -l.dir; k = float4(bend(dot(q.normal, d)), max(dot(m.a, d), 0.0), max(dot(m.b, d), 0.0), max(dot(m.c, d), 0.0));
    if (!(k.x > 0)) continue;
    uint n = l.spread > 0 ? suns : 1; float3 got = 0; bool wide = at < 0x80000000u;
    for (uint r = 0; r < n; r++) {
      float3 e = l.spread > 0 ? normalize(d + dirs[sun0 + r].xyz * l.spread) : d, c = day(p, e);
      if (any(c > 0) && past(l, wide, p, e)) got += c;
    }
    hue *= got / (float)n;
#else
    float3 v = l.pos - p; float d = length(v); float3 n = v / max(d, 1e-9);
    k = float4(bend(dot(q.normal, n)), max(dot(m.a, n), 0.0), max(dot(m.b, n), 0.0), max(dot(m.c, n), 0.0));
    if (!(k.x > 0)) continue;
    float g;
    if (l.kind == 0) g = max(0.0, -dot(n, l.dir)) / max(1.0, d * d);
    else { g = strength(l, d); if (l.kind == 2) g *= cone(l, -dot(n, l.dir)); }
#if BEAMS
    if (l.kind >= 16) { g *= max(0.0, -dot(n, l.dir)); hue *= beam(l, n, d, q.a); if (all(hue <= 0)) continue; }
#endif
    if (g == 0) continue;
    float3 part = seenOf(l, p, n, d, 0, g * max(max(k.x, k.y), max(k.z, k.w)) * max(hue.x, max(hue.y, hue.z))); if (all(part == 0)) continue;
    k *= g; hue *= part;
#endif
    sum[0] += hue * k.x; if (bumped) { sum[1] += hue * k.y; sum[2] += hue * k.z; sum[3] += hue * k.w; }
  }
  for (s = 0; s < b.sets; s++) { result[o + s * 3] = sum[s].x; result[o + s * 3 + 1] = sum[s].y; result[o + s * 3 + 2] = sum[s].z; }
  tally();
}
