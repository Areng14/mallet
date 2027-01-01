<img src="design/icon/mallet.svg" width="72" alt="">

# Mallet

A map editor for Source games, with its own compile tools. It reads and writes the same `.vmf` files as Hammer, so you can switch between the two.

![Mallet with a Portal 2 chamber open in one 3D view and three flat views](design/readme/editor.jpg)

## Get started

You need Windows and a Source game from Steam that comes with its map tools, such as Portal 2. Nothing else has to be installed.

1. Download the setup file from [Releases](https://github.com/Areng14/mallet/releases), such as `Mallet-0.1.3-setup.exe`, and open it. It needs no administrator rights.
2. Windows may warn that it doesn't know the app, since it isn't signed. Choose **More info**, then **Run anyway**.
3. Open a map with Ctrl+O.

Mallet finds your Steam games by itself.

To use Mallet without installing it, download the `.zip` instead, unpack it where you want to keep it and open `Mallet.exe`. To uninstall Mallet, use the list of apps in Windows' settings. Your maps, prefabs and settings stay.

New versions download in the background and are put in place when you close Mallet. You can turn that off in Settings (Ctrl+,), under General. Keep Mallet in a folder you can write to, so not in Program Files.

## What it can do

**Build**
- Draw, cut, bend, bevel, hollow and merge brushes, and sculpt or paint terrain.
- Drag a face to push or pull it, and give it a texture where it is.
- Place fizzlers and laser fields between two walls with one click.
- Scatter props, repeat things along a path, and resize props to any size.
- Turn brushes into props and back.
- Make models from Blender, FBX, OBJ or SMD files, and decompile the ones a game has.
- Edit materials and textures with a 3D preview.
- Edit particle effects while they play, cut and loop sounds, set up named sounds, and build soundscapes, the background sounds of a place.
- Open and make `.vpk` packages, build captions, and build models from `.qc` files.
- Open a compiled map (`.bsp`) and edit it.

**See it before you compile**
- The 3D view shows lighting, shadows, water, glass, particles and moving parts.
- Catapults, funnels, lasers and gel show where they lead.
- Connections between entities can be drawn as a graph.
- Playtest in Portal 2 and press F8 to leave notes, which show up in the editor with a picture and the path you walked.
- Problems lists mistakes, and leaks show where they are.

**Work on bigger maps**
- Projects keep maps, scripts and custom files together, and open as tabs.
- The script editor knows the names in your map.
- Instances, prefabs, visgroups and notes keep things tidy.
- Finished maps can go to the Steam Workshop.

Press Ctrl+K to find any command, and F1 for all shortcuts.

## Compiling

Press F9 to compile, or Shift+F9 to play from where the camera is.

Mallet replaces Valve's compile tools with its own. If one of them can't handle a map, Valve's tool does that step instead.

| Step | Mallet's tool | Valve's tool | What Mallet adds |
| --- | --- | --- | --- |
| Clean-up | `mseal`, `mopt` | none | Closes tiny leaks and removes faces nobody can see |
| Geometry | `mbsp` | `vbsp` | Turns brushes into the map file without Valve's tool |
| Visibility | `mvis` | `vvis` | Seconds instead of minutes on hard maps |
| Lighting | `mrad` | `vrad` | Runs on the graphics card, with ray tracing where it can |
| Reflections | built in | `buildcubemaps` in the game | Places and draws cubemaps while compiling |
| Packing | built in | none | Puts the custom files a map uses into it |

[HammerAddons](https://github.com/TeamSpen210/HammerAddons) runs by itself if it is installed. Steps that haven't changed are reused, so the next compile is faster.

As an example, `mvis` took 0.84 seconds on Portal 2's Laser Catapult, and Valve's `vvis` took 214 seconds. That was on an i9-14900K.

### Lighting

| Choice | What you get |
| --- | --- |
| Fast | A quick check while you build |
| Full Valve | Light like Valve's own |
| Full Mallet | Softer shadows, warmer and cooler colors, glowing lamps, and walls and glass that reflect their room |
| Ultra Valve, Ultra Mallet | The same looks with finer shadows, and a longer wait |

![The same cube dropper in stock Portal 2 and lit by Mallet on Full](design/readme/lighting.jpg)

## Your work is safe

Saving keeps the previous version next to the map as `.vmx`. Unsaved work is kept every 15 seconds and offered again after a crash.

## Let an AI app work on your map

1. In Mallet, open Settings (Ctrl+,), go to AI apps and click your app: Claude Code, Claude Desktop, ChatGPT, Cursor, Copilot or Gemini.
2. Quit that app fully, also from its icon by the clock, and open it again. For Claude Code, start a new session.
3. Ask it something, such as "why doesn't the exit door open?"

The AI works on the map you have open, and each of its changes is one step you can undo in History.

- **Your files:** it saves to its own copy. It asks you before it overwrites or deletes a file of yours, or reads one from elsewhere on the computer.
- **The game:** it asks before it starts the game or changes which game is used. Its compiles are separate maps ending in `_ai`.
- **Other programs:** it can't run them.
- **Turning it off:** untick **Let AI apps connect**.

ChatGPT shares this with Codex, Copilot with VS Code, and Gemini with Antigravity. ChatGPT Classic and websites can't connect.

## Where it stands

Mallet is at version 0.1, and Portal 2 gets most of the testing.

- Half-Life 2, its Episodes, Portal, Portal 2: Community Edition and many mods also open. Some of their maps use Valve's compile tools for a step or more.
- Black Mesa's lighting always comes from its own `vrad`.
- Lighting is only tested on an NVIDIA card so far. It is built to work on AMD and Intel cards too.
- Ultra is only tried on a few full maps.

## Working on Mallet

To run Mallet from the code, you need [Node](https://nodejs.org) 22.12 or newer. [Go](https://go.dev/dl/) 1.26 builds the compile tools. Without it, Mallet still runs, but compiling is slower. `Mallet.cmd` installs, builds and opens it the first time.

| Command | What it does |
| --- | --- |
| `npm install` | Gets what the code needs |
| `npm start` | Builds Mallet and opens it |
| `npm run pack` | Makes the app, its `.zip` and its setup file in `release`, which needs Go |
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the tests, some of them on the games and maps on this computer |

To release a new version, raise `version` in `package.json`, run `npm run pack`, and upload the `.zip` and the setup file to a GitHub release with that version as its tag, such as `v0.2.0`. Updates use the `.zip`. Every Mallet then finds it by itself, as long as the repository is public. GitHub hides the releases of a private one. `updates` in `package.json` says which repository it looks in.

`npm test` also runs the AI tools in a Mallet of its own, off the screen. Set `MALLET_COMPILE=1` to include a real compile, which briefly writes to the game's folder.

| Folder | What is in it |
| --- | --- |
| `src/core` | Map formats, geometry, `mopt` and `mseal` |
| `src/view` | The 3D and flat views, and the tools |
| `src/ui` | The windows and panels |
| `src/light` | `mrad` |
| `src/script` | Help for scripts |
| `src/mcp` | What an AI app can do in Mallet |
| `electron` | Files, games and compiling |
| `compiler` | The Go programs, such as `mvis`, `mbsp` and ray tracing |
| `vscode` | An extension for Mallet's scripts in VS Code, not tried there yet |
| `tests` | Tests |

[compiler/DESIGN.md](compiler/DESIGN.md) explains how the compile tools work and why.

Mallet is not made or endorsed by Valve. It uses the games you have installed and includes none of their files.
