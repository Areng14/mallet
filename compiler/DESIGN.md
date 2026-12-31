# Mallet's own compile steps

`vbsp` stays Valve's. Mallet adds a clean-up before it and replaces the two steps after it.

    map.vmf -> optimizer -> temporary .vmf -> vbsp -> vis (Go) -> light (WebGPU) -> .bsp

Valve's `vvis` and `vrad` stay available. A step that cannot handle a map must fail with a clear message and leave the `.bsp` untouched, so the caller can run Valve's tool instead. Never write a file that is only partly right without saying what was left out.

## While the user is away (from 30 December 2026)

Nobody can log in again after a crash, so not crashing the PC comes before speed and before finishing.

- Start every graphics job (Electron with WebGPU, mray, vrad++) with `python C:/Users/ADMIN/AppData/Local/Temp/claude/s/191465819770/scratchpad/guard/gpu.py <program> [args]`. One runs at a time. If it refuses, stop and report. Never work around it.
- No Ultra lighting of real maps. Ultra only on the small test maps.
- At most two heavy programs at a time, each under 12 GB. A guard stops what goes over, graphics jobs over 4 minutes, and all graphics work after a driver error. Its log is `guard/guard.log` in that folder. Find the cause before running a stopped job again.

## Pieces

| Piece | Where | Output |
| --- | --- | --- |
| Optimizer | `src/core/optimize.ts`, pure TypeScript, no file access | `optimize(data: MapData, opts): { data, report }` |
| Vis | `compiler/vis/`, Go, standard library only, no cgo | `dist/mvis.exe` |
| BSP files | `src/core/bsp.ts`, pure TypeScript on `Uint8Array` | `readBSP`, `writeBSP`, typed readers per lump |
| Light | `src/light/`, TypeScript and WGSL, run in a hidden Electron window | called from `electron/light.ts` |

Games: Portal 2 (BSP 21) and Portal 2: Community Edition (BSP 25). Check the version of every lump that is read. Refuse unknown versions.

## BSP rules

- Lumps that are not understood are copied byte for byte. Keep 4-byte alignment, the map revision, the lump `fourCC` and version fields, and the game lump's absolute offsets, which must be corrected when it moves.
- Lumps may be LZMA compressed. Refuse them for now.
- Write to a temporary file beside the target and rename it.

## Vis rules

- The answer may say "visible" too often, never too rarely.
- Results must not depend on thread timing.

### How `mvis` works

Steps, in `compiler/vis/`:

1. `facing`, `tighten` (`base.go`): which portals can face each other at all, then which are joined by a chain of portals that can. The table stays the same seen from both ends (`mirror`), and later steps rely on that.
2. `rays`: lines that really join two clusters. They prove a pair visible, so nothing exact has to look at it.
3. `share` (`vis.go`): a pair has two ends and needs only one to look. Portals that settle much for their cost go first and take their pairs from the others.
4. The funnel (`funnel.go`): one wide region per portal for all chains that reach it, nearest portals first. It clears most pairs at once. Rays along the ways it found prove many of the rest.
5. Duels (`duel.go`): one pair at a time. Only what lies in the hull between the two portals counts. If the chains through that are too many, the larger portal is halved and both halves are tried. A pair counts as visible when a ray gets through, or when chains reach it from both ends. The step limit per pair grows from round to round (3,000, 30,000, 300,000); what is still open then stays visible.

Work runs in waves. What a wave finds is used only after it, so the answer does not depend on the number of threads. The one exception is the time limit (`-seconds`, 900 by default): when it is reached the answer is looser, still safe, and the log says so. With too little free memory for three tables of portals, a pass without tables gives a looser, safe answer.

Things learned:

- Corners of slanted portals come rounded and lie up to 0.00007 off their plane in the maps tried. Planes built from them are moved out by that much (`portal.off`), or real views get lost.
- `mbsp` can leave leaves thinner than 0.01 unit on slanted walls. When the portal file is compared with the map, a leaf's box within one unit is enough.
- A portal file that lacks a portal between clusters that touch is refused. That is meant, since it could hide what is visible.

Measured on 30 December 2026 with 8 threads on a busy computer: Laser catapult 1.5 to 1.7 s, before 7 to 10 s. vbsp's build of it 0.84 s, against 214 s for Valve's `vvis`, with the same average number of clusters visible (393.42). A decompiled map with 13,652 portals 20 to 33 s, before 498 s. `-check` found nothing wrongly hidden, while Valve's `vvis` hid some pairs that rays prove visible on two of four maps.

`mvis` plans for at most 6 GB, or 3/4 of the free memory if that is less (`-memory <MB>`). When short it uses smaller portions and fewer threads first, and only then the looser pass. The finished file is flushed to disk before it replaces the old one. A separate ray checker tried 443 maps with 2.6 billion rays and found nothing visible hidden, apart from views with under 0.0005 units of room in random slanted worlds.

To check a change: `go vet .`, `go test .`, `mvis -check 2000 map` (must report 0 hidden) and `mvis -diff other.bsp map` (average visible must not grow, and rays must prove nothing in "only there").

## Light rules

- Compare against Valve's `vrad` on the same `.bsp`, in linear light. Report the median and 95th percentile error, not only an average.
- Results must be repeatable from run to run.
- Keep each GPU submission short, about 50 ms, so Windows does not reset the driver and the desktop stays usable.

### Lighting options and extra lights

`src/light/options.ts` reads what is typed for the lighting step. Names follow Valve's vrad and vrad++. It returns three things: what applies to mrad, what Valve's vrad can be given if it has to take over, and notes for the user. With nothing typed, the output is byte for byte what it was.

- **Ambient occlusion** (`-ao`, `-aoradius` 32, `-aoscale` 0.5, `-aofacesamples`, `-aopropsamples`, `-aodebug`) is off at every quality unless asked for. It multiplies all baked light on faces and props. It stays off for Ultra on purpose: bounced light there already darkens corners. In a test room, 0.25 took a floor edge that should be at 99% of the open floor down to 92%, and it looks like a line drawn along the edge.
- **Projected lights** are `light_projected`, or a `light_spot` with `texturename`. The outer cone sets the size of the picture's longer side, alpha dims it, and roll turns it. The picture is blurred to the size of a luxel. Portal 2 does not know the class, so it becomes `light_spot` in the finished map, and light on moving things uses the picture's mean colour in a plain cone.
- **Other lights and keys:** `light_directional`, `_light_radius` at every quality, `vrad_model_cast_shadows` on models that move, and `_lightsrad` on the world.
- **No limit on lights.** 12,000 in a small room take 2.4 seconds at Full, and 8,109 on sp_a2_trust_fling take 42.5. `-minlightcullintensity 0.01` brings the second to 29.3 seconds and loses 0.8% of the light. What the game itself accepts is not checked.
- **Rays need a real normal.** Some models have vertices without one. A ray built from it is not a number, meets every box in the tree and hangs the graphics card, which happened once while this was written. Any shader that builds ray directions from a normal must skip such vertices.

