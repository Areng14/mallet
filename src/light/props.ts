// Light baked into the vertices of static props: one .vhv file a prop, inside the map's pack.

/** One mesh of a model as the engine draws it, at one detail level. Vertices keep the order of the .vtx file, which is the order of the baked colours. */
export interface BakeMesh { lod: number; material: number; pos: Float32Array; nor: Float32Array; /** Four numbers a vertex: the direction textures run in, and which way up they are. */ tan: Float32Array }
/** `bumped` says for each skin which of the model's materials have a bump map: those get three colours a vertex instead of one. */
export interface Bake { stamp: number; meshes: BakeMesh[]; bumped: boolean[][] }

/** Every vertex the engine will ask a colour for. Fails when the files do not fit together. */
export function readBake(mdl: Uint8Array, vvd: Uint8Array, vtx: Uint8Array): Bake {
  const v = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength), m = v(mdl), d = v(vvd), x = v(vtx), I = (o: number) => m.getInt32(o, true), X = (o: number) => x.getInt32(o, true), D = (o: number) => d.getInt32(o, true);
  const total = D(16), fix = D(48), at = D(56), tans = D(60), map = new Uint32Array(total), out: BakeMesh[] = [];
  if (fix) { let k = 0; for (let i = 0; i < fix; i++) { const o = D(52) + i * 12, from = D(o + 4), n = D(o + 8); for (let j = 0; j < n && k < total; j++) map[k++] = from + j; } } else for (let i = 0; i < total; i++) map[i] = i;
  // Newer files add eight bytes to each strip group.
  const fits = (g0: number, n: number, size: number) => { for (let g = 0; g < n; g++) { const o = g0 + g * size; if (o + size > vtx.length) return false; const nv = X(o), vo = X(o + 4), ni = X(o + 8), io = X(o + 12); if (nv < 0 || nv > 65536 || ni < 0 || ni % 3 || vo <= 0 || io <= 0 || o + vo + nv * 9 > vtx.length || o + io + ni * 2 > vtx.length) return false; for (let i = 0; i < ni; i++) if (x.getUint16(o + io + i * 2, true) >= nv) return false; } return true; };
  for (let b = 0; b < I(232); b++) {
    const bp = I(236) + b * 16, xb = X(32) + b * 8;
    for (let q = 0; q < I(bp + 4); q++) {
      const mo = bp + I(bp + 12) + q * 148, xm = xb + X(xb + 4) + q * 8, base = I(mo + 84) / 48;
      for (let lod = 0; lod < X(xm); lod++) {
        const xl = xm + X(xm + 4) + lod * 12;
        for (let k = 0; k < X(xl); k++) {
          const first = base + I(mo + I(mo + 76) + k * 116 + 12), xs = xl + X(xl + 4) + k * 9, ng = X(xs), g0 = xs + X(xs + 4), size = [25, 33].find((s) => fits(g0, ng, s));
          if (ng && !size) throw new Error('The model\'s strips cannot be read');
          let n = 0;
          for (let g = 0; g < ng; g++) n += X(g0 + g * size!);
          const r: BakeMesh = { lod, material: I(mo + I(mo + 76) + k * 116), pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), tan: new Float32Array(n * 4) };
          for (let g = 0, w = 0; g < ng; g++) {
            const o = g0 + g * size!, vo = o + X(o + 4);
            for (let i = 0; i < X(o); i++, w++) {
              const s = map[first + x.getUint16(vo + i * 9 + 4, true)], p = at + s * 48;
              if (!(s < total) || p + 48 > vvd.length) throw new Error('The model names vertices it does not have');
              for (let c = 0; c < 3; c++) { r.pos[w * 3 + c] = d.getFloat32(p + 16 + c * 4, true); r.nor[w * 3 + c] = d.getFloat32(p + 28 + c * 4, true); }
              if (tans > 0 && tans + s * 16 + 16 <= vvd.length) for (let c = 0; c < 4; c++) r.tan[w * 4 + c] = d.getFloat32(tans + s * 16 + c * 4, true);
            }
          }
          out.push(r);
        }
      }
    }
  }
  return { stamp: I(8), meshes: out, bumped: [] };
}
/** A .vhv file. Meshes without vertices are left out, as vrad does. `data` holds every vertex in order, 4 bytes each in Portal 2 and 12 in Community Edition. */
export function packBake(b: Bake, data: Uint8Array, size: 4 | 12): Uint8Array {
  const up = (n: number) => Math.ceil(n / 512) * 512, meshes = b.meshes.filter((m) => m.pos.length), first = up(40 + meshes.length * 28), out = new Uint8Array(up(first + data.length)), v = new DataView(out.buffer); let at = first;
  [2, b.stamp, size === 4 ? 4 : 2, size, data.length / size, meshes.length].forEach((x, i) => v.setInt32(i * 4, x, true));
  meshes.forEach((m, i) => { const n = m.pos.length / 3; [m.lod, n, at].forEach((x, k) => v.setInt32(40 + i * 28 + k * 4, x, true)); at += n * size; });
  if (at !== first + data.length) throw new Error('A prop has the wrong number of baked colours');
  out.set(data, first);
  return out;
}
