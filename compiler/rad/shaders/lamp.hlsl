// How lamps shine, for faces and for props. Needs common.hlsl and `reach`, what gets from a place to a lamp.
float strength(Light l, float d) {
  float x = min(l.cap, max(1.0, d)), f = 1.0 / (l.constant + l.linear_ * x + l.quadratic * x * x);
  if (l.fadeEnd > l.fadeStart) { float k = 1.0 - saturate((d - l.fadeStart) / (l.fadeEnd - l.fadeStart)); f *= k * k * k * (k * (k * 6.0 - 15.0) + 10.0); }
  return f;
}
float cone(Light l, float c) {
  if (c <= l.stopdot2) return 0;
  if (c > l.stopdot) return c;
  float t = (c - l.stopdot2) / (l.stopdot - l.stopdot2);
  return c * (l.exponent != 0 && l.exponent != 1 ? pow(max(t, 0.0), l.exponent) : t);
}
#if BEAMS
float3 spot(uint at, uint w, uint h, int x, int y) { if (x < 0 || y < 0 || x >= (int)w || y >= (int)h) return 0; return pow(bytes(at, (uint)y * w + (uint)x).xyz, 2.2); }
float3 sized(uint at, uint w, uint h, float2 u) {
  float2 q = u * float2(w, h) - 0.5, c = floor(q), f = q - c; int x = (int)c.x, y = (int)c.y;
  return lerp(lerp(spot(at, w, h, x, y), spot(at, w, h, x + 1, y), f.x), lerp(spot(at, w, h, x, y + 1), spot(at, w, h, x + 1, y + 1), f.x), f.y);
}
/** The picture a lamp throws, blurred to about the size of what is lit. */
float3 beam(Light l, float3 n, float far, float foot) {
  uint4 a = extra[l.kind - 16], b = extra[l.kind - 15]; float3 right = asfloat(a.xyz), up = asfloat(b.xyz); float z = -dot(n, l.dir); if (z <= 1e-3) return 0;
  float2 u = float2(0.5 - 0.5 * dot(n, right) / z, 0.5 + 0.5 * dot(n, up) / z); if (any(abs(u - 0.5) > 4.0)) return 0;
  uint w = b.w & 0xffff, h = b.w >> 16, at = a.w;
  float lod = clamp(log2(max(1.0, foot * 0.5 / (z * far) * max((float)w * length(right), (float)h * length(up)))), 0.0, (float)firstbithigh(max(w, h)));
  for (uint k = 0, end = min((uint)lod, 16u); k < end; k++) { at += (w * h + 3) / 4; w = max(1u, w >> 1); h = max(1u, h >> 1); }
  float3 near = sized(at, w, h, u); if (frac(lod) == 0) return near;
  return lerp(near, sized(at + (w * h + 3) / 4, max(1u, w >> 1), max(1u, h >> 1), u), frac(lod));
}
#endif
static const float WEAK = 0.1;
/** How much of a lamp a point sees. A few rays decide first whether there is a shadow edge at all. `worth` is the most it could add: below WEAK, a tenth of the smallest step of a screen, few rays do. */
float3 seenOf(Light l, float3 p, float3 n, float d, uint skip, float worth) {
  bool patched = l.kind == 0, hard = l.spread <= 0; float cut = patched ? 1.0 : 0.0;
  float3 side = sideOf(n), up = cross(n, side), a = float3(l.stopdot, l.stopdot2, l.exponent), b = float3(l.constant, l.linear_, l.quadratic), sum = 0;
  uint k = 0, most = hard ? 1 : worth < WEAK ? 4 : 64;
  for (; k < most; k++) {
    if (k == 16 && (all(sum == 0) || all(sum == 16))) break;
    float3 r = n; float far = d - cut;
    if (!hard) {
      float x = frac(0.5 + (float)k * 0.7548776662), y = frac(0.5 + (float)k * 0.5698402910), t = y * PI2;
      float3 v = l.pos + (patched ? a * (x * 2 - 1) + b * (y * 2 - 1) : (side * cos(t) + up * sin(t)) * (sqrt(x) * l.spread)) - p;
      float far0 = length(v); r = v / max(far0, 1e-9); far = far0 - cut;
    }
    sum += reach(p, r, far, skip);
  }
  return sum / (float)k;
}
