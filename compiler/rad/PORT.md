# Moving mrad onto mray

mray is a Go program that traces light with Direct3D 12 ray tracing (DXR 1.1, shader model 6.5). It needs no C compiler and uses nothing that only one maker's cards have. It does every pass that runs on the card in mrad. The rest of mrad stays in TypeScript. `src/light/native.ts` joins the two. Mallet uses it since 30 December 2026: `runLight` in `electron/light.ts` starts it when `mray.exe` and `native.cjs` lie beside the light page.

## What was measured

One PC: RTX 5070, i9-14900K, 30 December 2026. Three Portal 2 maps from Mallet's vbsp and mvis, LDR only, props lit. Seconds, the middle of several runs taken in turns: five for Full, three for Fast, two for WebGPU. Our times run from reading the map to the saved file. They leave out starting Electron and opening the game's content, which Mallet has already done. vrad++'s are its whole run, with `-staticproplighting -staticproppolys`.

| Map | Setting | mray before | mray | vrad++ | WebGPU before | WebGPU |
| --- | --- | --- | --- | --- | --- | --- |
| sp_a2_trust_fling | Fast, `-fast` | 2.87 | 1.02 | 1.07 | | |
| | Full, `-final` | 3.38 | 1.26 | 1.31 | 5.2 | 4.3 |
| sp_a2_column_blocker | Fast | 3.15 | 0.98 | 1.33 | | |
| | Full | 3.56 | 1.21 | 1.28 | 5.7 | 4.0 |
| sp_a4_laser_catapult | Fast | 4.25 | 1.18 | 1.49 | | |
| | Full | 4.75 | 1.49 | 1.58 | 8.0 | 6.1 |

On ray tracing hardware the middle times are now 4 to 26% under vrad++'s. At Full the runs overlap, so call that level or a little ahead. On WebGPU vrad++ is still three to four times as fast. The card works for 0.05 to 0.18 s of it.

Light on faces against Valve's `vrad -final -staticproppolys`, over all luxels:

| Map | mray Fast | mray Full | vrad++ `-fast` | vrad++ `-final` |
| --- | --- | --- | --- | --- |
| sp_a2_trust_fling | 5.6% | 4.1% | 17.8% | 1.5% |
| sp_a2_column_blocker | 5.7% | 4.2% | 17.0% | 1.3% |
| sp_a4_laser_catapult | 9.5% | 5.5% | 27.4% | 0.9% |

- vrad++ `-final` is much closer to Valve's. Our Fast is closer than its `-fast`.
- Against our own result with 64 times vrad's rays, Full is off by 0.18 to 0.32% and Fast by 2.5 to 5.8%. So the distance to Valve's is not noise. WebGPU has it too.
- Without `-staticproppolys` Valve's uses the collision shape of props for shadows, and ours is 8 to 24% off, mostly too bright. `src/light` always uses the full mesh.
- mray and WebGPU differ by 0.006 to 0.08% on faces.

## Who does what

| TypeScript | mray |
| --- | --- |
| Reading the map, props, materials and .rad files, options, samples, styles, writing the map | Trees, buried points, lamps, sun, sky, bounces, air |
| Which points get more rays, smoothing between luxels | Light on props, ambient occlusion, projected lights, see-through textures |
| Fallback and messages | Keeping light on the card between bounces |

## Passing data

`mray -serve` takes one map per process. Requests and answers go over stdin and stdout: two lengths (32 bits each, for the JSON and the data), a line of JSON, then raw arrays. The first message comes from mray and names the card.

| Request | Answer | Does |
| --- | --- | --- |
| `buffer`, `free`, `clear`, `copy` | none | Handles arrays by number |
| `scene` | yes | Takes the triangles and builds the trees |
| `run` | yes, with progress | One pass, cut into short pieces |
| `once` | yes | Small steps between bounces: `spread`, `tally`, `leap` |
| `read` | yes | Brings an array back, or only the first `keep` of every `of` numbers |
| `fold` | yes | Averages rows of results over the points that are not buried |
| `stop` | code 6 | Ends between two pieces |

When stdin closes, mray cleans up and ends. Go checks every index, because the card does not. `serve.go` has the exact fields.

- Several requests can wait at once. One marked `later` (light on props and in the air) goes behind all others, so it fills the time in which the processor prepares the next step.
- Buffers that are done with are kept and used again, and given back when memory runs short.
- mray opens the card while the map is still being read. That takes about 0.3 s, and nothing on the card can start before.
- Processor work without a fixed order runs on up to six threads (`src/light/tasks.ts`). `MALLET_THREADS=0` turns them off. The result is the same.

native.ts runs in an Electron `utilityProcess`, which starts mray. Neither the main process nor the light page touches the large arrays, and each is copied once on its way into the pipe.

## Fallback

Codes 3 (this PC cannot), 5 (too little memory) and mistakes go on to WebGPU, with a note in the report. Codes 4 (the card stopped) and 6 (stopped by the user) do not. If WebGPU fails too, Valve's vrad does the map. A map is written only when all answers are there. Tested: no card, too little memory, no mray.exe, and stopping at three points of a run. After code 4 `runLight` refuses to use the card until Mallet restarts, so Valve's vrad does that map and later ones; this was tried with a stand-in program that ends with code 4. A real loss of the card was not tested. `NATIVE_EXE`, `NATIVE_ARGS` and `STOP_MS` with `tests/light/gpu.mjs --native` repeat these tests.

## Ties

Source maps often have two faces back to back on one plane. A ray meets both at the same distance, and which one a tracer reports is luck. On sp_a2_trust_fling that was 16% of the rays for light in the air. mray settles it: the face that looks at the ray wins, and for buried points any far side counts. Rays that start on a surface do not hit it (smallest distance 0.001).

The WebGPU shaders follow the same rule (`settled` in `src/light/shaders.ts`). On sp_a2_column_blocker at Full the two differ by 0.003% on faces and 0.05% in the air, with 4 of 690 leaves more than 2% apart.

## Other cards

- Thread groups of 64, no wave operations, no descriptor heaps, at most two ray queries in one shader.
- Every ray is checked for numbers that are not finite, and every loop has a limit.
- The size of a piece of work comes from timing on the card itself. It starts tiny, grows slowly and shrinks at once. The result is the same to the last bit however the work is cut.
- Memory limits come from Windows (DXGI), and large maps go through in batches.
- Checked on the RTX 5070 and on WARP, Windows' software adapter. The D3D12 debug layer and its checks on the card find nothing to complain about, and small maps come out the same on WARP (faces within 0.02%, props within 0.24%). The WebGPU path gives the same on Google's SwiftShader. Nothing in the code is made for one vendor. **Real AMD and Intel cards are still untested.** Ask people with such cards to run `mray -selftest` and send the text back.

## Working on it

- `go run shaders/build.go` compiles the shaders. It needs `dxc.exe` from the Windows SDK. The results are kept in `shaders`, so `go build -o mray.exe` works without it.
- dxc 19041 drops a ray search whose `Proceed()` result is not used. Write `if (q.Proceed()) q.Abort();`. The build refuses a shader where a search is read before it ran.
- `go test` uses WARP. `MRAY_TEST_CARD=1` uses the real card.
- `-warp`, `-debug`, `-validate`, `-budget` and the `-test-` switches are for tests.
- `-scene file -check 1000` compares each pass with the processor, and with WebGPU's results if the file has them.
