# What vrad stores and how it works it out

Measured on two compilers: Portal 2's vrad (Jan 17 2025, writes BSP 21) and Portal 2: Community Edition's (Dec 23 2026, writes BSP 25). "P2" and "CE" below.

- **Confirmed** means our own code was run against that vrad's output and the numbers are given.
- **Assumed** means it comes from public knowledge of the Source SDK and was not checked here.

Light runs from 0 to 255 in linear space, not 0 to 1. World lights and leaf ambient are stored divided by 255. Lightmaps are not.

## Lumps

| What | HDR | LDR | Notes |
|---|---|---|---|
| Faces | 58 | 7 | If 58 is empty, 7 serves both |
| Lightmaps | 53 | 8 | |
| World lights | 54 | 15 | 100 bytes each. BSP 25 has lump version 2, where `type` and `mode` are one byte each |
| Ambient index, one a leaf | 51 | 52 | 4 bytes in BSP 21, 8 in BSP 25 |
| Ambient samples | 55 | 56 | 28 bytes, lump version 1 |
| Map flags | 59 | | See below |

- Confirmed, CE: always HDR only. `-ldr` is ignored with a message, 8 and 15 stay empty, and 52 and 56 hold one blank entry a leaf.
- Confirmed, P2: `-both` writes both sets. With plain colours the two are the same bytes.
- Confirmed, CE: start from a map without light. Run on a lit map, the world light lump kept 3,644 entries where the new run had 422 lights.
- Confirmed, CE map flags: `0x4000007c`, or `0x7e` in the low byte with `-StaticPropLighting`. P2 maps have `0x2`. The meaning of each bit is assumed.

## RGBE colours

Four bytes: red, green, blue, and a signed power of two. Confirmed: the brightest channel is 128 to 255 and fractions are cut off, not rounded. So vrad's values read about 0.25% low on average and up to 0.78% low. An error near that size is as good as exact.

## Lightmap layout

Confirmed: `readLight` then `writeLight` rebuilds the lump byte for byte. On 766 lighting lumps from real maps, 758 came back identical; in the other 8 only colours below 1e-35 changed.

A face is `w = size[0] + 1` by `h = size[1] + 1` luxels, stored left to right and then down. Its block is:

1. One average colour for each style, in reverse order: style `i` is at `lightofs - 4 * (i + 1)`.
2. From `lightofs`, for each style in order: the flat set, then, if the texinfo has the bump flag (`0x800`), three bump sets. Each set is `w * h` colours.
3. CE only: four extra bytes a luxel after each style's sets.

Faces follow each other in face order with no gaps. Up to four styles; unused ones are 255. An unlit face has `lightofs` -1 and all four styles 255.

- **Average colour** (confirmed, about 5%): the middle value of the flat luxels, not the mean. Median 4.8% off over 768 faces, against 24% for the mean. The exact rule is not known.
- **Extra bytes** (confirmed on flat faces): byte 0 is `floor(255 * how much of the sun is seen * bent cosine)`. Bytes 1 to 3 were always 0. Not checked: a bumped face in sunlight.

## Where luxels are

Confirmed. The texinfo's light vectors give a point's luxel: `s = p . a + a3 - mins[0]`, and the same for `t`. Whole numbers are luxel centres. `du` and `dv` invert that on the face's plane.

- Face plane numbers already point the right way. `side` needs no flip.
- Faces of brush entities are lit where the entity stands: add its `origin`. Turning is ignored (assumed).
- Light is measured one unit off the face, along the face's own normal.

**Samples.** vrad does not measure at luxels. It measures in the middle of each cell between four luxels, with the cell cut to the face, then spreads those to the luxels:

`weight = overlap of the cell with the luxel's 2x2 square / max(0.1, |ds|, |dt|)`

Neighbouring faces that share a vertex and are smoothed together add their samples too. vrad does not put the corners of a neighbour's cell in order after turning them into this face's luxels, so a neighbour whose lightmap runs the other way, or lies a quarter turn off, adds little or nothing (confirmed on three P2 maps).

A face whose two light vectors lie edge-on to it, common on sky, still has to be there as sky: its lightmap is then stretched over the face. 13 of the shipped P2 maps have such sky.

**Extra samples.** Samples are compared with the eight around them as `((r + g + b) / 256) ^ (1 / 2.2)`. Where the difference is 0.0625 or more, the cell is measured again on a 4x4 grid (2x2 for sky light), up to four passes. `lightFace` in `ref.ts` does all this and matches both compilers. The full lighter adds one rule that `ref.ts` lacks: a cell with less than half of its area on the face is never measured again (confirmed on 1,000 or so small faces of testchmb in CE; assumed for P2).