Checks: `npx vitest run tests/light`, and `node tests/light/gpu.mjs --features` for the parts on the card. `node tests/light/gpu.mjs <map> <out> -- -ao` lights one map with typed options.

### How close `mrad` is to Valve

**Being further from `vrad` does not mean being less right.** The totals below made `mrad` look worse than `vrad++`. Looked into on 30 December 2026, the gap has three parts, and none is a fault to fix:

- Places inside walls: `vrad` and `vrad++` leave them black, `mrad` fills them from beside. On column blocker and catapult about 19 in 20 cannot be seen at all, on trust fling about half. With them left black too (`asVrad`) and scored against `vrad++` with `-chop 1`, `mrad` is 2.9, 2.1 and 2.5% off (trust, column, catapult) and plain `vrad++` 2.3, 2.1 and 2.8%.
- Goo: on trust fling and column blocker `mrad` matches Valve's `vrad`, and `vrad++` differs from both. That is the rest of trust fling's 2.9%.
- Bounced light: a slow trace on the processor, fed with each tool's own direct light, gives the first bounce at about 1,100 random places away from goo and face edges. `mrad` is 4.6 and 4.0% off it (trust, column), `vrad++` 10.8 and 10.1%, `vrad++ -chop 1` 9.6 and 6.6%. The trace reads the map with `mrad`'s own code, so a mistake in reading would not show.

So do not tune `mrad` towards a lower score against `vrad`. Score against the slow trace.

Measured on 30 December 2026 at Full against `vrad -final` on trust fling, column blocker and laser catapult. Faces: 4.1, 4.0 and 5.5% off, `vrad++` 1.5, 1.3 and 0.9%. Air: 16, 25 and 28% off, `vrad++` 11, 11 and 19%.

- Faces: most of the rest is light that Valve loses. In a box that can be worked out exactly, the first bounce of `mrad` is 0.4% off and that of `vrad` 2.1%. 0.6 to 1.3 points come from places inside walls, which `vrad` leaves black and `mrad` fills. This is not copied.
- Bumpy displacements and props beside a `func_detail` get too little bounced light from `vrad`. This is not copied either.
- Air samples use the same places as `vrad` and are never inside a detail brush.
- Unlit faces under goo or behind glass count for less than they fill, as in `vrad` (`darkness` in `light.ts`). Measured in Portal 2 only.

### How `mrad` saves time


- **Both ranges share their work.** `prepare()` in `light.ts` builds everything that does not depend on lights once: trees, samples, buried places and pipelines. `solve()` runs for each range. Where LDR and HDR have the same lights and glow, the second range takes the first one's result under its own file names.
- **Extra trees.** Sky faces have a small tree of their own (`Job.sky`). A ray to the sky meets that first, then only asks whether anything is in the way before that distance. Lit faces that do not lie on something solid, such as water, are in `Job.loose`; the others are only looked for near where the ray ends.
- **Shadow rays try the last blocker first** (`held` in `shaders.ts`).
- **Rays lie on a lattice** (`lattice.ts`). It is chosen so that no two rays line up along an upright or level line, because edges of walls run that way and would count many rays at once. A lattice picked only for even spacing had visible outliers (up to 21 of 255 on lf16_m). Every second ray must be a good set too, since bumped faces split their rays in two kinds. Each point moves the lattice by at most one cell, so neighbours look almost the same way at the same time.
- **Bounces.** Each round uses 32 or more rays, always the same ones, so all that changes is light still on its way. `TALLY` adds up the change on the card. Once each bounce adds a steady share of the one before, `LEAP` adds the rest of that sum at once. This is skipped where a low `-bounce` limit would cut the sum short. The last bounce gets the full number of rays.
- **Ray counts did not change.** 2,048 final rays at Ultra were tried, but were slightly worse than the old Ultra on two of four small maps.
- **`Gpu.run`** can chain several rounds without a pause. The length of a turn is the same: 16 ms, two in flight. Do not raise it, the card is also the user's display.

Full is no longer byte for byte the same as before where light bounces. It is closer to a reference with many more rays on average. With `-bounce 0` it is unchanged.

When timing, check free memory first. One Ultra run lost the graphics card while the PC was running out of memory; the cause is likely but not proven.

`mrad` does its processor work on up to six threads and overlaps it with the card. The card opens while the map is read, and light on props and in the air fills the gaps between the other steps. The result is the same to the last byte whatever the number of threads. `MALLET_THREADS=0` turns the threads off.

Measured on 30 December 2026 on an RTX 5070 with an i9-14900K, in turns with `vrad++`, median of 4 runs at Full and 3 at Fast, for column blocker, trust fling and laser catapult. Full: 1.3, 1.4, 1.6 s, `vrad++ -final` 1.4, 1.4, 1.7 s, so about even. Fast: 1.1, 1.1, 1.2 s, `vrad++ -fast` 1.3, 1.2, 1.8 s. Ours leaves out starting Electron and opening the game's files, which Mallet has done already. On WebGPU the same maps take 4 to 6 s at Full, so `vrad++` is well ahead there. The largest delay left on ray tracing hardware is opening the card, about 0.3 s.
- Each displacement looks for neighbouring samples through cells of about its own reach. With one cell size for the whole map, a single rough patch with 264 unit luxels made `sp_a3_01` spend 25.8 s here instead of 2.8 s.

## Sealing leaks

Built in `src/core/seal.ts`, on unless `CompileJob.mseal` is false. `electron/optimize.worker.ts` runs it and `mopt` on a copy, with a time limit. If `vbsp` still leaks and the first look found nothing, `compile()` looks again with `leaks: true`, without `mopt`. If the copy cannot be built, the map is built as it is. The rules below were the plan; the code's comments say what was built.

Asked for by the user. Runs on the temporary copy, before the optimizer, and reuses its flood.

- Find where the flood reaches the void, and treat even tiny gaps between brushes as holes.
- Small hole: fill it with a nodraw brush on the void side, or the sky texture where the hole is in the sky. It must not stick into the playable space.
- Large hole, or an entity outside the map: do not guess. Report it and point to it.
- `func_detail`, displacements and brush entities do not seal, so a "wall" made of them needs nodraw behind it.
- Compile with the real `vbsp` to confirm the leak is gone. List every patch in the results so the user can go to it.

## Cubemaps

Asked for by the user. `src/core/cubemaps.ts` places them, as part of `mopt`, and `src/light/cubes.ts` with `electron/cubes.ts` draws them after the lighting, in a thread of its own (`cubes.cjs`).

