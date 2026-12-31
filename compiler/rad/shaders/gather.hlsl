#include "common.hlsl"
// Light that has already landed on something, `count` rays a dispatch. The last set holds how many surfaces the rays met and how many there were.
float3 texel(uint first, uint w, uint h, int x, int y) { return light[first + (uint)clamp(y, 0, (int)h - 1) * w + (uint)clamp(x, 0, (int)w - 1)].xyz; }
float3 glowOf(uint t, float2 h) {
  Lit l = lit[tris[t].what]; float2 q = l.a.xy + l.a.zw * h.x + l.b.xy * h.y; uint first = asuint(l.c.y), size = asuint(l.c.z), w = size & 0xffff, g = size >> 16;
  float2 c = floor(q), f = q - c; int x = (int)c.x, y = (int)c.y;
  return lerp(lerp(texel(first, w, g, x, y), texel(first, w, g, x + 1, y), f.x), lerp(texel(first, w, g, x, y + 1), texel(first, w, g, x + 1, y + 1), f.x), f.y) * float3(l.b.zw, l.c.x);
}
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  Run b = runs[own[i]]; Face f = faces[b.face]; Point q = points[i]; float3 flat_ = lift(f, q), p = q.pos + flat_, n = q.normal; bool bumped = b.sets > 2; uint o = b.out0 + (i - b.first) * b.stride, s, last = b.sets - 1;
  Bumps m = bumps(f, n); float3 side = sideOf(n), up = cross(n, side);
  // Rays lie on an even lattice. Each point moves it by an amount of its own, by no more than one of its cells, so that errors of neighbours cancel out.
  uint me = b.place + (i - b.first) + seed, ax = spare0, ay = spare1; precise float ox = (float)(me * 3242174889u) * 2.3283064e-10, oy = (float)(me * 2447445414u) * 2.3283064e-10;
  precise float mx = ox * asfloat(spare2) + oy * asfloat(spare4), my = ox * asfloat(spare3) + oy * asfloat(spare5); uint r0 = asuint((int)mx), r1 = asuint((int)my); float mixed = bumped ? 0.5 : 1.0;
  precise float3 sum[4]; for (s = 0; s < 4; s++) sum[s] = fresh || s >= last ? 0 : float3(result[o + s * 3], result[o + s * 3 + 1], result[o + s * 3 + 2]);
  precise float seenSum = fresh ? 0 : result[o + last * 3], all_ = fresh ? 0 : result[o + last * 3 + 1];
  if (usable(n)) for (uint j = first; j < first + count; j++) {
    float x = (float)(j * ax + r0) * 2.3283064e-10, y = (float)(j * ay + r1) * 2.3283064e-10;
    float c = clamp(bumped && (j & 1) == 1 ? x : sqrt(x), 1e-4, 1.0), z = sqrt(1 - c * c), a = y * PI2;
    float3 d = side * (z * cos(a)) + up * (z * sin(a)) + n * c;
    float k = 1.0 / (mixed * c + (1 - mixed) * 0.5); all_ += c * k;
    if (dot(d, flat_) <= 1e-3) continue;
    // What stops the ray first, then every lit face it passes in front of up to there. Water and glass count and so does what is behind them. The point says how much an unlit face counts.
    float far = FAR; uint hit = 0xffffffff;
    { RAY; RayQuery<RAY_FLAG_FORCE_OPAQUE> w; w.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID | IS_SKY, rayOf(p, d, FAR)); if (w.Proceed()) w.Abort(); if (w.CommittedStatus() != COMMITTED_NOTHING) { far = w.CommittedRayT(); hit = w.CommittedInstanceID() + w.CommittedPrimitiveIndex(); } }
    float3 g = 0; float met = 0;
    { RAY; RayQuery<RAY_FLAG_CULL_BACK_FACING_TRIANGLES> w; w.TraceRayInline(OTHER, RAY_FLAG_NONE, 0xff, rayOf(p, d, far * 1.00001 + 0.05)); while (w.Proceed()) { uint t = w.CandidateInstanceID() + w.CandidatePrimitiveIndex(); g += glowOf(t, w.CandidateTriangleBarycentrics()); met += lit[tris[t].what].c.w > 0 ? q.b : 1.0; } }
#if PROPS
    if (hit != 0xffffffff) { Tri t = tris[hit]; if ((t.what & 3) == 3) { met += 1; if (dot(cross(t.u, t.v), d) < 0) g += light[glow + (t.what >> 2)].xyz * (float3(t.tint & 255, (t.tint >> 8) & 255, (t.tint >> 16) & 255) / 255.0); } }
#endif
    if (any(g > 0)) g *= veil(p, d, far);
    seenSum += met * c * k;
    sum[0] += g * (c * k);
    if (bumped) { sum[1] += g * (max(dot(m.a, d), 0.0) * k); sum[2] += g * (max(dot(m.b, d), 0.0) * k); sum[3] += g * (max(dot(m.c, d), 0.0) * k); }
  }
  for (s = 0; s < last; s++) { result[o + s * 3] = sum[s].x; result[o + s * 3 + 1] = sum[s].y; result[o + s * 3 + 2] = sum[s].z; }
  result[o + last * 3] = seenSum; result[o + last * 3 + 1] = all_; result[o + last * 3 + 2] = 0;
  tally();
}