**Displacements** (partly confirmed). `s` and `t` run evenly over the surface; the right way round on 77 of 77 real displacements, over all four starting corners. Positions follow the triangles. Then vrad blurs: light measured at each luxel alone is 9 to 24% off on test maps and 10% off on a real one. Weighting nearby samples by distance over about two luxels brings that to 7% (CE) and 4% (P2). The exact filter is not known.

## Normals

- **Smoothing** (confirmed). A corner's normal is the plain sum of the normals of faces that meet there and share a smoothing group. Faces with no group are smoothed together when the cosine between them is at least 0.7071067 in single precision, so exactly 45 degrees counts. Each face counts once. Checked against the vertex normal lump on three real maps: 12 of about 93,000 corners differ on the largest and none on the others, displacements aside.
- **Between corners** (confirmed): a fan of triangles from the middle of the face. The middle keeps the flat normal.
- **Displacement normals** differ from the lump on edges. Not solved.
- **Bump directions** (confirmed): `(sqrt(2/3), 0, 1/sqrt(3))`, `(-1/sqrt(6), 1/sqrt(2), 1/sqrt(3))` and `(-1/sqrt(6), -1/sqrt(2), 1/sqrt(3))`, on axes made from the texture vectors and the bent normal.

## Light from lights

For each light and each normal: `colour * falloff * cone * angle`. If the flat normal faces away, the light adds nothing to any set.

**Angle.** P2 uses the plain cosine `c`. CE uses `(c + c * c) / 2` for the flat set and the plain cosine for the bump sets. This is the only difference found in direct light. It applies to every kind of light.

**Colour.** `(c / 255) ^ 2.2 * 255 * brightness / 255`, then times `constant + 100 * linear + 10000 * quadratic`. `_lightHDR` replaces `_light` unless it is `-1 -1 -1 1`, and `_lightscaleHDR` multiplies. Eight numbers hold an LDR and then an HDR colour. One number is grey.

**Falloff.** `1 / (constant + linear * d + quadratic * d * d)`, with negative terms read as 0 and all zero read as constant 1. `d` is at least 1.

- `_fifty_percent_distance` and `_zero_percent_distance` fit the curve through 1, 2 and 256. See `lights.ts` for the fit.
- `_hardfalloff` fades from `0.75 * d0 + 0.25 * d50` to `d0` with the curve `6t^5 - 15t^4 + 10t^3`.
- `_distance` only goes into the lump. It does not touch lightmaps.

**Spotlights.** `c` is the cosine between the light's direction and the ray. Nothing outside the outer cone, `c` inside the inner one, and `c * ((c - outer) / (inner - outer)) ^ exponent` between. Cones stop at 90 degrees. An outer cone smaller than the inner is made equal. Positive pitch points up.

**Sun.** The same strength everywhere that a ray toward it meets a sky face. With `SunSpreadAngle`, rays go to `direction + sin(angle) * point on a unit sphere`; the angle to the surface stays that of the middle (confirmed to 0.5%).

**Sky light.** Over directions in front of the face: `seen = sum of angle over directions that meet sky / sum of angle over all`. For a bump set, the bottom is the flat set's sum times the share of front directions that also face that bump normal. Both compilers are noisy: 3 to 5% a luxel, with a bias under 1% on open faces. `-final` uses more directions (assumed).

**World light lump** (confirmed on 35 lights, CE). Lights are in the reverse order of the entities. `_removeaftercompile` lights are left out but still light the map. The `normal` of a point light is leftover memory.

Not checked: `light_rt` modes, light styles set by name, `_lightscaleHDR` on P2, lights in fog or water.

## Glowing textures

Confirmed on both. `lights.rad`, then `<map>.rad`: a material name and a colour as above. The face itself is often unlit. Each patch is one point light at its middle:

`strength = colour * area * 10000 * |texture u| * |texture v| / (texture width * height)`

It reaches a point with `cos at the light * angle at the surface / (d * d)`. Strengths match the lump to seven digits and lightmaps to 0.3 to 0.6%.

With `-bounce 0` a face is one patch, however large. With bounces on, faces are cut into patches first; a 128x128 face became sixteen of 32x32. Lines starting `noshadow`, `forcetextureshadow`, `ldr:` and `hdr:` are read but assumed.

## Bounces