- Placing: flood the map from its entities, stand on every floor every 96 units, and add the spot that serves the most places in sight within 1024 units, at eye height and away from walls. Cubemaps the map already has, also in instances, count first and are never moved. Nothing is added to a map that leaks or has a cordon.
- Drawing: `vbsp` leaves a black file for each cubemap, and the game shows that until `buildcubemaps` is run. Mallet draws them itself from the lit map with rays: faces with their texture and HDR lightmap, antlines, signs and other overlays (`decals.ts`), displacements, static props and still models with the light in the air, glowing materials, water and the fog a player starts with. Only the HDR files are filled, as in Valve's own maps.
- Checked against the cubemaps in Valve's `sp_a2_column_blocker` and `sp_a2_trust_fling`: the six faces lie the same way, and in test rooms brightness is within about 10 percent. Not drawn: moving lights, particles, the sky and what moves in after the map starts.
- Without HDR lighting nothing is drawn. Running `buildcubemaps` in the game still works and replaces them.

## Packing

Built in `electron/pack.ts` and `src/core/assets.ts`, and the last step of `compile()`. On with full lighting, or with "Pack custom files" in the Compile window, and always for a project.

Asked for by the user as an important step. A shared map must carry every custom file it uses.

- Automatic, and only when needed: find files the map uses that do not ship with the game, and put them in the `.bsp`. Never pack the game's own files.
- With HammerAddons installed and `auto_pack` on, it already packs. It leaves some files out, so Mallet still packs afterwards. Files already in the map are never added again.
- Follow references: a material's textures and included materials, a model's `.vvd`, `.vtx`, `.phy`, materials and gibs, sounds and sound scripts, particles, scripts, skybox, overlays, and files named in entity settings and outputs.
- Local test compiles do not need it. Always do it on full builds, and offer it on fast ones.
- Files Mallet cannot find are listed with what uses them.
- List what was packed and its size. Add files after everything else that writes the pack, keep what is in it (`mrad`'s prop lighting, cubemaps), and check the zip afterwards.
- Test by loading the map's files from the `.bsp` and the game's own folders only.

## Compile cache

Asked for by the user. Built in `electron/cache.ts`, tested by `tests/cache.test.ts`. Automatic; "Compile from scratch" in the Compile window skips it once.

- `vbsp` and HammerAddons take seconds, so they always run when anything changed. What they produce decides whether visibility and lighting can be reused, so nothing has to guess what an edit to the `.vmf` affects.
- Nothing changed: the last finished map is put back and nothing runs. The key covers the map without editor-only parts (`mapversion`, cameras), every instance, the options, the tools and Mallet's own files, HammerAddons' settings, and the name, size and date of every file the game mounts. Compiles that ended with a warning are not kept, so the warning shows again.
- Visibility and lighting are keyed by the compiled map (every lump, static props, packed materials and models), the options, the tools, and the game's materials, models and `.rad` files. Logic entities and output connections are left out, unless a light points at the entity. Visibility also ignores lights and props.
- A stored step is what it changed in the map, and is put into the new build. A step that changed the entities, failed, was stopped, or fell back to Valve's tool is not stored.
- Two things differ between identical builds and are ignored: stray memory `vbsp` leaves in the lighting origin of static props, and the order of the `func_instance_io_proxy` entities HammerAddons writes.
- The game's files are looked at by `compiler/stamp` (`mstamp.exe`, Go), about half a second for 160,000 files. Doing it inside Mallet was too slow next to texture loading. Without `mstamp.exe` nothing is reused.
- Each file holds its key and a checksum. Anything missing, damaged or unclear means the step runs. Kept in Mallet's data folder, 2 GB at most, oldest maps dropped first.
- `mseal`, `mopt` and packing are covered by the same keys.
- Later: `mrad` could redo only the lighting that can have changed, or keep its ray tracing trees.

## Where `vbsp`'s time goes

Asked for by the user. This only measures. The remake is described under "`mbsp`".

Portal 2's `vbsp` on five maps with a warm file cache, while a low priority `vrad` ran beside it: `doors` 1.1 s, `trust` 2.4 s, `column` 2.7 s, `catapult` 5.1 s, a rotated 3.4 MB map with 1244 static props 8.1 s.

- Placing static props is what grows: about 5 ms a prop, 3.6 of 5.1 s on `catapult` (607 props) and 6.3 of 8.1 s on the map with 1244.
- Starting and reading the map takes 0.2 to 0.8 s, collision 0.15 to 0.35 s.
- Nearly all of it is computing on one core. Windows' own share, which includes looking for files, is 0.2 to 0.5 s, so fewer file searches would save little.
- Not measured: Community Edition, a cold file cache, a quiet computer.
- A remake would save a few seconds at most, and the compile cache already skips `vbsp` when nothing changed. Speed alone is no reason for one.

### The steps around the main tools

With the three main tools fast, `mopt` and the reflections took most of a compile. Both give the same files as before, checked on 730 maps for `mopt` and 8 lit maps for the reflections.

- `Rays` in `src/core/flood.ts` holds the tree of cells as plain numbers and skips parts without walls. `mopt`'s sight check and the placing of cubemaps use it. `mopt` also remembers which row of brushes came to which place, as a repeat changes nothing.
- `Bvh.nearest` in `src/light/bvh.ts` looks in the nearer half first. Of triangles just as near, the first in `order` counts, and the tree puts them in the order full sorting would. Change neither on its own, or pictures differ.
- Up to 6 threads draw reflections, each taking the next cubemap nobody has begun. The first thread draws whatever a failed one leaves behind.

A whole compile at Full on 30 December 2026, HammerAddons and packing included: trust fling 11 to 8 s, column blocker 12 to 9 s, laser catapult 31 to 17 s. The PC was in light use, so these vary by a few seconds. Of what is left, HammerAddons takes 2 to 4 s, the reflections 2 to 3 s, and `mopt` 7 to 9 s on laser catapult, where it has the most brushes to weigh (1 s on the others).

On 31 December 2026 the step that seals, optimizes and places cubemaps went from 7.8 to 2.3 s on laser catapult, with the same output on about 640 maps:

- `src/core/trace.ts` holds `mopt`'s sight check on plain shared arrays, and `electron/crew.ts` shares it among up to 8 threads. Each takes the next look nobody has. Which thread finds a new place first is chance, so `sight` puts the parts together in the order of the looks and numbers new places as one thread alone would. Keep that, or the result changes from run to run.
- If a helper fails or is late, one thread does it all again.
- Places for cubemaps are found by another thread meanwhile. They go by the walls alone. `func_detail` counts as wall for what can be seen and where one fits, but not for what is inside the map: cells cut along detail brushes can be slivers that lead through a wall, and that made `sp_a1_intro4` and `sp_a2_laser_intro` look open.
- Maps under 300 brushes use one thread, as starting others takes longer.

## The goal: Tools++

The user wants these tools to be on par with or better than Tools++ (ficool2's `vbsp++`, `vvis++` and `vrad++`), not just Valve's. From its page on 30 December 2026, last updated 23 December 2026. It names Portal 2 as supported. 

- Ahead there: `vrad++` uses the card's ray tracing hardware, which WebGPU does not give `mrad`. It also has ambient occlusion, projected lights, many options, and no light limit. `vvis++` claims 1.5 to 28 times Valve's speed.
- `vbsp++` raises many limits, builds the tree on several cores, builds collision with Box3D, and adds entities such as `func_detail_blocker`.
- Both have: soft lights, light and shadow through textures, lighting on the card.
- Only seen in Mallet: sealing leaks with patches, cubemaps drawn while compiling, cubemaps placed by themselves, light off props onto other surfaces, reuse of steps when little changed. The page does not mention these, which is not proof that they are missing.

### Native rewrites

Asked for by the user on 30 December 2026, who also said that it should work on any PC.

- Lighting: `compiler/rad` (`mray.exe`), in Go, using Direct3D 12 ray tracing through the cards of any maker. The order is ray tracing hardware, then WebGPU, then Valve's `vrad`. WebGPU therefore stays and must keep working.
- Geometry: `compiler/bsp` (`mbsp.exe`), in Go. See "`mbsp.exe`" below. The order is the program, then the TypeScript version, then Valve's `vbsp`.
- Working well on AMD and Intel cards is a goal of its own. Nothing that only NVIDIA has goes on the main path. This PC has only an RTX 5070, so other makers count as untested until `mray -selftest` has run on one of their cards.
- No program may need a certain processor feature, card or amount of memory without a way to go on without it.
- First timing against Tools++, on a busy PC, whole program: `vbsp++` 1.1 to 1.7 s against 2.8 to 5.3 s for `mbsp` started alone. `mvis` 1.8, 0.4 and 1.9 s against 2.2, 0.8 and 8.5 s for `vvis++` (trust fling, column blocker, laser catapult). To be repeated on a quiet PC.

## `mbsp`

Asked for by the user on 30 December 2026. The user made it the default later that day. Valve's `vbsp` is the other choice, and takes over by itself when `mbsp` cannot build a map. Portal 2 (version 21) only at first.

Order of work, each part compared with `vbsp` on the same map:

1. World brushes: planes, brush sides with bevels, overlap removal, the tree, portals, flood fill for outside and leaks, faces, vertexes, edges, texture data, leaves, clusters and the `.prt` for `mvis`.
2. Entities: the entity lump, brush entities as models, `func_detail`, areas and area portals.
3. Collision (`PHYSCOLLIDE`). Without it props and portals fall through floors, so a map is not playable before this.
4. Then instances, displacements, static props, overlays, water, cubemaps and detail props. A map with anything not yet supported is given to `vbsp`, with a line in the log that says why.

State on 30 December 2026: also instances (`src/core/instances.ts`), static props (`electron/mbspprops.ts`), overlays, water, areas and area portals, visclusters, hints, cubemaps and leaks. `src/core/mbsp.ts` builds the map, `src/core/collide.ts` writes the collision shapes, `electron/mbspmats.ts` reads what vbsp takes from materials. `unfit` names what sends a map to `vbsp`.

Compared with `vbsp` on sp_a2_trust_fling, sp_a2_column_blocker and sp_a4_laser_catapult:

- Brushes, models, area portals, static prop settings and overlay settings are the same, apart from rounding. Every collision piece of `vbsp` is there, plus 2 to 11 more that lie inside others. Random points agree on what is solid, apart from three that lie in solid rock.
- Fewer faces (3460, 3133, 3402 against 3949, 3501, 4151) and fewer clusters (409, 509, 665 against 505, 523, 697). Maps in the open can have more clusters: sp_a1_intro1 has 1172 against 844.
- 0.2 to 0.6 s started alone on a busy PC, about 1 s in a compile.

Things learned: faces list their corners clockwise and portals counter-clockwise. A detail does not shape the tree; its faces have `onNode` 0 and it is only listed in the leaves it touches. Brushes of an entity are kept around the entity's origin. A clip brush is always a detail. A side counts as `thin` at 16 units or less. The six sides along the axes come first in a brush.

Checks: the solid and empty places are the same as `vbsp`'s at many random points, face area for each material is the same, `mvis` and `mrad` accept the result, and Portal 2 loads it.

### The tree and the faces of `mbsp` (src/core/mbsptree.ts, src/core/mbsp.ts)

mbsp grows two trees for the world.
1. The first is cut only along solid structural sides; sides buried in another brush are skipped. Each room is shut or open by whether its middle lies in a solid brush. Flooding from the entities (origin plus 1 unit up) shows what is inside, and gives the leak line.
2. The second is the one written. It is cut only along the parts of sides that can be seen from inside: hints first, then liquids, then the rest. A room is shut where the first tree says so. A part with nothing open in it becomes one solid leaf that holds all its brushes.
Both must hold the same open volume to within 2 in 10,000. If not, a surface was missed and the second tree is grown again from all sides.

Rules:
- A sheet closer than 0.11 to a wall of a room does not cut it (vbsp uses 0.1).
- Openings with fewer than three edges over 0.2 do not leak, as in vbsp. A wide slit thinner than 0.2 can only be crossed straight through, not used to get around a wall.
- If no entity is in open space, places 0.2 beside them are tried. If that fails too, the outside is kept and a warning is given.
- Places with more than 40 sheets are first cut into 1024 unit columns. Finished rooms are cut again: 448 units along all axes where more than half of what surrounds them is shut, otherwise 1024 along x and y. Not inside a func_viscluster, and not when the whole inside fits in 1024 units. 4096 in the open gave fewer clusters but looser visibility than vbsp on sp_a3_03.

**Faces**

- A side is one face again after the tree has cut it, split only between areas, between pools and at 32 light squares. If it lies on more than one node it is written like a detail face (onNode 0, listed by its leaves only). Sky and water stay on their nodes.
- Hidden parts are cut out of a solid brush's face only if that saves at least one light sample for each face it adds.
- Neighbours of different brushes are joined when plane, texture, smoothing, detail, area and pool are the same and the result is convex and fits one lightmap. Sides named by any entity's `sides` key are left alone, so overlays and the like do not spread.
- On a shared plane only a solid brush or a drawn see-through one hides another. Hints and clips hide nothing.
- An areaportal's opening lies where the door's rooms meet the second of its two areas, as in vbsp.

**Lumps 22 and 23**

FACEBRUSHLIST has a u16 count and a u16 number for each face. With count 1 the number is the brush. With more it is the start in FACEBRUSHES, a list of u16 brush numbers. Displacements have 0xffff.

**Speed**

About 0.25 s for a Portal 2 chamber and 0.6 s for a map with 6500 objects on a quiet PC. Points, planes and textures are found by number, not by text. Details are compared only with those nearby (Bins). Cutting a flat piece copies it only when something is cut off. It runs on one thread, and the same map always gives the same bytes.

Checked in Portal 2 on column blocker: world faces without a node look the same as with `vbsp`.

**Openings beside thin wedges.** Two planes that are almost the same leave a wedge between them. An opening is divided along other planes from 0.001 units on, as in `vbsp`. With 0.02 a short one that crossed such a plane went to one side whole, and the other side touched a room with no opening in between. The game could then hide one from the other. `mvis` notices this, refuses the map, and `vvis` takes over, as on `sp_a3_jump_intro`, where that took minutes instead of 0.9 s.

### Displacements in mbsp (src/core/mbspdisp.ts)

mbsp builds displacements itself. All of this was measured from vbsp's output for version 21.

- **The brush disappears.** If any side of a brush is displaced, the brush, its brush sides and its other faces are left out. It does not seal the map or cut the tree. Only the displaced faces stay, at the end of the world's faces, in no leaf, with no smoothing groups. `dispinfo` in BRUSHSIDES is always 0.
- **Where they work.** In the world. func_detail counts as the world (vbsp stops with an error). In other brush entities they are made flat, with a warning.
- **Light size** follows the length of the sides, not the texture: `int(longest side / step) + 1`, with a whole number for the step. The game takes at most 125 along a side. vbsp stops above that; mbsp makes the light coarser and warns.
- **Elevation** is ignored, as in vbsp. Offsets are added to normal times distance.
- **Neighbours** are matched on the flat corners, whole side to whole side or to half a side. Two that touch only at a corner must also touch there after being moved. vbsp misses some of these, apparently from rounding; mbsp lists them.
- **Allowed points.** A point that a coarser neighbour lacks is dropped, along with everything that builds on it. Dropped points are moved onto the triangle that covers them.
- **Samples.** Each light sample stores the first triangle, in the game's own order, that holds it, and its place in it as three bytes.
- **PHYSDISP** holds a closed convex hull per displacement, two for power 4, cut at the middle row. Triangles and edges that belong to the surface come last. Numbers are bytes, so a hull has at most 87 corners. vbsp has no such limit and writes broken hulls for some bumpy power 4 displacements. Hulls are written whatever the flags say, as vbsp does.
- **Known difference in light.** With bounces, mrad is brighter than vrad in rooms with bumpy displacements. Direct light agrees (0.36% total error on the test map). vrad seems to lose the light that bounces off a bumpy displacement: a 60 unit bump on the floor dims its ceiling by over a quarter, while mrad's stays the same.

Tests: `tests/mbspdisp.test.ts`.

**Too many light samples.** The game stops with "Bad surface extents" when a displacement has more than 125 samples along a side. The spacing is cut to a whole number, and 13 can come out as 12, so `mbsp` widens it until the result fits. `finer` measures the real edges of a side: the three plane points of a decompiled map need not be corners. Flat faces of 33 and 34 samples are normal, also in Valve's maps. An error like this shows as a frozen game in tests, since it waits for a click on its message.

### The less common things in `mbsp` (src/core/mbspextra.ts)

**Material switches** (electron/mbspmats.ts). The order was measured with every pair of switches. The first of these that is set decides alone: sky, 2D sky, hint, skip, origin, clips, nochop, trigger, nolight (not for water). Everything else adds up. A brush takes its contents from its first side; from the other sides only see-through, liquid and ladder count. A clip brush is a clip on all sides. Slime is a liquid like water. Slime, and brushes that block sight or are not solid, are drawn from inside too. $vertexalpha and shaders that always blend count as see-through.

**Detail props.** The list is the worldspawn's detailvbsp, or detail.vbsp, first loose in the game's folder, then in its packs. For the same face the props are exactly vbsp's: the same random numbers, started from the side's number, so builds repeat. Three differences are on purpose. Further pieces of one side start from another number, so their patterns do not repeat. Brush entities grow nothing, because vbsp leaves those props near the middle of the map. Fields that vbsp fills with stray memory are 0. On terrain a prop stands on the flat triangle under it, not on a smoothed slope.

**Occluders** are in no model and in no brush count. Only their sides are written, without the parts another brush of the same occluder covers. The area is the one most corners are in, and more than one gives a warning.

**Ladders.** func_ladder is written as func_simpleladder, the way vbsp writes it.

**Shore overlays** (info_overlay_transition) go to lump 50, numbered after the usual overlays, from 513.

**No dynamic shadow** is the top bit of a face's primitive count.

**Blends on brushes.** A WorldVertexTransition material on a flat side becomes maps/<map>/<material>_wvt_patch, a LightmappedGeneric with only the first texture. A cubemap patch goes on top of it.

**Models with prop_data** cannot be static or detail props unless they say allowstatic, as in vbsp.

**Skip sides** only stay out of the cutting when the brush is not solid. A solid brush with skip sides once opened the map.

**Limits.** mbsp only stops at what engine.dll takes (overGame): 8192 brushes, 1024 brush entities, 12288 texture placements, 2048 textures, 256 areas, 1024 area portals, 2048 displacements, 511999 face edges, and 65536 where the file has 16-bit numbers. vbsp's own limits (1024 textures, 256000 edges, 512 overlays) do not count. If a coarser light grid would help, the map is first built again with one.

**Instances.** ??? is what Hammer writes for a value nobody filled in. It takes the default in the instance's func_instance_parms and otherwise stays as it is. Of two values for one name the last counts. A name without a value is ignored. The FGD's defaults are never used, as in vbsp.

**What still goes to vbsp:** an instance that holds itself, instances when the FGD cannot be read, and maps over the game's own limits.

### `mbsp.exe`

The geometry step exists twice: in TypeScript (`src/core/mbsp.ts`) and in Go (`compiler/bsp`). Both must give the same bytes, and `tests/mbspgo.test.ts` checks it. Whoever changes one changes the other. The TypeScript version stands in when the program is missing or fails, and the log says so when it failed.

The program reads the map, its instances and the entity list itself, then asks Mallet once what the materials and models are like, since Mallet has the game's packs open. They talk over the program's input and output, in messages with their length in front. Nothing is put in place until the whole map is built. Numbers, rounding, text and sorting follow JavaScript exactly (`js.go`, `trig.go`, `timsort.go`), and the number of threads never changes the result.

- A sort must compare one number per item. Four numbers added in turn once rounded so that the order contradicted itself, and V8 then gave one of two files.
- Paths are cleaned before Windows gets them in its long form, which takes no `/`.
- A displacement whose power is not 1 to 4 sends the map to `vbsp`.

Measured on 30 December 2026, with the PC in light use. The step inside Mallet, materials included: 0.17 s for trust fling and laser catapult, 0.57 s for the TypeScript version. In a compile the log says 0.2 to 0.4 s. `vbsp++` as a whole program takes 0.7 to 1.0 s and `vbsp` 2.4 to 4.6 s, but both open the game's files each time.

### Rules learned in the game and its tools

- Every model starts at a node, also one made only of clips, whose tree would be a single leaf. HammerAddons cannot read the map otherwise.
- `electron/ownbsp.ts` gives `mbsp` three minutes. After that the map goes to `vbsp`.

### Checked in Portal 2 on 30 December 2026

The same map from both tools, camera held at the same place: column blocker, trust fling, decompiled sp_a1_intro1 and an underground map with 188 displacements, and a small room with slime, a displacement, a 48-sided pillar, glass around a grate and an occluder. They look the same, and a player dropped on ground, pillar and glass comes to rest at the same height. Not tried: climbing a ladder, water in a func_detail, hundreds of overlays.

### Still open

- `world_mins` and `world_maxs` differ from `vbsp`'s on column blocker and laser catapult.
- Of two equal overlapping brushes that fall into the same number of pieces, `vbsp` sometimes shows the later one. `mbsp` always shows the earlier one.
- The map reader takes a texture scale of 0 as 0.25, `vbsp` as 1.
- The decompiled sp_a1_intro1 is open to the void, but only into a 1024 unit column without brushes, which `vbsp` and `mbsp` take for solid rock. `mopt` and the cubemap step call that a leak and change nothing, which is safe.

## Planned after the `vbsp` timing: ray-traced 3D view

Asked for by the user. Do not start until the `vrad` tracer has been checked.

- A view mode in Mallet's 3D view that shows real shadows and bounced light while editing. It starts grainy and clears up while nothing moves.
- Reuses the tracer, materials and light formulas in `src/light/`, so the view and the compiled map agree.
- Works from the open map, not a `.bsp`: build the scene from brushes, displacements and props, and update only what an edit changed.
- Moving the camera, a light or a brush restarts the picture. Editing must stay smooth, so keep GPU work short and lower the resolution while moving.
- Without WebGPU, the mode is unavailable and says why. The normal view is unaffected.
- Check it against the compiled lighting on the same map, from the same camera.

## Two looks: Valve and Mallet

The user asked for "full valve and full mallet". `CompileJob.look` and `LightOptions.look` are `valve` or `mallet`; `richer()` in `src/light/light.ts` decides. Quality still says how thorough the light is. The compile window offers Fast, Full Valve, Full Mallet, Ultra Valve and Ultra Mallet in one list (`LIGHTS` in `src/core/expert.ts`). The user chose Mallet's look as the default for Full and Ultra (`lookFor`); Fast has Valve's. The light code by itself, without a look, still gives Valve's at Full, so tests against `vrad` need no option.

- `valve` is what is matched against Valve's `vrad`. On six small maps its files did not change by a byte when the looks were split.
- Ultra with `valve` keeps sharp lamps and solid grates as in `vrad`, with Ultra's rays, 4-unit grid and 64 pixel cubemaps. Tried on small maps only.
- `mallet` has Ultra's effects at the ray counts of the chosen quality: lamps with a size, light through grates and glass, light off props, and fitted light in the air. At Full the map also gets a sample every 8 units (Ultra: 4), and `coarsen` widens the grid again where that looks the same. Fast keeps the normal grid.
- The user wants light through grates on Full and lower too. Full has it with Mallet's look, and Fast always (`argsFor` adds `-textureshadows`), with everything else in Fast as before. Full Valve keeps `vrad`'s way: most grates let all light through and cast no shadow, and some brushes block all of it. On sp_a3_portal_intro, with the most grates of all maps, Fast's light took 3.1 s instead of 2.6.
- Whole compile on an RTX 5070: sp_a2_trust_fling 13 s against 8 s, sp_a2_column_blocker 14 s against 8 s. The maps are 6 and 27% bigger.
- Without ray tracing hardware (WebGPU on the same card, normal grid), Valve's look takes 3.7 s of light on both maps and Mallet's 11 to 13 s, with faces within 0.01% of the ray traced ones and props within 2%. The very first run after an install is about 2 s slower, while the card's programs are built. The 16 ms turns are there for stability and were left alone.
- Seen in Portal 2: a big difference around grates, coloured glass and props. In dark maps with little of that, mostly sharper shadow edges.

### Making Mallet's look stand out

Only `mallet` has these. `valve` was compared with the build before on three maps and its light did not change by a byte.

- **Colour and bounce.** Surfaces give light back `VIVID` (1.6) times as colourful as their texture, and dark ones up to `FULLER` (35%) more. Bright ones get almost nothing on top: 30% more for all blew out white walls in the game.
- **Corners.** `CORNER` runs the ambient occlusion pass at 96 units and 0.9. It darkens bounced light in full and light straight from lamps by `TOUCH` (0.45) of that.
- **Glows.** `src/light/halo.ts` adds `env_lightglow` in front of glowing faces, at most 48. The game mixes their colour in linear light, so `BRIGHT` (0.13) is turned into a colour by the power 1 / 2.2, and glows within 384 units share it. The game dims a glow by distance only, never by angle, so rows of strips seen along a wall piled up in sp_a4_tb_intro; that is also why a glow is gone at 1,200 units. Without that, rows of ceiling lamps became one white cloud.
- **Shafts.** `point_spotlight` for a `light_spot` within 40 units of a prop whose file name says light, lamp or fluor. At most 8, and none for lamps with a name, since something may switch those. `haloscale` 1 hides the white ball the game draws at their start.
- **Lamps one can see.** `src/light/stage.ts`. Most rooms are lit by a `light` that hangs unseen in the middle, beside panels that give next to nothing, which looks flat. An unnamed, steady `light` within 640 units of a glowing panel, in its sight, keeps `FILL` (0.55) of its strength, and the panels get what it lost and its colour, up to `SHINE` (2.4) times their own. So a room stays about as bright, and maps lit by panels alone are not changed (sp_a4_tb_intro burned out when they were). Each panel also gets a local light 24 units in front (`SPILL`) for the wall around it, weaker by the square of how bright that wall is. That one is not written into the map (`keep: false`). Lamps are up to `HUE` (1.6) times as colourful at the same brightness. Pale cool ones are left alone: the white lamps of most chambers lean to blue-green, and more of that tinted every white wall. Lamps that are strong in colour already get less more.
- **Colours over the picture.** `src/light/grade.ts` makes a table the game reads through a `color_correction`: contrast around the brightness of a dim room, cool shadows, warm light, whites and strong colours left alone, and most light kept in the darkest places. The file is packed into the map. A map with a `color_correction` of its own keeps it and gets none of ours. Portal 2 applies 99% of it, measured with `ent_fire color_correction disable`. It has no `mat_colorcorrection` command, so that shows nothing. Change `GRADE`'s name when the table changes, since the game keeps tables by name.
- **Reflections.** `src/light/gloss.ts`, run by `fillCubes` once the cubemaps are drawn. Black chamber walls come with one stock picture (`metal/black_wall_envmap_002a`) that is the same in every room, and white tiles reflect nothing. Both get copies of their material that reflect the room's own cubemap, 64 pixels wide. What touches on one plane shares a cubemap, or there are hard edges between tiles. Lamps are up to 4 times as bright in what is reflected (`gleam`), coloured signs are not. White tiles shine as much as they are clean, told by the brightness of their picture. White walls lose the dimple layer (`$detailblendmode` 10), since it hides the reflection. Floors stay as they are: with the room in them they looked wet to the user (31 December 2026), black ones even at the strength of their own material. Fades with the light on the wall (`$envmaplightscale` 0.35), or ribs glare in dark ruins. Ceilings keep 0.35 of it, since their small ribs look busy from afar. Not for materials with proxies, see-through ones or displacements. Adds 0.5 to 2 s.
- **Glass.** `glassy` in `gloss.ts`. Most of Portal 2's glass reflects the stock picture of a black wall, seen as grey streaks. It gets the room's cubemap in the same way as walls, at `GLASS` (1.5) times its own tint. Glass that has a cubemap or no reflection stays as it is, and so do glass floors.
- **Things that move.** `src/light/movers.ts`, on the finished light of each range. Sides of doors, panels and other moving brushes that lay against something while the map was lit were black once they opened, in stock too. `openSides` gives a side that is at least half black the light of the air in front of it, or of the open position or the other sides when it is covered. `airLamps` adds the local lights of glowing panels to the light in the air, since cubes and players missed them (3 to 40% more, in the few leaves near panels). Not done: a door keeps the light of where it stood, wherever it goes.
- **Tried and left out.** `postprocess_controller`: the game has `mat_vignette_enable` off, and local contrast did not show even when forced on. A stronger bloom only burns out white walls. Thinner fog only dulls distant views. When changing a material inside a test map, pack it again: one with a wrong checksum is ignored without a word.
- Comparing with Valve's maps: Portal 2 picks lift videos by the map's name, so a renamed copy shows none, also with Valve's own `.bsp`. The gap in the line of `sp_a2_dual_lasers_d.vmf` is in that source, and `vbsp` leaves it too.
- Maps with 1,400 entities or more get no glows, shafts or colours. The compile cache keeps the added entities as `Delta.more`.

### Small plants

vrad lights each detail prop at the middle of its picture, facing up, and so does `rest.ts` (`plantsOf`), in both looks. The game has room for one colour, so the last range wins, as in vrad. In sunlight the two agree within 4%. In the shade they differ. Against the light of the ground below, ours was 51% off and Valve's 74%, so ours was kept.

### Light in the air, fitted

The game mixes the 16 samples of a leaf by one over the squared distance. For Mallet's look and Ultra, `fit` in `src/light/tasks.ts` measures up to 300 places in each leaf (a million in all at most) and picks the samples and their colours so that the mix is right everywhere. Checked on 100 other places a leaf that the fit never saw, error before and now: trust 20.2 / 14.0%, column 15.5 / 11.5%, laser 20.2 / 15.1%, small maps 8.5 to 43.5 / 4.9 to 16.9%. On the older check with 40 places a leaf, Valve's vrad was 25 to 39% off and vrad++ 25 to 41%.

### Weak lamps, and props without ray tracing

Mallet's look gives lamps a size, and 16 to 64 rays go to each. Where a lamp could add less than 0.1 to a point (light runs from 0 to 255), 4 rays do. It is in `lamp.hlsl`, `shaders.ts` and `cpu.go` alike. On Laser Catapult it halves the card's work and changes faces by 0.02%, props by 0.01%. Valve's look has no such lamps and stays the same to the byte.

Without ray tracing hardware, props came out 1.3% too dark until two faults in `shaders.ts` were fixed. Rays from a vertex counted the see-through surface they start on, so grates held back their own light: every ray now skips its first 0.001 units, as on ray tracing hardware. And the search for props ended at the back of a detail brush, which is not there from behind. Props are now 0.07% apart, the air 0.05%.

### Lamps that ride on something

`src/core/moving.ts`, part of `mopt`, in both looks. A `light` or `light_spot` whose parent moves (train, door, platform, cube, or a point on a model) becomes a `light_dynamic` in the copy that is compiled, as Valve's own maps do. Brightness was measured in Portal 2: reach squared times two to the power of `brightness`, colours linear. Spotlights become two, a wide dim one for walls and a real cone for models, because on walls the game draws a small ball of light. These lights cast no shadows and do not bounce. Lamps that start switched off, have a pattern of their own, or come after the 16th stay baked, and the log says so. Not seen: parents set by an output while the game runs, and parents in another file than the lamp.

## "Ultra" lighting quality

The user named it Ultra. It was called Best before, and the code and saved settings still say `best`.

A third quality beside `fast` and `full`, for final builds. Not the default. `full` stays the setting that is matched against Valve's `vrad`, and its output did not change by a byte when this was added.

- Lamps have a size, so shadows soften with distance: `soft.ts`. A radius of 1 unit, or `_lightsize` on the light entity, where 0 means sharp. It was 4 at first, which washed out most shadows, since many lamps sit right behind an edge. A lamp near a wall is made smaller, so that none of it is inside. The sun uses `SunSpreadAngle` as before. Glowing patches are seen over their whole face instead of from the middle.
- Only how much of a lamp is in view changes. Its strength and angle still come from its middle, so open places keep their brightness.
- Light bounces off static props that cast shadows. Each triangle takes light and gives it back in the average colour of its texture, which the `.vtf` file holds. Triangles are cut at 64 units.
- More rays: 4,096 in the last round against 1,024. Bounces go on until one adds under 0.01%.
- Time to light on an RTX 5070: sp_a2_column_blocker 183 s against 9 s, sp_a2_trust_fling 248 s against 12 s. It was 72 and 157 s before the finer grid inside instances, coloured glass and light between props. The maps are 65 and 58 MB against 23 and 31 MB. About a sixth to a quarter of the faces keep the finest grid.
- Valve's `vrad` has no such setting. When it has to take over, it runs at Full and the log says so.

- A finer grid: `src/core/finer.ts` asks `vbsp` for a light sample every 4 units, as part of `mopt`. Tool brushes and faces above 64 keep their own. Instances are shared with other maps, so `finerParts` writes changed copies to `<map>.mopt-parts` for the length of the compile and points the map at those. Displacements stay under 100 samples across. If `vbsp` fails, it is built again at 8 units, and then without.
- After lighting, `src/light/coarse.ts` puts each face on a grid 2 or 4 times as wide where that looks the same on screen. Each range gets faces of its own, and new texinfos hold the wider grid. Light is kept under 40 MB a range by letting the faintest shadows go first.
- What Portal 2 takes: both test maps load and draw right with 4 units everywhere and 105 MB on disk. At 2 units `vbsp` stops, because an overlay may touch only 64 faces.
- See-through surfaces: `src/light/veil.ts`. Grates, fences and glass, on faces and on static props, hold back light by the alpha of their texture. Coloured glass takes away the colours it does not have, and Portal 2's refracting glass multiplies light by its `$refracttint`. This goes for light from lamps, the sun and the sky, for bounced light, and for light on props and in the air. `func_brush`, `func_illusionary` and `func_lod` count when they have no name and no parent, since the others may move. A brush whose visible sides are all see-through no longer blocks light as a solid, although `vbsp` takes refracting glass for one. They have a tree of their own on the card, after the others in the node buffer. The other qualities do not use it.
- Contact shadows need nothing of their own: bounced light is gathered at every sample, so the finer grid darkens corners and the floor around props.
- Cubemaps are 64 pixels wide instead of 32. 128 would add about 1 MB for each cubemap, since the game reads them only uncompressed.
- Where every lamp and glowing texture is the same for both ranges, the second takes the light of the first. This holds for all qualities and gives the same result.

- Light between props: vertices of props and places in the air see other props, which give back their light (`PROPBOUNCEALL`, `AMBIENTALL`). A prop also sees itself, so its creases get darker. Only the outside of a prop counts, because vertices often lie inside the simple shape that stands for it.

Not done: light from moving things, bends in light through glass, and glass in reflections.

Open: on 30 December 2026 the PC (RTX 5070, driver 621.47) stopped twice with bug check 0x119, at 05:46 and at 17:22, each time with a burst of `nvlddmkm` 153 errors just before. The second was nine seconds into lighting Column blocker at Ultra. The cause is not known. Since then `Gpu.run` sends work in turns of 16 ms instead of 40 and starts from its slowest speed instead of a guess. Both real maps have been lit at Ultra several times since without a stop or a new driver error, which does not prove the cause is gone. A turn waits for its slowest point, so each point does 8 lamps a round (`LAMPS`) instead of 64: with 64 the short turns left the card idle, and Column blocker took 472 s instead of 189 s for the same picture.

### Ultra on large maps

An Ultra run keeps a card busy for minutes, so it is gentler than the other qualities. The result is the same to the bit.

- mray gets `-target 4 -rest 0.25`: pieces of 4 ms instead of 10, and a quarter as much rest as work. WebGPU has 6 ms turns and the same rest (`Gpu.gentle`).
- After the geometry is built, `samplesOf` counts the light samples. Lighting took 2.8 KB of memory for each on trust and column. If `lightRoom` (3.5 KB each and 1.5 GB) is over 60% of the free memory, the map is built again at 8 units, and then on the normal grid. This also goes for Full with Mallet's look.
- Tried on tiny maps only. No large map has been lit this way yet.

## Map projects

Made by the Mallet session: `electron/project.ts` copies a project's files into the game folder for the whole of `compile()` and removes them after. `compile()` packs before the map is copied and the game starts, also when HammerAddons is installed. `CompileJob.carry` lists the project's files (game paths, lower case); every custom one is packed, used or not, and the list is part of the cache key.

## Shared with the 3D view

`src/view/bounce.worker.ts` uses the tracer. Keep these exports working, or change both together: `Blocks` and `Gpu` from `gpu.ts`; `COMMON`, `GROUP`, `kindAt` and `nearest` from `shaders.ts`; `buildWide` and `Wide` from `wide.ts`. `src/view/lights.ts` and `library.ts` use `EMIT`, `readLights` and `readRad` from `lights.ts`.

## Names

`mopt` is the optimizer, `mseal` the leak sealing, `mvis` the visibility step and `mrad` the lighting step. Use them in the compile log. In the Compile window, use plain words.

## HammerAddons

Asked for by the user. Its `postcompiler.exe` edits the `.bsp` straight after `vbsp`, so it goes between `vbsp` and `mvis`:

    mseal -> mopt -> vbsp -> postcompiler -> mvis -> mrad

- It turns `comp_*` entities into normal ones, runs its other plugins, packs files into the `.bsp`, and can join static props into new models (`--propcombine`).
- `mrad` must therefore read models and materials packed inside the `.bsp` before looking in the game folders. Joined props and generated cables exist only there. Their static prop lighting must work too.
- `mseal` and `mopt` run before it: leave `comp_*` entities, their brushes and unknown keys exactly as they are.
- The user wants it automatic: detect it for each game, and run it on every compile when it is there. No setup and no checkbox in the main part of the Compile window. Keep an off switch under the advanced options, for finding out whether it caused a problem.
- Join props (`--propcombine`) on full builds only, since it is slow. Follow the user's `srctools.vdf` for everything else.
- If a map has `comp_*` entities and it is not installed, say so before compiling, since those entities would do nothing in game. If it is not installed and the map has none, say nothing.
- If it fails, stop and show its error. Do not carry on with a map whose `comp_*` entities do nothing.
- Look for it in the game's `bin/postcompiler`, or a folder the user picks. Do not bundle it. Its settings are in `srctools.vdf`, which belongs to the user.
- Check whether it can read version 25 maps before offering it for Community Edition.

## Code shared with the editor

The live light in Mallet's 3D view imports `COMMON`, `nearest`, `kindAt` and `shadow` from `src/light/shaders.ts`, `Gpu` and `Blocks` from `src/light/gpu.ts`, and `buildWide` from `src/light/wide.ts`. Keep them exported. If their arguments, bindings or data layout change, list that in your report. The editor only reads `src/light`.

## Maps of older games (BSP 20)

Half-Life 2, its Episodes, Portal and their mods write BSP 20. mvis, mrad, the reflections and the quote step take it. BSP 19 and compressed maps are still refused, and Valve's tools run instead.

What differs from Portal 2, found by comparing with each game's own vrad:

- World lights are version 0: 88 bytes, without the shadow offset, and only the first flag is set.
- Static props come in versions 4, 5, 6, 10 and 11, each with its own size.
- `lights.rad` is found in the game's own search order. The real one is often in an archive, with an outdated one loose on disk.
- `forcetextureshadow` lets a model's shadow through its textures even when texture shadows are off. `noshadow` counts wherever a material's name holds the words, without `.vmt`.
- A prop's vertex inside a wall gets direct light too. In Portal 2 it only gets bounced light.
- Cubemap files before version 7.5 have a seventh picture, and there is a copy in plain colours for players without HDR.
- Black Mesa puts one more layer of light in front of every face. Only its own vrad makes it, so mrad refuses those maps. mvis and the reflections work.

Against Valve's vrad, with `asVrad`: Portal chambers 09, 14 and escape_01 are 9.6, 3.2 and 4.2 % off on faces, d1_trainstation_02 is 2.4 %. Portal 2's Trust Fling is 4.1 %. Chamber 09 is off because of bounced light in slots beside its lamps, where vrad's patches are coarse.

Grass and other detail props: see "Small plants".
