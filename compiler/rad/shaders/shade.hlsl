#include "common.hlsl"
// How closed in a place is: 0 in the open, 1 with something right on it from every side. `count` rays a dispatch. VERTS is for vertices of props, two points each.
// A run's `light` holds how far to look, as a float. Sky does not count, nor does a prop from inside: OTHER holds everything else, with props culled from behind.
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  Run b = runs[own[i]]; uint o = b.out0 + (i - b.first) * b.stride;
#if VERTS
  float3 n = points[i * 2].normal, flat_ = n, p = points[i * 2].pos + n * 0.5;
#else
  Point q = points[i]; float3 flat_ = lift(faces[b.face], q), n = q.normal, p = q.pos + flat_;
#endif
  precise float sum = fresh ? 0 : result[o]; float reach = asfloat(b.light);
  // Some models have vertices without a normal.
  if (usable(n)) {
    float3 side = sideOf(n), up = cross(n, side); uint r0 = hash(b.place + (i - b.first)), r1 = hash(r0);
    for (uint j = first; j < first + count; j++) {
      float x = (float)(j * 3242174889u + r0) * 2.3283064e-10, y = (float)(j * 2447445414u + r1) * 2.3283064e-10, c = clamp(sqrt(x), 1e-4, 1.0), s = sqrt(1 - c * c), a = y * PI2;
      float3 d = side * (s * cos(a)) + up * (s * sin(a)) + n * c;
      if (dot(d, flat_) <= 1e-3) continue;
      RAY;
#if SKIP
      RayQuery<RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_CULL_BACK_FACING_TRIANGLES> w; w.TraceRayInline(OTHER, RAY_FLAG_NONE, 0xff, rayOf(p, d, reach));
      while (w.Proceed()) { Tri t = tris[w.CandidateInstanceID() + w.CandidatePrimitiveIndex()]; if (t.owner != b.face || (t.what & 3) != 3) w.CommitNonOpaqueTriangleHit(); }
#else
      RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_CULL_BACK_FACING_TRIANGLES> w; w.TraceRayInline(OTHER, RAY_FLAG_NONE, 0xff, rayOf(p, d, reach)); if (w.Proceed()) w.Abort();
#endif
      if (w.CommittedStatus() != COMMITTED_NOTHING) sum += 1.0 - w.CommittedRayT() / reach;
    }
  }
  result[o] = sum;
  tally();
}
