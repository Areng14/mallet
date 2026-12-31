// Shared by every pass. Formulas follow src/light/shaders.ts, which is the reference.
// Rules for all cards: shader model 6.5 and DXR 1.1 only, no wave operations, groups of 64, one RayQuery alive at a time.
#define ROOT "RootConstants(num32BitConstants=16,b0),SRV(t0),SRV(t1),SRV(t2),SRV(t3),SRV(t4),SRV(t5),SRV(t6),SRV(t7),SRV(t8),SRV(t9),SRV(t10),SRV(t11),SRV(t12),SRV(t13),SRV(t14),SRV(t15),SRV(t16),UAV(u0),UAV(u1)"
#ifndef VEILS
#define VEILS 0
#endif
#ifndef BEAMS
#define BEAMS 0
#endif
#ifndef SKIP
#define SKIP 0
#endif
#ifndef PROPS
#define PROPS 0
#endif

struct Point { float3 pos; float a; float3 normal; float b; };
struct Face { float3 normal; float bump; float3 s; float flip; float3 t; float bent; };
/** Points of one face in this batch: `first` is the first of them here, `place` its number in the whole map. */
struct Run { uint first, place, face, out0, light, lights, sets, stride; };
struct Light { float3 pos; uint kind; float3 color; float spread; float3 dir; float stopdot; float stopdot2, exponent, constant, linear_; float quadratic, fadeStart, fadeEnd, cap; };
struct Lit { float4 a, b, c; };
struct Seen { float4 a, b; float3 tint; uint kind; float3 average; float pad; };
/** `what` is the kind and, from bit 2, the place in the tree's old order for what stops light; for others which record they have. */
struct Tri { float3 a; uint what; float3 u; uint owner; float3 v; uint tint; };

cbuffer Job : register(b0) {
  uint item0, items;   // Points of the batch this dispatch does: from, and one past the last.
  uint first, count;   // Which lights or directions of each point.
  uint fresh;          // 1 when the results hold nothing yet.
  uint strata;         // Community Edition bends the cosine.
  uint sun0, suns;     // Directions spread over the sun.
  uint glow;           // Where light on props starts, after the luxels.
  uint seed;
  uint spare0, spare1, spare2, spare3, spare4, spare5;
};

// Everything rays from lamps can meet, told apart by these bits.
#define IS_SOLID 1
#define IS_VEIL 2
#define IS_SKY 4
RaytracingAccelerationStructure SOLID : register(t0);
RaytracingAccelerationStructure SKY : register(t1);
RaytracingAccelerationStructure OTHER : register(t2);  // Lit faces for bounces, world faces for the air.
RaytracingAccelerationStructure VEIL : register(t3);
RaytracingAccelerationStructure PROP : register(t4);
StructuredBuffer<Tri> tris : register(t5);
StructuredBuffer<Point> points : register(t6);
StructuredBuffer<uint> own : register(t7);
StructuredBuffer<Run> runs : register(t8);
StructuredBuffer<Face> faces : register(t9);
StructuredBuffer<Light> lights : register(t10);
StructuredBuffer<uint> list : register(t11);
StructuredBuffer<float4> dirs : register(t12);
StructuredBuffer<uint4> extra : register(t13);
StructuredBuffer<Lit> lit : register(t14);
StructuredBuffer<Seen> seen : register(t15);
StructuredBuffer<float4> light : register(t16);
RWStructuredBuffer<float> result : register(u0);
RWStructuredBuffer<uint> counter : register(u1);

static const float FAR = 1e6;
static const float PI2 = 6.2831853;

#if COUNT
static uint rays;
#define RAY rays++
void tally() { uint old; InterlockedAdd(counter[0], rays, old); if (old + rays < old) InterlockedAdd(counter[1], 1u); }
#else
#define RAY
void tally() {}
#endif