Confirmed on one room, both compilers, to about 3% (we are low):

`added light = sum over surfaces of light * reflectivity * cos * cos * area / (pi * r * r)`

Reflectivity is the texdata colour, used as it is. Each bounce repeats this on what the last one added, and it stops once a bounce adds less than 1. The 100-bounce run ended after nine.

Assumed: patches start at 32 to 64 units and split where light changes sharply; bump sets take bounced light by direction; bounced light on a face is spread between patches.

Confirmed since, on real maps in CE:

- With bounces on, a glowing face is halved until its widest side times `|light s vector|` is under four luxels, and one light sits in the middle of each piece. With no bounces it stays whole. Flag `0x4000` is assumed to stop the cutting.
- Only style 0 bounces in CE. Glass and water give bounced light and do not stop it.
- Faces of brush entities take bounced light but give none (error on laser intro 11.7 to 8.6%, better on three CE maps too).
- What a point can see adds up to one full view at most. Water counts and so does all that is behind it, lit or not, down to the black faces under goo. Where that comes to more than one view, vrad divides the light by it, so rooms with goo get up to a third less bounced light. Error with this rule: trust fling 11.4 to 3.7%, column blocker 8.7 to 3.8%.
- Unlit faces seen through water or glass count for less than what they really fill (P2). vrad never cuts such a face into patches, however large, and takes its share from an arcsine formula that comes out low for a face that is big and near. `darkness` works out how much low for each sample, and `gather` counts those faces by it. Error on a room with a black floor under goo: 4.02 to 2.37%. Trust fling 4.13 to 4.07%, column blocker 4.16 to 4.03%. Leaving these faces out altogether is far worse (13.5% on that room).
- vrad gives a map without visibility direct light only and adds a constant 0.1. We do not copy that.
- A light with `_directmode` 0 or 2 puts no light straight on surfaces. `_indirectmode` was not tested.

- An entity's `_minlight` is a floor under style 0 of its faces, in every set: `_minlight * 128` (confirmed on five brush entities, CE).

**Seams, both games** (confirmed on two CE maps, where error on those luxels drops about seven times on testchmb, and on six P2 maps, all better or the same): where a bumped face and a plain one lie in one plane and their luxels line up (same place, same `du` and `dv`), both get the average of the two. Each bump set becomes `(set + 0.577 * plain) / 2`. A few pairs that qualify are not averaged by vrad. Why is not known.

**Displacements.** Samples sit on a grid as wide as the lightmap, `(i + 0.5) / w`, and luxels on its corners, `i / (w - 1)`. A luxel mixes samples by `1 - d * d / (r * r)`. The best fit for `r` is one luxel diagonal in CE and 2.2 in P2. This is a fit to the output, not the known rule. Uneven ground gets up to 1.5 times vrad's bounced light from us. A flat one agrees within 2%. Ours is the right one: on five uneven displacements a separate slow sum that starts from vrad's own direct light gives 0.95 to 1.00 for ours, 0 to 0.80 for vrad, and 0.48 to 0.90 for vrad with `-chop 1 -dispchop 1`. At its usual settings vrad gives some displacements no bounced light at all.

Ours traces rays for bounces and vrad exchanges light between patches of several luxels, so vrad's bounced light is smoother in corners and under props, where ours is darker.

In an empty box, where the first bounce can be worked out exactly, ours is 0.42% off, vrad 2.06%, and vrad with `-chop 1` 1.05%. vrad loses 1 to 2.4% of the light at every bounce. We do not copy that. On trust fling, column blocker and catapult only 1.8 to 1.9% of our light lies outside both Valve's own result and vrad++'s finest.

## What stops light

Confirmed on two real maps.

- World brushes with contents solid, opaque or moveable (`1 | 0x80 | 0x4000`), without sky sides or sides that carry a displacement.
- Sky faces let light in: a ray that ends on one has reached the sky.
- With a `sky_camera`, that ray then goes on in the 3D skybox, from `camera + start / scale` and the same way, and must meet the sky there too. Points in the camera's own area skip this. Confirmed on sp_a4_finale4 (P2), whose moon is black for that reason. Not tested in CE. Rays from the air do not do it (assumed).
- Displacements, by their triangles, if their contents are solid, opaque or moveable like a brush's. Ground made of glass casts no shadow (confirmed with P2's vrad: error on `p2_disp` 2.2 to 0.14%).
- Static props without the no-shadow flag (`0x10`). With `-StaticPropPolys` they use the full mesh.
- Brush entities only with `vrad_brush_cast_shadows` (assumed).

