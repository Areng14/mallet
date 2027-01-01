import type { PropJob } from './core/propper';
import type { PublishJob, WorkshopItem } from './core/workshop';
import type { Scene } from './core/scene';
import type { CompilePrefs, OwnStep } from './core/expert';

/** The bridge between the window and the desktop side. */
/** A script that is not part of a project. `path` starts with game: when it is inside the game's archives. */
export interface PackageFile { path: string; size: number }
export interface ScriptFile { path: string; text: string; /** It came with the game, so it is only shown. */ locked: boolean }
export interface Game { id: string; name: string; root: string; bin: string; dir: string; fgd: string; exe: string | null; mapDir: string; /** The game this one is a mod of. It lives in Steam's sourcemods folder. */ modOf?: string }
/** The words of each sound that has a caption, and the scenes of the game. */
export interface Voices { captions: [string, string][]; scenes: [string, Scene][] }
export interface OpenedGame { game: Game; /** HammerAddons is installed for it. */ addons?: boolean; /** The game's list of textures that give off light. */ rad: string[]; fgd: string; includes: Record<string, string>; materials: string[]; models: string[]; particles: string[]; sounds: string[]; /** The game's own scripts and scenes. */ scripts: string[]; scenes: string[]; soundScripts: string[]; /** Files with soundscapes. */ scapeScripts: string[] }
export interface MapFile { path: string; text: string }
export interface MapOnDisk { path: string; /** How a map names it. */ file: string; size: number; time: number }
/** A compiled map. `old` when the map was saved after it. */
export interface Compiled { name: string; size: number; time: number; old: boolean; tags: string[] }
/** `part` runs from 0 to 1, or is -1 when Steam does not say. */
export interface PublishEvent { name: string; part: number }
export interface GameShot { /** The place of the eyes. */ eye: [number, number, number]; pitch: number; yaw: number }
export interface Version { id: string; time: number; size: number }
export interface Recovery { id: string; path: string | null; time: number }
export interface CompileJob { map: string; vis: 'off' | 'fast' | 'full'; light: 'off' | 'fast' | 'full' | 'best'; /** Light like Valve's, or Mallet's better one. Full and Ultra have the second by default, and Fast the first. */ look?: 'valve' | 'mallet'; /** How strong each part of Mallet's look is, in percent. Left out when it is the usual one. */ style?: { shine: number; glow: number; contrast: number; color: number }; hdr: boolean; onlyEnts: boolean; run: boolean; /** Play it as a playtest, with a key that leaves notes. */ notes?: boolean; /** Start the player here, in a copy of the map. */ here?: { at: number[]; yaw: number }; /** Compile only what is in this box, in a copy of the map. `eye` is where to start when no player start is inside. */ part?: { min: number[]; max: number[]; /** More areas that go with it. */ more?: { min: number[]; max: number[] }[]; eye: { at: number[]; yaw: number } }; /** Run HammerAddons when the game has it. On unless false. */ addons?: boolean; /** Use Mallet's own visibility step. On unless false. */ mvis?: boolean; /** Build the geometry with Mallet's own tool when it can do the whole map. On unless false. */ mbsp?: boolean; /** Close small leaks, in the compiled map only. On unless false. */ mseal?: boolean; /** Move brushes that block no view into func_detail, in the compiled map only. On unless false. */ mopt?: boolean; /** Light the map on the graphics card. On unless false. */ mrad?: boolean; /** Put custom files into the map. On for full lighting unless false. */ pack?: boolean; /** A project's own files, as game paths. The custom ones are packed whether or not the map is seen to use them. */ carry?: string[]; /** Do every step, even when nothing it reads has changed. */ scratch?: boolean; /** Extra command line options, as typed. The ones for the game replace its usual ones. */ more?: CompilePrefs['more']; /** Programs to run instead of the usual ones. */ tools?: CompilePrefs['tools']; /** Programs of the user's own to run between the steps. */ own?: OwnStep[] }
/** What happens while the user plays a map. `cut` starts a new line, because they did not walk there. */
export type PlayEvent = { map: string } & ({ type: 'ready' } | { type: 'step'; at: number[]; cut: boolean } | { type: 'mark'; at: number[]; pitch: number; yaw: number; picture: string | null } | { type: 'done'; notes: number; error?: string });
/** What an AI app may ask of a compile: no programs, typed options or paths. */
export type AiJob = Omit<CompileJob, 'map' | 'notes' | 'tools' | 'own' | 'more' | 'carry'>;
/** `text` is the changed copy, null when nothing would change. */
export interface AiAdvice { what: 'func_detail' | 'cubemaps'; text: string | null; message: string }
export type CompileEvent = { type: 'line'; text: string } | { type: 'stage'; name: string } | { type: 'done'; ok: boolean; message: string; leak?: number[][] };
/** A map kept in a folder of its own, with everything made just for it. */
export interface Project { root: string; name: string; /** The map that is open. */ map: string; game: string }
/** A file in a project. The path starts at the project's folder and has forward slashes. */
export interface ProjectFile { path: string; size: number; time: number }
export interface OpenProject { project: Project; files: ProjectFile[] }
export interface Settings { game?: string; recent: string[]; /** The maps that were open, the one in front last. */ tabs?: string[]; [k: string]: unknown }
export type Pane = 'props' | 'graph';
/** How far an update is. `none` means this Mallet was not packed, so it is updated some other way. */
export interface UpdateState { version: string; step: 'none' | 'idle' | 'checking' | 'latest' | 'loading' | 'ready'; /** The newer version. */ next?: string; /** How much is downloaded, from 0 to 1. */ part: number; problem?: string }

