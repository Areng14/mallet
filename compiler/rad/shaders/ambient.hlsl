#include "common.hlsl"
#include "look.hlsl"
// The six colours around a point in the air, `count` directions a dispatch, or with LAMP `count` weak lamps. Six sums of cosines follow the colours.
struct Lamp { float3 pos; float a; float3 color; float b; float3 dir; float c; };
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = itemOf(id.x); if (i >= items) return;
#if COUNT
  rays = 0;
#endif
  float3 p = points[i].pos; uint o = i * 24, s; precise float3 sum[6]; precise float total[6];
  for (s = 0; s < 6; s++) { sum[s] = fresh ? 0 : float3(result[o + s * 3], result[o + s * 3 + 1], result[o + s * 3 + 2]); total[s] = fresh ? 0 : result[o + 18 + s]; }
#if LAMP
  for (uint j = first; j < first + count; j++) {
    Lamp l; { float4 x = dirs[j * 3], y = dirs[j * 3 + 1], z = dirs[j * 3 + 2]; l.pos = x.xyz; l.color = y.xyz; l.b = y.w; l.dir = z.xyz; l.c = z.w; }
    if (l.b == 0) continue;
    float3 v = l.pos - p; float far = length(v); float3 d = v / max(far, 1e-9); float k = -dot(d, l.dir) / (far * far + l.c);
    if (!(k > 0) || k * max(l.color.x, max(l.color.y, l.color.z)) < 1e-5) continue;
    float3 g = l.color * k * pass(p, d, far - 1.0); if (all(g == 0)) continue;
    for (uint a = 0; a < 3; a++) sum[a * 2 + (d[a] < 0 ? 1 : 0)] += g * abs(d[a]);
  }
#else
  float3 sky = float3(asfloat(spare0), asfloat(spare1), asfloat(spare2));
  for (uint r = first; r < first + count; r++) {
    float3 d = dirs[r].xyz; float4 g = lookOut(p, d, dirs[r].w, 0, 0);
    float3 e = g.xyz + sky * g.w;
    for (uint a = 0; a < 3; a++) { uint z = a * 2 + (d[a] < 0 ? 1 : 0); float c = abs(d[a]); sum[z] += e * c; total[z] += c; }
  }
#endif
  for (s = 0; s < 6; s++) { result[o + s * 3] = sum[s].x; result[o + s * 3 + 1] = sum[s].y; result[o + s * 3 + 2] = sum[s].z; result[o + 18 + s] = total[s]; }
  tally();
}