Not done: see-through textures (`-TextureShadows`), props without `-StaticPropPolys` (vrad uses the collision model), `_shadoworiginoffset`.

A model's `.mdl`, `.vvd` and `.vtx` must carry the same stamp. Mounted games mix versions, and mixing them gives broken triangles that shade the whole map.

## Leaf ambient

Up to 16 samples a leaf, none in solid leaves. A sample is six colours (+x, -x, +y, -y, +z, -z) and a position in 256ths of the leaf's box. Confirmed: colours are light divided by 255, and each side is the cosine average of what rays from the point see, times reflectivity. Sides away from bright spots match within 5%. 

- Rays see walls that split the map (`onNode`) from behind too, with their light. Other faces are not there from behind, and the ray goes on. Props' bounced light follows the same rule. Better on every map tried.
- Places (P2): random ones in the leaf's box, from the `ran1` generator started again at 0 for each leaf, in the order x, y, z (`stream`). One outside the leaf or inside a solid brush is thrown away and the next three numbers are tried. The brushes have to be tested one by one, as detail brushes do not split the map: before this 1 to 5% of our samples lay inside walls, vrad has none. Error in a room with a detail wall: 19.6 to 0.33%.
- Directions: the 162 normals of Quake's table, in its own orientation (`ways`). Ours were mirrored before.
- How many places are tried: vrad cubes the leaf's width in players where it means width times depth times height. We take the larger of the two. vrad's own number scores closer to vrad (12 to 29% before the brush test) but worse against a dense sampling of narrow leaves.
- With these rules, against vrad on P2: trust fling 26.7 to 16.4%, column blocker 30.5 to 24.5%, catapult 38.7 to 28.3%. CE was not measured.
- At vrad's own sample places we are typically 4 to 7% off. Two percent of the samples hold a third to three quarters of the error. Most of those are next to glowing panels: vrad's lights lie exactly on the panel, so its test for a free line often fails there (all of them at one height on column blocker, only some at another). We keep that light and spread it over the panel's real size, so nothing next to a panel glows too much.
- The far larger sample count in vrad's maps is leaves of brush entities, which we leave empty (4,081 of 7,722 on column blocker).
- vrad gives the same samples and the same prop light on every run.

## Static prop light

Confirmed layout on 1,583 files. One file a prop in the pack: `sp_hdr_<index>.vhv`. P2 with LDR also writes `sp_<index>.vhv` (assumed).

| At | What |
|---|---|
| 0 | Version, 2 |
| 4 | The model's stamp |
| 8 | Flags: 4 in P2, 2 in CE |
| 12 | Bytes a vertex: 4 in P2, 12 in CE |
| 16 | Vertices in all |
| 20 | Number of meshes, then 16 blank bytes |
| 40 | A mesh: detail level, vertices, offset of its data, 16 blank bytes. 28 bytes each |

Meshes without vertices are left out. Data starts at 512. P2 holds blue, green, red and 255. CE holds three such colours, one for each bump direction, with 0 last (the order of the three is assumed). How vertex light is worked out and its gamma were not checked.

- P2: a vertex in a solid leaf takes the bounced light, and none of the direct light, from the place of the nearest vertex of its prop that is not in one, with its own normal (`aside`). Bounced and direct error on a prop half in a wall: 9.9 to 5.7%. Vertices inside detail brushes do not count as walled in vrad: moving those too was worse on every map. CE copies the nearest colour as before, not measured again.
- **vrad loses light here and we do not copy it.** Bounced light on props is short from faces that do not lie on a split of the map (`onNode` 0), which is what detail brushes make. The same slab in the same room counts for 1.02 of its light as a world brush and 0.60 as `func_detail`. On five props of catapult such faces count for 0.23, faces on a split for 1.07, and they make up half of what those props see. Ours gives the same light both ways. This is why our props are 12% brighter than vrad's on catapult. Which rays vrad loses is not known.

## Our own additions

Not in Valve's vrad. The names follow vrad++ where its page gives them. Nothing here runs unless it is asked for, and without it the output is the same bytes as before.

