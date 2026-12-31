#include "common.hlsl"
// Marks points inside something solid: the first thing at least two of three slanted rays see is its far side.
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  Run b = runs[own[i]]; Point q = points[i]; float3 n = lift(faces[b.face], q); uint back = 0;
  if (usable(n)) {
    float3 side = sideOf(n);
    for (uint k = 0; k < 3; k++) {
      float a = (float)k * 2.0943951 + 0.4; float3 d = normalize(n + (side * cos(a) + cross(n, side) * sin(a)) * 0.31);
      RAY; RayQuery<RAY_FLAG_FORCE_OPAQUE> w; w.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID | IS_SKY, rayOf(q.pos + n, d, FAR)); if (w.Proceed()) w.Abort();
      if (w.CommittedStatus() == COMMITTED_NOTHING) continue;
      Tri t = tris[w.CommittedInstanceID() + w.CommittedPrimitiveIndex()]; bool inside = (t.what & 3) == 0 && dot(cross(t.u, t.v), d) > 0;
      // Where two solids touch, a ray leaves the one it was in: any far side at that distance counts.
      if (!inside) {
        RAY; RayQuery<RAY_FLAG_FORCE_NON_OPAQUE> b; b.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID, around(q.pos + n, d, w.CommittedRayT()));
        while (b.Proceed()) { Tri x = tris[b.CandidateInstanceID() + b.CandidatePrimitiveIndex()]; if ((x.what & 3) == 0 && dot(cross(x.u, x.v), d) > 0) { inside = true; b.Abort(); } }
      }
      if (inside) back++;
    }
  }
  result[b.out0 + (i - b.first) * b.stride] = back >= 2 ? 1 : 0;
  tally();
}
