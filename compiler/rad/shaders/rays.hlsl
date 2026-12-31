#include "common.hlsl"
// Bare rays, for checking hits: how far the first solid or sky surface is and which, whether light passes up to the ray's length, and the first lit face.
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
  float3 p = points[i].pos, d = points[i].normal; float far = FAR; uint hit = 0xffffffff, face = 0xffffffff;
  { RayQuery<RAY_FLAG_FORCE_OPAQUE> w; w.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID | IS_SKY, rayOf(p, d, FAR)); if (w.Proceed()) w.Abort(); if (w.CommittedStatus() != COMMITTED_NOTHING) { far = w.CommittedRayT(); hit = w.CommittedInstanceID() + w.CommittedPrimitiveIndex(); } }
  { RayQuery<RAY_FLAG_FORCE_OPAQUE> w; w.TraceRayInline(OTHER, RAY_FLAG_NONE, 0xff, rayOf(p, d, FAR)); if (w.Proceed()) w.Abort(); if (w.CommittedStatus() != COMMITTED_NOTHING) face = w.CommittedInstanceID() + w.CommittedPrimitiveIndex(); }
  float3 v = pass(p, d, points[i].a);
  uint o = i * 6; result[o] = far; result[o + 1] = asfloat(hit); result[o + 2] = asfloat(face); result[o + 3] = v.x; result[o + 4] = v.y; result[o + 5] = v.z;
}
