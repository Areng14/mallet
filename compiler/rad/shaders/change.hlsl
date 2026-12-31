// What a round of bounces changed. MODE 0 adds up all light and how much of it moved either way, over 4,096 places a group. MODE 1 goes on along the last step by `scale`: each bounce adds a steady share of the one before.
#define ROOT "RootConstants(num32BitConstants=16,b0),SRV(t0),SRV(t1),SRV(t2),SRV(t3),SRV(t4),SRV(t5),SRV(t6),SRV(t7),SRV(t8),SRV(t9),SRV(t10),SRV(t11),SRV(t12),SRV(t13),SRV(t14),SRV(t15),SRV(t16),UAV(u0),UAV(u1)"
cbuffer Job : register(b0) { uint item0, items; float scale; };
StructuredBuffer<float4> was : register(t7);
StructuredBuffer<float4> now : register(t8);
RWStructuredBuffer<float4> result : register(u0);
#if MODE == 0
groupshared float3 part[64];
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 w : SV_GroupID, uint j : SV_GroupIndex) {
  uint g = item0 / 4096 + w.x, from = g * 4096 + j * 64; float3 s = 0;
  for (uint i = from, end = min(from + 64, items); i < end; i++) { float3 a = now[i].xyz, d = a - was[i].xyz; s += float3(a.x + a.y + a.z, d.x + d.y + d.z, abs(d.x) + abs(d.y) + abs(d.z)); }
  part[j] = s; GroupMemoryBarrierWithGroupSync();
  if (j == 0) { float3 t = 0; for (uint k = 0; k < 64; k++) t += part[k]; result[g] = float4(t, 0); }
}
#else
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = item0 + id.x; if (i >= items) return;
  float4 a = result[i]; result[i] = max(0.0, a + (a - was[i]) * scale);
}
#endif
