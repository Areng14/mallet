// What a ray from the air or from a prop sees of the lit world. Needs common.hlsl.
/** Light leaving a world face, and in the last number whether it is the sky. */
float4 look(float3 p, float3 d, float spread, float t, uint tri, float2 m) {
  Seen s = seen[tris[tri].what];
  if (s.kind != 1) return float4(0, 0, 0, s.kind == 2 ? 1 : 0);
  int2 at = (int2)floor(s.a.xy + s.a.zw * m.x + s.b.xy * m.y); uint first = asuint(s.b.z), size = asuint(s.b.w), w = size & 0xffff, hi = size >> 16;
  float3 k = light[first + (uint)clamp(at.y, 0, (int)hi - 1) * w + (uint)clamp(at.x, 0, (int)w - 1)].xyz;
  return float4(lerp(k, s.average, saturate((t * spread - 20.0) / 20.0)) * s.tint / 255.0, 0);
}
/** The first world face along a ray. Faces of detail brushes sit in a part that is culled from behind, so they are not there from the back. With PROPS also static props, from `off` on and without the one numbered `skip`, and see-through surfaces hold light back. */
float4 lookOut(float3 p, float3 d, float spread, float off, uint skip) {
  float4 g = 0; float far = FAR;
  RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_CULL_BACK_FACING_TRIANGLES> w; RAY; w.TraceRayInline(OTHER, RAY_FLAG_NONE, 0xff, rayOf(p, d, FAR)); if (w.Proceed()) w.Abort();
  bool met = w.CommittedStatus() != COMMITTED_NOTHING, front = met && w.CommittedTriangleFrontFace(); uint tri = 0; float2 m = 0; if (met) { far = w.CommittedRayT(); tri = w.CommittedInstanceID() + w.CommittedPrimitiveIndex(); m = w.CommittedTriangleBarycentrics(); }
  // Of two faces back to back, the one that looks at the ray is the one it sees.
  if (met && !front) {
    RAY; RayQuery<RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_CULL_BACK_FACING_TRIANGLES> b; b.TraceRayInline(OTHER, RAY_FLAG_NONE, 0xff, around(p, d, far)); uint best = 0xffffffff;
    while (b.Proceed()) { uint k = b.CandidateInstanceID() + b.CandidatePrimitiveIndex(); if (b.CandidateTriangleFrontFace() && k < best) { best = k; m = b.CandidateTriangleBarycentrics(); } }
    if (best != 0xffffffff) tri = best;
  }
#if PROPS
  { uint hit = 0xffffffff; float at = 0; RAY;
#if SKIP
    RayQuery<RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_CULL_BACK_FACING_TRIANGLES> h; h.TraceRayInline(PROP, RAY_FLAG_NONE, 0xff, rayOf(p + d * off, d, far - off));
    while (h.Proceed()) if (tris[h.CandidateInstanceID() + h.CandidatePrimitiveIndex()].owner != skip) h.CommitNonOpaqueTriangleHit();
#else
    RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_CULL_BACK_FACING_TRIANGLES> h; h.TraceRayInline(PROP, RAY_FLAG_NONE, 0xff, rayOf(p + d * off, d, far - off)); if (h.Proceed()) h.Abort();
#endif
    if (h.CommittedStatus() != COMMITTED_NOTHING) { hit = h.CommittedInstanceID() + h.CommittedPrimitiveIndex(); at = h.CommittedRayT() + off; }
    if (hit != 0xffffffff) {
      Tri t = tris[hit]; g = float4(light[glow + (t.what >> 2)].xyz * (float3(t.tint & 255, (t.tint >> 8) & 255, (t.tint >> 16) & 255) / 255.0) / 255.0, 0);
      if (any(g.xyz > 0)) g.xyz *= veil(p, d, at);
      return g;
    } }
#endif
  if (met) g = look(p, d, spread, far, tri, m);
  if (any(g.xyz > 0)) g.xyz *= veil(p, d, far);
  return g;
}
