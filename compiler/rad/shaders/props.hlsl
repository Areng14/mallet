#include "common.hlsl"
// Light on vertices of props. MODE 0: lamps, 1: suns, 2: the sky, 3: what the lit world gives back.
// Two points a vertex: its place and normal with `a` for a bump map and `b` for the way up, then the tangent with `a` for "ignore normals".
// A run's `face` is the number, plus one, of a prop that casts no shadow on itself; SKIP is for runs that have one.
struct Vertex { float3 pos, normal; Bumps m; bool bumped, loose; };
Vertex vertex(uint i) {
  Point a = points[i * 2], b = points[i * 2 + 1]; Vertex v; v.pos = a.pos; v.normal = a.normal; v.bumped = a.a > 0; v.loose = b.a > 0; v.m.a = v.m.b = v.m.c = 0;
  if (v.bumped) { Face f = (Face)0; f.normal = a.normal; f.s = b.pos; f.flip = a.b; v.m = bumps(f, a.normal); }
  return v;
}
/** How light from one way is shared by the three colours. They add up to three. */
float3 share(Vertex v, float3 d) {
  if (!v.bumped) return 1;
  float3 k = float3(bend(dot(v.m.a, d)), bend(dot(v.m.b, d)), bend(dot(v.m.c, d))); float s = k.x + k.y + k.z;
  return s > 1e-9 ? 3.0 * k / s : 0;
}
/** Whether nothing solid but the prop itself is in the way. */
bool open(float3 p, float3 d, float far, uint skip) {
  if (!(far > 0)) return true;
  RAY;
#if SKIP
  RayQuery<RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q; q.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID, rayOf(p, d, far));
  while (q.Proceed()) if (tris[q.CandidateInstanceID() + q.CandidatePrimitiveIndex()].owner != skip) q.CommitNonOpaqueTriangleHit();
#else
  RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q; q.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID, rayOf(p, d, far)); if (q.Proceed()) q.Abort();
#endif
  return q.CommittedStatus() == COMMITTED_NOTHING;
}
float3 reach(float3 p, float3 d, float far, uint skip) {
#if SKIP
  return open(p, d, far, skip) ? veil(p, d, far) : 0;
#else
  return pass(p, d, far);
#endif
}
/** The sun and the sky shine on props through anything see-through. */
bool sunny(float3 p, float3 d, uint skip) {
  RAY; RayQuery<RAY_FLAG_FORCE_OPAQUE> q; q.TraceRayInline(SKY, RAY_FLAG_NONE, 0xff, rayOf(p, d, FAR)); if (q.Proceed()) q.Abort();
  return q.CommittedStatus() != COMMITTED_NOTHING && open(p, d, q.CommittedRayT(), skip);
}
bool pastAll(Light l, bool wide, float3 p, float3 d, uint skip) {
  if (!wide) return true;
  for (uint c = 0, all_ = min((uint)l.linear_, 64u); c < all_; c++) { Light s = lights[(uint)l.constant + c]; if (!sunny(s.pos + p * s.spread, d, skip)) return false; }
  return true;
}
#if MODE == 0
#include "lamp.hlsl"
#endif
#if MODE == 3
#include "look.hlsl"
#endif
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  Run b = runs[own[i]]; Vertex v = vertex(i); uint o = b.out0 + (i - b.first) * b.stride, s;
  // Three colours, then the sun's share of each, or the sum of the cosines.
  precise float3 sum[3]; precise float more[3]; for (s = 0; s < 3; s++) sum[s] = fresh ? 0 : float3(result[o + s * 3], result[o + s * 3 + 1], result[o + s * 3 + 2]);
  for (s = 0; s < 3; s++) more[s] = fresh ? 0 : result[o + 9 + s];
#if MODE < 2
  uint end = min(first + count, b.lights);
  for (uint j = first; j < end; j++) {
    uint at = list[b.light + j]; Light l = lights[at & 0x7fffffff]; float3 d = -l.dir, hue = l.color; float k = 1;
#if MODE == 1
    float3 p = v.pos + d * 4.0; bool wide = at < 0x80000000u;
#else
    if (all(l.pos == v.pos)) continue; // A lamp right on the vertex has no direction.
    float3 p = v.pos + normalize(l.pos - v.pos) * 4.0, q = l.pos - p; float far = length(q); d = q / max(far, 1e-9);
    if (l.kind == 0) k = max(0.0, -dot(d, l.dir)) / max(1.0, far * far);
    else { k = strength(l, far); if (l.kind == 2) k *= cone(l, -dot(d, l.dir)); }
#if BEAMS
    if (l.kind >= 16) { k *= max(0.0, -dot(d, l.dir)); hue *= beam(l, d, far, 4.0); if (all(hue <= 0)) continue; }
#endif
#endif
    float c = bend(v.loose ? 0.3535534 : dot(v.normal, d)); if (!(c > 0 && k > 0)) continue;
#if MODE == 1
    uint n = l.spread > 0 ? suns : 1, got = 0;
    for (uint r = 0; r < n; r++) { float3 e = l.spread > 0 ? normalize(d + dirs[sun0 + r].xyz * l.spread) : d; if (sunny(p, e, b.face) && pastAll(l, wide, p, e, b.face)) got++; }
    k = (float)got / (float)n;
    if (strata != 0) { float3 g = share(v, d); for (s = 0; s < 3; s++) more[s] += g[s] * (c * k / 3.0); continue; }
#else
    hue *= seenOf(l, p, d, far - (l.kind == 0 ? 0.0 : 1.0), b.face, c * k * max(hue.x, max(hue.y, hue.z)));
#endif
    float3 g = share(v, d); for (s = 0; s < 3; s++) sum[s] += hue * (c * k * g[s]);
  }
#else
  for (uint r = first; r < first + count; r++) {
    float3 d = dirs[r].xyz;
#if MODE == 2
    float c = bend(dot(v.normal, d)); if (!(c > 0)) continue;
    more[0] += c; float3 p = v.pos + v.normal * 4.0; if (!sunny(p, d, b.face)) continue;
    float3 k = share(v, d) * c;
    for (uint j = 0; j < b.lights; j++) { uint at = list[b.light + j]; Light l = lights[at & 0x7fffffff]; if (pastAll(l, at < 0x80000000u, p, d, b.face)) for (s = 0; s < 3; s++) sum[s] += l.color * k[s]; }
#else
    float c = dot(v.normal, d); if (!(c > 0)) continue;
    more[0] += c; float3 g = lookOut(v.pos, d, 0, 1.0, b.face).xyz * 255.0;
    // Portal 2's vrad forgets the cosine on top and keeps it below, so its props get about twice the light.
    if (strata == 0) { sum[0] += g; continue; }
    float3 k = 1; if (v.bumped) { k = max(float3(dot(v.m.a, d), dot(v.m.b, d), dot(v.m.c, d)), 0.0); k *= 3.0 / max(k.x + k.y + k.z, 1e-9); }
    for (s = 0; s < 3; s++) sum[s] += g * (c * k[s]);
#endif
  }
#endif
  for (s = 0; s < 3; s++) { result[o + s * 3] = sum[s].x; result[o + s * 3 + 1] = sum[s].y; result[o + s * 3 + 2] = sum[s].z; }
  for (s = 0; s < 3; s++) result[o + 9 + s] = more[s];
  tally();
}
