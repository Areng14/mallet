# Mallet

A map editor for Source games. It reads and writes the same `.vmf` files as Hammer.

- Start it with `Mallet.cmd`, or drop a `.vmf` onto that file.
- After changing the code, run `npm start` to build and open it.
- `npm run typecheck` checks types. `npm test` runs the tests against the maps on this computer.

Saving keeps the previous version next to the map as `.vmx`. Unsaved work is kept every 15 seconds and offered again after a crash.

## Let an AI app work on your map

1. In Mallet, open Settings, AI apps (Ctrl+,) and click your app: Claude Code, Claude Desktop, ChatGPT, Cursor, Copilot or Gemini. Each app needs this once, and it needs Node.
2. Quit the app, also from its icon by the clock, and open it again. For Claude Code, start a new session.
3. Ask, for example, "why doesn't the exit door open?"

ChatGPT shares this with Codex, Copilot with VS Code, and Gemini with Antigravity. ChatGPT Classic and websites cannot connect. Untick **Let AI apps connect** to keep them all out.

The AI works on the map in the open window, and the status bar shows who is connected. Each of its changes is one step in History, marked with its name. It saves to its own copy, and asks you in Mallet before it overwrites or deletes a file of yours, reads one from elsewhere on the computer, starts the game or changes which game is used. It can do nearly everything the window can, looks inside instances from the map that uses them, and cannot run other programs. Its compiles are separate maps ending in `_ai`. Only programs on this computer that can read your Mallet settings folder can connect.

`npm test` also runs these tools in a Mallet of its own, off the screen. Set `MALLET_COMPILE=1` to include a real compile, which briefly writes to the game's folder.

`src/core` holds the map formats and geometry, `src/view` the 3D and flat views and the tools, `src/ui` the interface, and `electron` the file, game and compile code. `src/mcp` is what an AI app can do in Mallet, `electron/mcp.ts` lets it in, `electron/mcp-apps.ts` sets the apps up, and `electron/mcp-stdio.ts` is the program they start.