// A ray that starts on a surface has not hit it. Cards round differently there, so a smallest distance settles it.
static const float NEAR = 1e-3;
bool sound(float3 v) { uint3 e = asuint(v) & 0x7f800000; return all(e != 0x7f800000) && all(e < 0x4d000000); }
/** Every ray goes through here. One with a number that is not finite, or with no way to go, becomes a ray too short to meet anything: what a card does with such a ray is anybody's guess. The test is on the bits, since compilers may take it that numbers are fine. */
RayDesc rayOf(float3 p, float3 d, float far) {
  RayDesc r; bool ok = sound(p) && sound(d) && sound(far.xxx) && any((asuint(d) & 0x7fffffff) != 0);
  r.Origin = ok ? p : 0; r.Direction = ok ? d : float3(0, 0, 1); r.TMin = NEAR; r.TMax = ok ? max(far, NEAR) : NEAR; return r;
}
/** The part of a ray around a hit, to find faces that share its plane. Which of them a card reports first is luck. */
RayDesc around(float3 p, float3 d, float t) { RayDesc r = rayOf(p, d, t * 1.00001 + 0.002); r.TMin = min(r.TMax, max(NEAR, t * 0.99999 - 0.002)); return r; }
bool usable(float3 n) { return dot(n, n) > 0.25; }
float3 lift(Face f, Point q) { return f.bent > 0 ? q.normal : f.normal; }
uint hash(uint v) { uint x = v * 747796405u + 2891336453u; x = ((x >> ((x >> 28) + 4)) ^ x) * 277803737u; return (x >> 22) ^ x; }
struct Bumps { float3 a, b, c; };
Bumps bumps(Face f, float3 n) {
  float3 y = normalize(cross(n, f.s)), x = normalize(cross(y, n)); y *= f.flip;
  Bumps m; m.a = x * 0.8164965809 + n * 0.5773502692; m.b = x * -0.4082482905 + y * 0.7071067812 + n * 0.5773502692; m.c = x * -0.4082482905 - y * 0.7071067812 + n * 0.5773502692;
  return m;
}
float bend(float c) { c = max(c, 0.0); return strata != 0 ? (c + c * c) * 0.5 : c; }
float3 sideOf(float3 n) { return normalize(cross(n, abs(n.z) > 0.7 ? float3(1, 0, 0) : float3(0, 0, 1))); }
/** Four bytes of a list of colours, as 0 to 1. */
float4 bytes(uint at, uint i) { uint v = extra[at + i / 4][i % 4]; return float4(v & 255, (v >> 8) & 255, (v >> 16) & 255, v >> 24) / 255.0; }

/** What a see-through triangle lets through where a ray meets it. */
float3 through(uint t, float2 h) {
  uint r = tris[t].what; float4 a = asfloat(extra[r]); uint4 b = extra[r + 1]; float2 c = asfloat(b.xy);
  float2 q = frac(a.xy + (a.zw - a.xy) * h.x + (c - a.xy) * h.y); uint w = b.w & 0xffff, g = b.w >> 16;
  return bytes(b.z, min((uint)(q.y * (float)g), g - 1) * w + min((uint)(q.x * (float)w), w - 1)).xyz;
}
/** What gets from a place to `far` along a ray: nothing past something solid, less past see-through surfaces. */
float3 pass(float3 p, float3 d, float far) {
  if (!(far > 0)) return 1;
  RAY;
#if VEILS
  RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q; float3 left = 1;
  q.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID | IS_VEIL, rayOf(p, d, far));
  while (q.Proceed()) {
    left *= through(q.CandidateInstanceID() + q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics());
    // Taken as solid once next to nothing is left, which ends the search.
    if (all(left < 0.004)) q.CommitNonOpaqueTriangleHit();
  }
  return q.CommittedStatus() == COMMITTED_NOTHING ? left : 0;
#else
  RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | RAY_FLAG_FORCE_OPAQUE> q;
  q.TraceRayInline(SOLID, RAY_FLAG_NONE, IS_SOLID | IS_VEIL, rayOf(p, d, far)); if (q.Proceed()) q.Abort();
  return q.CommittedStatus() == COMMITTED_NOTHING ? 1 : 0;
#endif
}
/** Only the see-through surfaces up to `far`. */
float3 veil(float3 p, float3 d, float far) {
#if VEILS
  RAY; RayQuery<RAY_FLAG_NONE> q; float3 left = 1;
  q.TraceRayInline(VEIL, RAY_FLAG_NONE, 0xff, rayOf(p, d, far));
  while (q.Proceed()) { left *= through(q.CandidateInstanceID() + q.CandidatePrimitiveIndex(), q.CandidateTriangleBarycentrics()); if (all(left < 0.004)) { q.Abort(); left = 0; } }
  return left;
#else
  return 1;
#endif
}
/** Daylight that comes in along a ray. The sky's own faces are few, so most rays that never get there end after a short search. */
float3 day(float3 p, float3 d) {
  RAY; RayQuery<RAY_FLAG_FORCE_OPAQUE> q;
  q.TraceRayInline(SKY, RAY_FLAG_NONE, 0xff, rayOf(p, d, FAR)); if (q.Proceed()) q.Abort();
  if (q.CommittedStatus() == COMMITTED_NOTHING) return 0;
  return pass(p, d, q.CommittedRayT());
}
/** What a point outside the 3D skybox still has to get past: a ray that meets the sky goes on in the skybox. */
bool past(Light l, bool wide, float3 p, float3 d) {
  if (!wide) return true;
  for (uint c = 0, all_ = min((uint)l.linear_, 64u); c < all_; c++) { Light s = lights[(uint)l.constant + c]; if (all(day(s.pos + p * s.spread, d) == 0)) return false; }
  return true;
}
uint itemOf(uint x) { return item0 + x; }