- **Ambient occlusion** (`-ao`, `-aoradius` 32, `-aoscale` 0.5). Rays spread by the cosine around the normal; each thing met at distance `t` counts `1 - t / radius`, sky counts nothing. All baked light at the place is multiplied by `1 - scale * closed`, before `_minlight`. `closed` in `ref.ts` is the slow version.
- **Projected lights** (`light_projected`, or a `light_spot` with `texturename`). The outer cone is half the angle of the picture's longer side. Alpha multiplies the light, `angles` rolls it. The picture is blurred to the size of the luxel. `through` in `beam.ts` is the slow version, without the blur. The world light keeps the plain cone and takes the picture's mean colour.
- A prop vertex can have no normal: 22 of 379,921 on sp_a2_trust_fling. A ray made from one is no number at all, meets every box and hangs the card. Any shader that builds ray directions from a normal has to leave such vertices out.

## Results

Error is the total difference over the total light.

| Map | What | Error |
|---|---|---|
| 28 tiny maps, 15 CE and 13 P2 | Point, spot, sun, falloff, bump, styles, smoothing | 0.003% or less once rounded the way vrad rounds |
| 5 tiny maps | Glowing textures | 0.3 to 0.6% |
| testchmb_a_15_d, 422 lights, CE | Direct light, 287 faces sampled | 1.0% flat set, 1.3% bump sets, half of luxels within 0.08%, bias +0.8% |
| janitor, 131 lights, CE | Direct light, 106 faces sampled | 1.1% flat set, 1.0% bump sets, half of luxels within 0.10%, bias +0.5% |

What is left on real maps is mostly thin slivers of a few luxels. Ten pipe and power box models in testchmb could not be loaded here and cast no shadow.

## Results on the graphics card

`light.ts`, full quality, against each game's `vrad -final -StaticPropPolys` with bounces. Luxels inside walls are left black as vrad does, to compare like with like.

| Map | Error | Bias | Luxel median | Luxel 95th percentile |
|---|---|---|---|---|
| janitor, CE | 3.1% | +1.0% | 0.9% | 23% |
| garden, CE | 3.7% | +0.9% | 0.5% | 19% |
| coop, CE | 6.1% | +2.1% | 0.0% | 18% |
| testchmb_a_15_d, CE | 6.2% | +1.7% | 2.4% | 68% |
| sp_a3_speed_ramp, P2 | 2.4% | +0.4% | 0.5% | 20% |
| sp_a2_trust_fling, P2 | 3.7% | -0.8% | 2.0% | 25% |
| sp_a2_column_blocker, P2 | 3.8% | -0.5% | 0.8% | 16% |
| mp_coop_paint_red_racer, P2 | 3.1% | -0.3% | 0.5% | 7% |
| sp_a4_laser_catapult, P2 | 4.4% | -0.9% | 0.8% | 20% |
| mp_coop_doors, P2 | 4.8% | -0.4% | 1.9% | 36% |
| sp_a2_laser_intro, P2, Valve's shipped map lit again | 8.0% | -3.0% | 0.9% | 29% |
| testchmb_a_15_d, direct light only | 1.1% | +0.5% | 0.0% | 3% |

Checked later on maps not used while writing it, with a separate checker:

| Map | Error | Bias | Luxel median | Luxel 95th percentile |
|---|---|---|---|---|
| janitor2, P2, new compile | 2.4% | +0.2% | 0.7% | 26% |
| sp_a4_finale4, P2, shipped map lit again | 2.0% | +0.7% | 0.5% | 21% |
| sp_a3_03, P2, same | 4.4% | +0.3% | 0.2% | 13% |
| sp_a2_fizzler_intro, P2, same | 4.8% | -0.6% | 0.8% | 28% |
| mp_coop_wall_intro, P2, same | 6.0% | -2.1% | 2.3% | 29% |
| sp_a4_finale1, P2, same | 7.4% | -2.0% | 1.7% | 47% |
| extra_test_course_0, P2, 20 switchable styles | 8.3% | +3.1% | 0.2% | 43% |
| theslope, CE, 41 light_rt | 2.1% | +2.1% | 0.0% | 0% |

Style 0 alone is 4.1% on extra_test_course_0. The rest is choice: where more than three switchable styles meet, we keep the brightest three and vrad keeps others, even over one that reaches 596. vrad also drops a style from some faces that have room for it. Why is not known.

LDR scores the same as HDR on P2. Nearly all of what is left is bounced light in corners, on slivers and on uneven displacements. The likely causes are vrad's coarse patches and models that could not be loaded. Neither is proven.

Props on P2, same maps: 6.5 to 11%, catapult 20% (ours 12% brighter, see Static prop light). CE: garden 17%, janitor 16%, coop 33%. Air: 16 to 28% on three P2 maps (vrad++ 11 to 19%), 39 to 67% on CE measured before the last changes.