export interface Api {
  updates(): Promise<UpdateState>;
  checkUpdates(): Promise<UpdateState>;
  restartToUpdate(maps: string[]): Promise<void>;
  onUpdate(f: (s: UpdateState) => void): () => void;
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<void>;
  games(): Promise<Game[]>;
  openGame(id: string): Promise<OpenedGame>;
  /** What the game's voice lines say. */ voices(): Promise<Voices>;
  read(path: string): Promise<Uint8Array | null>;
  inflate(data: Uint8Array, method: number): Promise<Uint8Array>;
  /** Earlier saves of a map, newest first. */
  versions(map: string): Promise<Version[]>;
  /** A text file the compiler left next to a map: its leak line or its portals. */
  readBeside(map: string, ext: '.lin' | '.prt'): Promise<string | null>;
  readVersion(map: string, id: string): Promise<string>;
  pickOpen(mapsOnly?: boolean, dir?: string): Promise<string | null>;
  pickSave(suggest: string): Promise<string | null>;
  readMap(path: string): Promise<MapFile>;
  /** A material or texture from the project or the game, by its path in there or its place on this computer. */
  asset(path: string): Promise<Asset | null>;
  /** Writes a material or texture where it is, or else into the project, or the game's folder without one. `fresh` refuses to write over anything. */
  writeAsset(path: string, body: string | Uint8Array, fresh?: boolean): Promise<void>;
  /** Makes a model out of a shape from another program, in the project or else in the game's folder. */ makeModel(job: import('./core/tomdl').ModelJob): Promise<void>;
  /** Asks for a 3D file on this computer. */ pickShape(): Promise<string | null>; readShape(file: string): Promise<Uint8Array | null>;
  /** Asks for a place and makes a new folder there. */ exportTo(name: string): Promise<string | null>; /** Writes one file into that folder. */ exportFile(file: string, body: string | Uint8Array): Promise<void>;
  savePng(name: string, data: Uint8Array): Promise<string | null>;
  /** What is in a .vpk file. Its files can be looked at until it is closed. */ openPackage(file: string): Promise<{ path: string; files: PackageFile[] }>; closePackage(file: string): Promise<void>;
  /** Takes files out of a package, into the project or a folder the user picks. */ unpack(file: string, files: string[], intoProject: boolean): Promise<{ dir: string; made: number; left: number } | null>;
  /** Packs the project's files into one .vpk. */ makePackage(): Promise<string | null>;
  /** Makes the model that a .qc file describes, with the game's own tool. No files means that it failed, and `said` tells why. */ buildModel(file: string): Promise<{ files: string[]; said: string }>;
  pickSound(): Promise<string | null>; readSound(file: string): Promise<Uint8Array | null>;
  /** A compiled map as map text, what could not be brought back, and how many files were packed in it. */
  openCompiled(path: string): Promise<{ text: string; lost: string[]; files: number }>;
  saveMap(path: string, text: string): Promise<void>;
  readInstance(map: string | null, file: string): Promise<MapFile | null>;
  autosave(id: string, path: string | null, text: string): Promise<void>;
  dropRecovery(id: string): Promise<void>;
  recoveries(): Promise<Recovery[]>;
  readRecovery(id: string): Promise<string>;
  compile(job: CompileJob): Promise<void>;
  stopCompile(): Promise<void>;
  /** Plays the last compile of a map. What happens comes through `onPlaytest`. */
  playtest(map: string): Promise<void>;
  onPlaytest(f: (e: PlayEvent) => void): () => void;
  /** The path of the last playtest. */ walkOf(map: string): Promise<number[][][]>;
  notePicture(id: string): Promise<Uint8Array | null>;
  /** What the Workshop would get for this map, or null when it was never compiled. */
  compiledMap(map: string): Promise<Compiled | null>;
  /** The user's own items, from Steam. */
  workshopItems(): Promise<WorkshopItem[]>;
  publishMap(map: string, job: PublishJob): Promise<{ id: string; terms: boolean }>;
  stopPublish(): Promise<void>;
  /** Opens an item's page in Steam, or the Workshop agreement. */
  workshopPage(id: string | null): Promise<void>;
  onPublish(f: (e: PublishEvent) => void): () => void;
  onCompile(f: (e: CompileEvent) => void): () => void;
  /** The connection to AI apps. See electron/mcp.ts and src/mcp. */
  mcpSet(on: boolean): Promise<McpState>;
  /** Adds Mallet to one AI app. Returns what went wrong, or null. */
  mcpHook(app: AiApp): Promise<string | null>;
  mcpReply(n: number, result: unknown): Promise<void>;
  mcpFlash(on: boolean): Promise<void>;
  /** Compiles a copy of the map as it is now, saved or not. Returns the name to play it with and the start of the .bsp. */
  mcpCompile(from: string | null, text: string, run: AiJob): Promise<{ name: string; head: Uint8Array | null }>;
  /** Opens the real game with a compiled map and takes a picture from each place, as JPEG in base64. `held` says whether the camera stayed there. */
  mcpGame(name: string, shots: GameShot[], keep: boolean): Promise<{ pictures: string[]; held: boolean[] }>;
  /** What a compile would change in its copy of the map, without compiling. */
  mcpAdvise(from: string | null, text: string, what: AiAdvice['what']): Promise<AiAdvice>;
  /** Saves the open map as the app's own copy and returns where. `last` is where this map's copy went before, `open` the maps open in tabs. */
  mcpCopy(who: string, from: string | null, last: string | null, open: string[], text: string): Promise<string>;
  mcpStopCompile(): Promise<void>;
  /** Makes a new file beside the map or in its project, never over one that is there. Returns where. */
  mcpCreate(map: string | null, rel: string, text: string): Promise<string>;
  /** The map files near a map and in the game's folders. */
  mcpMaps(map: string | null): Promise<MapOnDisk[]>;
  /** Saves the open project as one new file. */
  mcpExport(to: string | null): Promise<string>;
  /** Every instance file a map can use, by name. */
  mcpInstances(map: string | null): Promise<string[]>;
  /** Reads a picture file the user agreed to. */
  mcpPicture(file: string): Promise<Uint8Array>;
  onMcpState(f: (s: McpState) => void): () => void;
  onMcpCall(f: (c: { n: number; who: string; tool: string; args: unknown }) => void): () => void;
  onMcpCompile(f: (e: CompileEvent) => void): () => void;
  /** The project this map belongs to, if any. Its files then count as the game's until another map is opened. */
  openProject(map: string | null): Promise<OpenProject | null>;
  /** Makes a project folder with copies of the map and of every custom file it uses. Returns the new map file. */
  makeProject(parent: string, name: string, text: string, from: string | null): Promise<{ map: string; copied: number; /** Steam's file list could not be read, so the game's own files may be among the copies. */ unsure?: boolean }>;
  pickFolder(start: string): Promise<string | null>;
  /** Asks for a program. `start` is one next to where to look. */ pickProgram(start?: string): Promise<string | null>;
  readProject(file: string): Promise<string>;
  writeProject(file: string, text: string): Promise<void>;
  /** The files Mallet was started with. From then on others come through onOpenFile. */ startFiles(): Promise<string[]>;
  /** Opens a script by its place on this computer or its name in the game. Null when there is none. */ readScript(file: string): Promise<ScriptFile | null>;
  writeScript(file: string, text: string): Promise<void>;
  /** Which program Windows opens maps with. `picked` means the user chose another one in Windows. */ opensWith(): Promise<'mallet' | 'picked' | 'other'>;
  /** Makes Windows open maps with Mallet, or with what it was before. When only the user can change it, Windows' own page for that opens. */ setOpensWith(on: boolean): Promise<'mallet' | 'picked' | 'other'>;
  /** Moves a project file to the Recycle Bin. */
  dropProject(file: string): Promise<void>;
  /** What each of these materials is made of and how it draws. */
  matTypes(names: string[]): Promise<Record<string, import('./core/mattype').MatType>>;
  prefabs(): Promise<PrefabFile[]>;
  readPrefab(name: string): Promise<string>;
  /** Leaves out whichever part is null. The picture is a PNG as a data URL. */
  /** With `fresh` it fails when there is one of that name already. */
  savePrefab(name: string, text: string | null, picture: string | null, fresh?: boolean): Promise<void>;
  dropPrefab(name: string): Promise<void>;
  /** Gives a prefab another name or folder. */
  movePrefab(from: string, to: string): Promise<void>;
  /** Makes a texture and a material from a picture, and returns the material's name. */
  addTexture(name: string, rgba: Uint8Array, width: number, height: number): Promise<string>;
  /** Copies files into the project's folder for their kind. Returns the ones it could not place. */
  addFiles(paths: string[]): Promise<string[]>;
  /** Where a dropped file is on this computer. */
  pathOf(file: File): string;
  /** Puts another map in the open project. With `from`, the custom files it uses come along. `kept` lists files that differ from ones the project has. */
  addMap(name: string, text: string, from: string | null): Promise<{ map: string; copied: number; kept: string[]; unsure?: boolean }>;
  /** Which of the open project's files its maps use, with this text for the open one. */
  projectUsed(text: string): Promise<string[]>;
  /** Saves the open project as one .mallet file. */
  exportProject(): Promise<string | null>;
  /** Unpacks a .mallet file, or one the user picks, into a new folder beside the game's maps. */
  importProject(file?: string): Promise<{ map: string; name: string; files: number; left: string[] } | null>;
  onProject(f: (files: ProjectFile[]) => void): () => void;
  /** Files of the game that were changed, added or removed by another program. */
  onGameFiles(f: (files: { path: string; there: boolean }[]) => void): () => void;
  /** Makes a model out of brushes, in the project or else in the game's folder. */ makeProp(job: PropJob): Promise<void>;
  /** The brushes a model was made of, or null. */ propSource(model: string): Promise<string | null>;
  /** Asks for a picture. */ pickPicture(): Promise<string | null>;
  /** A picture file, or null when there is none. */ readPicture(file: string): Promise<Uint8Array | null>;
  /** Asks where a JPEG goes and writes it. */ savePicture(name: string, base64: string): Promise<string | null>;
  copy(text: string): Promise<void>;
  paste(): Promise<string>;
  reveal(path: string): Promise<void>;
  setTitle(title: string, dirty: boolean): void;
  setTheme(dark: boolean): void;
  setZoom(k: number): void;
  onClose(f: () => void): () => void;
  closeNow(): void;
  /** Shows or hides one of the smaller windows. */
  showPane(name: Pane, open: boolean, focus: boolean): void;
  onPaneClosed(f: (name: Pane) => void): () => void;
  onOpenFile(f: (path: string) => void): () => void;
}
/** A piece kept for use in any map. */
export interface PrefabFile { name: string; picture: string | null }
declare global { interface Window { api: Api } }
export interface McpState { on: boolean; /** Names of the apps connected now. */ connected: string[]; command: string; apps: Record<AiApp, AiState> }
export type AiApp = 'code' | 'desktop' | 'chatgpt' | 'cursor' | 'copilot' | 'gemini';
/** Not on this computer, there but without Mallet, or set up. */
export type AiState = 'missing' | 'found' | 'ready';
/** `locked` files came with the game or inside a compiled map, so they can only be looked at. */
export interface Asset { path: string; data: Uint8Array; /** Its place on this computer, when it is a file of its own. */ file: string | null; project: boolean; locked: boolean }
