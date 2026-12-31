// Spreads what samples gathered over the luxels and adds the direct light, ready for the next bounce. Everything stays on the card.
#define ROOT "RootConstants(num32BitConstants=16,b0),SRV(t0),SRV(t1),SRV(t2),SRV(t3),SRV(t4),SRV(t5),SRV(t6),SRV(t7),SRV(t8),SRV(t9),SRV(t10),SRV(t11),SRV(t12),SRV(t13),SRV(t14),SRV(t15),SRV(t16),UAV(u0),UAV(u1)"
cbuffer Job : register(b0) { uint item0, items; float scale; };
StructuredBuffer<uint> row : register(t7);
StructuredBuffer<uint2> part : register(t8);
StructuredBuffer<float> got : register(t9);
StructuredBuffer<float4> direct : register(t16);
RWStructuredBuffer<float4> now : register(u0);
[RootSignature(ROOT)] [numthreads(64, 1, 1)] void main(uint3 id : SV_DispatchThreadID) {
  uint i = item0 + id.x; if (i >= items) return;
  float3 s = 0;
  for (uint k = row[i], end = row[i + 1]; k < end; k++) { uint2 e = part[k]; uint o = e.x * 6; s += float3(got[o], got[o + 1], got[o + 2]) * asfloat(e.y) / max(1.0, got[o + 3] / max(got[o + 4], 1e-9)); }
  now[i] = float4(direct[i].xyz + s * scale, 0);
}
