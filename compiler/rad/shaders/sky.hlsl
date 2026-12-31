#include "common.hlsl"
// Light from the sky, `count` directions a dispatch. After the colours of each set come six sums that finish them once every direction is done: cosines, directions in front, and how many of those face each bump direction.
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  Run b = runs[own[i]]; Face f = faces[b.face]; Point q = points[i]; float3 p = q.pos + lift(f, q); bool bumped = b.sets > 1; uint o = b.out0 + (i - b.first) * b.stride, s, e = o + b.sets * 3;
  Bumps m = bumps(f, q.normal);
  precise float3 sum[4]; for (s = 0; s < 4; s++) sum[s] = fresh || s >= b.sets ? 0 : float3(result[o + s * 3], result[o + s * 3 + 1], result[o + s * 3 + 2]);
  precise float total = fresh ? 0 : result[e], all_ = fresh ? 0 : result[e + 1]; float3 front = fresh ? 0 : float3(result[e + 2], result[e + 3], result[e + 4]);
  for (uint r = first; r < first + count; r++) {
    float3 d = dirs[r].xyz; float4 c = float4(dot(q.normal, d), dot(m.a, d), dot(m.b, d), dot(m.c, d));
    if (!(c.x > 1e-6)) continue;
    c = float4(bend(c.x), bend(c.y), bend(c.z), bend(c.w)); all_ += 1; total += c.x; front += float3(c.y > 0, c.z > 0, c.w > 0);
    float3 v = day(p, d); if (all(v == 0)) continue;
    for (uint j = 0; j < b.lights; j++) {
      uint at = list[b.light + j]; Light l = lights[at & 0x7fffffff]; if (!past(l, at < 0x80000000u, p, d)) continue;
      float3 g = l.color * v; sum[0] += g * c.x; if (bumped) { sum[1] += g * c.y; sum[2] += g * c.z; sum[3] += g * c.w; }
    }
  }
  for (s = 0; s < b.sets; s++) { result[o + s * 3] = sum[s].x; result[o + s * 3 + 1] = sum[s].y; result[o + s * 3 + 2] = sum[s].z; }
  result[e] = total; result[e + 1] = all_; result[e + 2] = front.x; result[e + 3] = front.y; result[e + 4] = front.z; result[e + 5] = 0;
  tally();
}
