/** What Portal 2 itself offers to scripts. The names and types come from the game's own `script_help` list; the descriptions are ours. */
export interface ApiFn { name: string; /** The script class it belongs to, or none for a plain function. */ of?: string; gives: string; takes: string; sig: string; help: string }

// One per line: type, name(what it takes) | what it does. A ? marks what may be left out.
const GAME = `
void EntFire(string target, string input, string value?, float delay?, handle activator?)|Fires an input at every entity with this name or class, like an output in the map.
void EntFireByHandle(handle entity, string input, string value, float delay, handle activator, handle caller)|Fires an input at one entity you already hold. All six values are needed.
void DoEntFire(string target, string input, string value, float delay, handle activator, handle caller)|The function EntFire calls. It needs all six values.
bool IncludeScript(string file, table scope?)|Runs another script file, by default in the scope of this one.
bool DoIncludeScript(string file, table scope)|Runs another script file in the scope you give it.
string UniqueString(string start?)|Makes a text that has not been used before, for names that must not clash.
string DoUniqueString(string start)|The function UniqueString calls.
void printl(any text)|Writes a line to the console.
void Msg(any text)|Writes to the console without starting a new line.
void Assert(bool test, string message?)|Stops the script with an error when the test is false.
int developer()|Gives the value of the "developer" console variable.
int GetDeveloperLevel()|Gives the value of the "developer" console variable.
void PrintHelp(string search?, bool exact?)|Lists the game's script functions in the console. It needs "developer 1" when the map loads.
float Time()|Gives how long the map has been running, in seconds.
float FrameTime()|Gives how long the last frame took on the server, in seconds.
string GetMapName()|Gives the name of the map, without its folder ending.
void SendToConsole(string command)|Runs a console command.
void ShowMessage(string text)|Shows a message on every player's screen.
void ScriptShowHudMessageAll(string text, float seconds)|Shows a message in the middle of every player's screen.
bool ScriptSteamShowURL(string address)|Opens a web page in the Steam overlay. The address needs its http:// in front.
float RandomFloat(float low, float high)|Gives a random number between two numbers.
int RandomInt(int low, int high)|Gives a random whole number between two numbers, both included.
float TraceLine(Vector start, Vector end, handle ignore)|Gives how far along a line the first hit is, from 0 to 1. 1 means nothing was hit.
void DebugDrawLine(Vector start, Vector end, int red, int green, int blue, bool throughWalls, float seconds)|Draws a line in the world for testing.
void DebugDrawBox(Vector center, Vector low, Vector high, int red, int green, int blue, int alpha, float seconds)|Draws a box in the world for testing.
handle CreateProp(string class, Vector origin, string model, int animation)|Makes a prop from a model.
handle CreateSceneEntity(string file)|Makes an entity that plays a scene (.vcd) file.
handle GetPlayer()|Gives the player. It only works in single player.
bool IsMultiplayer()|Says whether this is a co-op game.
int GetBluePlayerIndex()|Gives the entity number of the blue player, Atlas.
int GetOrangePlayerIndex()|Gives the entity number of the orange player, P-body.
float GetPlayerSilenceDuration(int player)|Gives how many seconds a player has not spoken in voice chat.
void GivePlayerPortalgun()|Gives the player a portal gun.
void UpgradePlayerPortalgun()|Lets the player's portal gun fire both portals.
void UpgradePlayerPotatogun()|Changes the player's portal gun to the one that holds PotatOS.
void PrecacheMovie(string file)|Loads a movie early. It only works inside the Precache function.
void RecordAchievementEvent(string name, int player)|Reports progress on an achievement.
void SetDucking(string layer, string mixgroup, float amount)|Changes how much one group of sounds is turned down for another.
bool LoopSinglePlayerMaps()|Says whether the single player maps should play in an endless loop.
void AddBranchLevelName(int course, string map)|Adds a map to a co-op course.
void AddCoopCreditsName(string name)|Adds a name to the co-op credits.
int GetCoopSectionIndex()|Gives the co-op course the players chose.
int GetCoopBranchLevelIndex(int course)|Gives the level chosen in a co-op course.
int GetHighestActiveBranch()|Gives the highest co-op course that is open in the hub.
bool IsLevelComplete(int course, int level)|Says whether either player has finished a co-op level.
bool IsPlayerLevelComplete(int player, int course, int level)|Says whether one player has finished a co-op level.
void MarkMapComplete(string map)|Marks a co-op map as finished for both players.
int GetMapIndexInPlayOrder()|Gives this workshop map's place in the order you played them, or -1.
int GetNumMapsPlayed()|Gives how many workshop maps the player has played.
int SetMapAsPlayed()|Adds this workshop map to the ones already played.
void RequestMapRating()|Opens the window that asks the player to rate the map.
bool TryDLC1InstalledOrCatch()|Tests whether the first add-on is installed. Call it inside try.
handle CEntities::First()|Gives the first entity in the map.
handle CEntities::Next(handle after)|Gives the entity that follows another one.
handle CEntities::FindByName(handle after, string name)|Finds an entity by its name. Pass null first, then the last one found to get the next.
handle CEntities::FindByClassname(handle after, string class)|Finds an entity by its class. Pass null first, then the last one found to get the next.
handle CEntities::FindByModel(handle after, string model)|Finds an entity by its model file.
handle CEntities::FindByTarget(handle after, string target)|Finds an entity by the name it points at.
handle CEntities::FindInSphere(handle after, Vector center, float radius)|Finds an entity near a point.
handle CEntities::FindByNameNearest(string name, Vector center, float radius)|Finds the closest entity with this name.
handle CEntities::FindByNameWithin(handle after, string name, Vector center, float radius)|Finds an entity with this name near a point.
handle CEntities::FindByClassnameNearest(string class, Vector center, float radius)|Finds the closest entity of this class.
handle CEntities::FindByClassnameWithin(handle after, string class, Vector center, float radius)|Finds an entity of this class near a point.
handle CEntities::CreateByClassname(string class)|Makes a new entity of this class.
void CBaseEntity::ConnectOutput(string output, string function)|Calls a function of this entity's script whenever the output fires.
void CBaseEntity::DisconnectOutput(string output, string function)|Undoes ConnectOutput.
void CBaseEntity::Destroy()|Removes the entity from the map.
void CBaseEntity::EmitSound(string sound)|Plays a sound from the entity.
void CBaseEntity::PrecacheSoundScript(string sound)|Loads a sound early, so it can play later.
float CBaseEntity::GetSoundDuration(string sound, string model)|Gives how long a sound lasts, in seconds. The model may be an empty text.
Vector CBaseEntity::GetOrigin()|Gives the entity's position.
void CBaseEntity::SetOrigin(Vector position)|Moves the entity.
void CBaseEntity::SetAbsOrigin(Vector position)|Moves the entity to a place in the world, even when it has a parent.
Vector CBaseEntity::GetCenter()|Gives the middle of the entity in the world.
Vector CBaseEntity::EyePosition()|Gives the position of the entity's eyes.
Vector CBaseEntity::GetAngles()|Gives pitch, yaw and roll in degrees, as x, y and z.
void CBaseEntity::SetAngles(float pitch, float yaw, float roll)|Turns the entity to these angles, in degrees.
Vector CBaseEntity::GetForwardVector()|Gives the direction the entity faces.
void CBaseEntity::SetForwardVector(Vector direction)|Turns the entity to face a direction.
Vector CBaseEntity::GetLeftVector()|Gives the direction to the entity's side.
Vector CBaseEntity::GetUpVector()|Gives the direction above the entity.
Vector CBaseEntity::GetVelocity()|Gives how fast the entity moves, in units per second.
void CBaseEntity::SetVelocity(Vector speed)|Sets how fast the entity moves, in units per second.
Vector CBaseEntity::GetAngularVelocity()|Gives how fast the entity turns.
void CBaseEntity::SetAngularVelocity(float pitch, float yaw, float roll)|Sets how fast the entity turns.
Vector CBaseEntity::GetBoundingMins()|Gives the low corner of the entity's box, measured from its position.
Vector CBaseEntity::GetBoundingMaxs()|Gives the high corner of the entity's box, measured from its position.
void CBaseEntity::SetSize(Vector low, Vector high)|Sets the box the entity collides with.
string CBaseEntity::GetName()|Gives the entity's name.
string CBaseEntity::GetPreTemplateName()|Gives the entity's name as it was before a template added to it.
string CBaseEntity::GetClassname()|Gives the entity's class, such as prop_dynamic.
int CBaseEntity::entindex()|Gives the entity's number.
int CBaseEntity::GetHealth()|Gives the entity's health.
void CBaseEntity::SetHealth(int health)|Sets the entity's health.
int CBaseEntity::GetMaxHealth()|Gives the most health the entity can have.
void CBaseEntity::SetMaxHealth(int health)|Sets the most health the entity can have.
string CBaseEntity::GetModelName()|Gives the entity's model file.
void CBaseEntity::SetModel(string model)|Changes the entity's model. The model must already be loaded.
handle CBaseEntity::GetModelKeyValues()|Gives the extra data stored in the entity's model.
int CBaseEntity::GetTeam()|Gives the entity's team number.
void CBaseEntity::SetTeam(int team)|Puts the entity on a team.
handle CBaseEntity::GetOwner()|Gives the entity that owns this one.
void CBaseEntity::SetOwner(handle owner)|Sets the entity that owns this one.
handle CBaseEntity::GetMoveParent()|Gives the entity this one is attached to.
handle CBaseEntity::GetRootMoveParent()|Gives the topmost entity this one is attached to.
handle CBaseEntity::FirstMoveChild()|Gives the first entity attached to this one.
handle CBaseEntity::NextMovePeer()|Gives the next entity attached to the same parent.
string CBaseEntity::GetScriptId()|Gives the name the script system uses for the entity.
table CBaseEntity::GetScriptScope()|Gives the variables and functions of the entity's script.
bool CBaseEntity::ValidateScriptScope()|Makes sure the entity has a script scope, so values can be stored in it.
bool CBaseEntity::IsValid()|Says whether the entity still exists.
void CBaseEntity::__KeyValueFromString(string key, string value)|Sets one of the entity's properties to a text.
void CBaseEntity::__KeyValueFromInt(string key, int value)|Sets one of the entity's properties to a whole number.
void CBaseEntity::__KeyValueFromFloat(string key, float value)|Sets one of the entity's properties to a number.
void CBaseEntity::__KeyValueFromVector(string key, Vector value)|Sets one of the entity's properties to three numbers.
int CBaseAnimating::LookupAttachment(string name)|Gives the number of a named attachment point on the model.
Vector CBaseAnimating::GetAttachmentOrigin(int attachment)|Gives the position of an attachment point.
Vector CBaseAnimating::GetAttachmentAngles(int attachment)|Gives the angles of an attachment point.
int CBaseAnimating::GetObjectScaleLevel()|Gives the size step of the entity.
bool CBaseAnimating::IsSequenceFinished()|Says whether the current animation has ended.
void CBaseAnimating::SetBodygroup(int group, int choice)|Chooses which variant of a model part is shown.
handle CBaseFlex::GetCurrentScene()|Gives the scene this character has been playing the longest.
handle CBaseFlex::GetSceneByIndex(int number)|Gives one of the scenes this character is playing.
bool CBasePlayer::IsNoclipping()|Says whether the player is flying through walls with noclip.
int CPortal_Player::GetWheatleyMonitorDestructionCount()|Gives how many Wheatley screens the player has broken.
void CPortal_Player::IncWheatleyMonitorDestructionCount()|Adds one to the number of Wheatley screens broken.
void CPortal_Player::TurnOnPotatos()|Turns on the light of PotatOS on the portal gun.
void CPortal_Player::TurnOffPotatos()|Turns off the light of PotatOS on the portal gun.
void CEnvEntityMaker::SpawnEntity()|Makes a copy of the template at this entity.
void CEnvEntityMaker::SpawnEntityAtEntityOrigin(handle entity)|Makes a copy of the template at another entity.
void CEnvEntityMaker::SpawnEntityAtNamedEntityOrigin(string name)|Makes a copy of the template at the entity with this name.
void CEnvEntityMaker::SpawnEntityAtLocation(Vector position, Vector angles)|Makes a copy of the template at a place and angle.
handle CLinkedPortalDoor::GetPartnerInstance()|Gives the door this one is linked to.
string CLinkedPortalDoor::GetPartnername()|Gives the name of the door this one is linked to.
handle CPropLinkedPortalDoor::GetPartnerInstance()|Gives the door this one is linked to.
string CPropLinkedPortalDoor::GetPartnername()|Gives the name of the door this one is linked to.
int CTriggerCamera::GetFov()|Gives how wide the camera sees, in degrees.
void CTriggerCamera::SetFov(int degrees, float speed)|Changes how wide the camera sees, and how fast it gets there.
float CSceneEntity::EstimateLength()|Gives how long the scene lasts, in seconds.
bool CSceneEntity::IsPlayingBack()|Says whether the scene is playing.
bool CSceneEntity::IsPaused()|Says whether the scene is paused.
handle CSceneEntity::FindNamedEntity(string name)|Gives the entity that a name such as !target1 means in this scene.
bool CSceneEntity::LoadSceneFromString(string name, string scene)|Loads a scene from text instead of a file.
void CSceneEntity::AddBroadcastTeamTarget(int team)|Lets a team hear this scene.
void CSceneEntity::RemoveBroadcastTeamTarget(int team)|Stops a team from hearing this scene.
handle CScriptKeyValues::FindKey(string key)|Finds a part of the data by its name.
handle CScriptKeyValues::GetFirstSubKey()|Gives the first part inside this one.
handle CScriptKeyValues::GetNextKey()|Gives the part that follows this one.
bool CScriptKeyValues::GetKeyBool(string key)|Gives a value as true or false.
float CScriptKeyValues::GetKeyFloat(string key)|Gives a value as a number.
int CScriptKeyValues::GetKeyInt(string key)|Gives a value as a whole number.
string CScriptKeyValues::GetKeyString(string key)|Gives a value as text.
bool CScriptKeyValues::IsKeyEmpty(string key)|Says whether a value is missing or empty.
void CScriptKeyValues::ReleaseKeyValues()|Frees the data. Only call it on the outermost part.
bool CPlayerVoiceListener::IsPlayerSpeaking(int player)|Says whether a player is speaking in voice chat.
float CPlayerVoiceListener::GetPlayerSpeechDuration(int player)|Gives how many seconds a player has been speaking.
float Vector::Length()|Gives the length.
float Vector::LengthSqr()|Gives the length multiplied by itself, which is faster to work out.
float Vector::Length2D()|Gives the length without the height.
float Vector::Length2DSqr()|Gives the length without the height, multiplied by itself.
float Vector::Dot(Vector other)|Gives the dot product, which says how much two directions agree.
Vector Vector::Cross(Vector other)|Gives the direction at right angles to both.
float Vector::Norm()|Makes this vector 1 long and gives the length it had.
string Vector::ToKVString()|Gives the three numbers as text, the way a map stores them.
float Vector::x|The first number.
float Vector::y|The second number.
float Vector::z|The third number, which is the height.
Vector Vector(float x?, float y?, float z?)|Makes a position, a direction or a set of angles.`;
const LANGUAGE = `
void print(any text)|Writes to the console without starting a new line.
void error(any text)|Writes to the console as an error.
string type(any value)|Gives the name of the value's type, such as "string".
array array(int size, any fill?)|Makes a list of this size.
table getroottable()|Gives the table every script shares.
table getconsttable()|Gives the table of constants.
void setroottable(table root)|Replaces the table every script shares.
void setconsttable(table constants)|Replaces the table of constants.
table getstackinfos(int level)|Describes a function that is running now.
function compilestring(string code, string name?)|Turns text into a function.
void assert(bool test)|Stops the script with an error when the test is false.
void seterrorhandler(function handler)|Sets the function that runs when a script fails.
void setdebughook(function hook)|Sets a function that runs on every line.
void enabledebuginfo(bool on)|Keeps line numbers for scripts loaded from now on.
thread newthread(function run)|Makes a thread that can pause itself.
any suspend(any value?)|Pauses the thread that is running.
int abs(any x)|Gives the number without its sign, as a whole number.
float fabs(float x)|Gives the number without its sign.
float sqrt(float x)|Gives the square root.
float pow(float x, float power)|Raises a number to a power.
float exp(float x)|Raises e to a power.
float log(float x)|Gives the natural logarithm.
float log10(float x)|Gives the logarithm to base 10.
float sin(float angle)|Gives the sine of an angle in radians.
float cos(float angle)|Gives the cosine of an angle in radians.
float tan(float angle)|Gives the tangent of an angle in radians.
float asin(float x)|Gives the angle, in radians, that has this sine.
float acos(float x)|Gives the angle, in radians, that has this cosine.
float atan(float x)|Gives the angle, in radians, that has this tangent.
float atan2(float y, float x)|Gives the angle, in radians, from the x axis to a point.
float floor(float x)|Rounds down.
float ceil(float x)|Rounds up.
int rand()|Gives a random whole number from 0 to RAND_MAX.
void srand(int seed)|Sets where rand starts.
string format(string pattern, any values...)|Fills values into a text, such as format("%d of %s", 1, "two").
string strip(string text)|Removes spaces from both ends.
string lstrip(string text)|Removes spaces from the start.
string rstrip(string text)|Removes spaces from the end.
array split(string text, string separators)|Cuts a text at any of these characters.
regexp regexp(string pattern)|Makes a pattern to search texts with. It can crash after a saved game is loaded.
blob blob(int size)|Makes a block of raw bytes.
int castf2i(float x)|Reads the bits of a number as a whole number.
float casti2f(int x)|Reads the bits of a whole number as a number.
int swap2(int x)|Swaps two bytes.
int swap4(int x)|Turns four bytes around.
float swapfloat(float x)|Turns the bytes of a number around.
int string::len()|Gives the number of characters.
int string::tointeger()|Reads the text as a whole number.
float string::tofloat()|Reads the text as a number.
string string::tostring()|Gives the text itself.
string string::slice(int start, int end?)|Gives a piece of the text.
int string::find(string part, int start?)|Gives where a piece of text begins, or null.
string string::tolower()|Gives the text in small letters.
string string::toupper()|Gives the text in capital letters.
int array::len()|Gives the number of items.
void array::append(any item)|Adds an item at the end.
void array::push(any item)|Adds an item at the end.
void array::extend(array other)|Adds every item of another list.
any array::pop()|Removes the last item and gives it.
any array::top()|Gives the last item.
void array::insert(int at, any item)|Adds an item at a place.
any array::remove(int at)|Removes the item at a place and gives it.
void array::resize(int size, any fill?)|Changes how many items there are.
void array::sort(function compare?)|Puts the items in order.
void array::reverse()|Turns the order around.
array array::slice(int start, int end?)|Gives some of the items.
void array::clear()|Removes every item.
int table::len()|Gives the number of values.
void table::clear()|Removes every value.
any table::rawget(any key)|Gives a value without looking in the table's delegate.
void table::rawset(any key, any value)|Sets a value without asking the table's delegate.
any table::rawdelete(any key)|Removes a value and gives it.
bool table::rawin(any key)|Says whether the table itself holds a key.
any function::call(table scope, any values...)|Runs the function with "this" set to a table.
any function::pcall(table scope, any values...)|Does the same as call, without printing errors.
any function::acall(array values)|Runs the function with a list whose first item is "this".
any function::pacall(array values)|Does the same as acall, without printing errors.
function function::bindenv(table scope)|Gives a copy of the function that always runs in this scope.
table function::getinfos()|Describes the function.
string any::tostring()|Gives the value as text.
weakref any::weakref()|Gives a reference that does not keep the value alive.
class any::getclass()|Gives the class this was made from.
int int::tointeger()|Gives the number as a whole number.
float int::tofloat()|Gives the number with decimals.
string int::tochar()|Gives the character with this number.`;

const read = (t: string): ApiFn[] => t.trim().split('\n').map((l) => {
  const [head, help] = l.split('|'), m = /^(\S+) (?:(\w+)::)?(\w+)(?:\((.*)\))?$/.exec(head)!;
  return { gives: m[1], of: m[2], name: m[3], takes: m[4] ?? '', sig: `${m[1]} ${m[3]}${head.endsWith(')') ? `(${m[4]})` : ''}`, help };
});
export const API: ApiFn[] = [...read(GAME), ...read(LANGUAGE)];
export const GLOBALS = new Map(API.filter((f) => !f.of).map((f) => [f.name, f]));
export const MEMBERS = new Map<string, Map<string, ApiFn>>();
for (const f of API) if (f.of) (MEMBERS.get(f.of) ?? MEMBERS.set(f.of, new Map()).get(f.of)!).set(f.name, f);

/** Values the game or the language puts there. */
export const VALUES: { name: string; type: string; help: string }[] = [
  { name: 'self', type: 'CBaseEntity', help: 'The entity that runs this script.' },
  { name: 'activator', type: 'CBaseEntity', help: 'What set off the chain of outputs. It only exists while an input or a connected output is being handled.' },
  { name: 'caller', type: 'CBaseEntity', help: 'The entity that fired the output. It only exists while an input or a connected output is being handled.' },
  { name: 'EntityGroup', type: 'array', help: 'The entities chosen as EntityGroup[0] and on in a logic_script.' },
  { name: 'Entities', type: 'CEntities', help: 'Finds and makes entities.' },
  { name: 'PlayerVoiceListener', type: 'CPlayerVoiceListener', help: 'Tells who is speaking in co-op voice chat.' },
  { name: 'PI', type: 'float', help: '3.14159, half a turn in radians.' },
  { name: 'RAND_MAX', type: 'int', help: 'The highest number rand() gives.' },
  { name: '_version_', type: 'string', help: 'The version of Squirrel.' },
  { name: '_intsize_', type: 'int', help: 'How many bytes a whole number uses.' },
  { name: '_floatsize_', type: 'int', help: 'How many bytes a number with decimals uses.' },
  { name: '_charsize_', type: 'int', help: 'How many bytes a character uses.' },
];
/** Functions the game calls when a script has them. */
export const HOOKS: { name: string; takes: string; help: string }[] = [
  { name: 'Precache', takes: '', help: 'Runs before the map starts, so sounds and movies can be loaded early.' },
  { name: 'OnPostSpawn', takes: '', help: 'Runs once every entity in the map exists.' },
  { name: 'PreSpawnInstance', takes: 'entityClass, entityName', help: 'Runs before a template or entity maker makes an entity. Return a table of properties to change it.' },
  { name: 'PostSpawn', takes: 'entities', help: 'Runs after a template or entity maker has made its entities. It gets a table of them by name.' },
];

/** The script class each entity class has. Anything not listed only surely has CBaseEntity. */
const CLASSES: Record<string, string> = { player: 'CPortal_Player', logic_choreographed_scene: 'CSceneEntity', env_entity_maker: 'CEnvEntityMaker', linked_portal_door: 'CLinkedPortalDoor', prop_linked_portal_door: 'CPropLinkedPortalDoor', point_viewcontrol: 'CTriggerCamera' };
const BASES: Record<string, string> = { CPortal_Player: 'CBasePlayer', CBasePlayer: 'CBaseFlex', CBaseFlex: 'CBaseAnimating', CBaseAnimating: 'CBaseEntity', CSceneEntity: 'CBaseEntity', CEnvEntityMaker: 'CBaseEntity', CLinkedPortalDoor: 'CBaseEntity', CPropLinkedPortalDoor: 'CBaseAnimating', CTriggerCamera: 'CBaseEntity' };
export const scriptClass = (cls: string): string => { const c = cls.toLowerCase(); return CLASSES[c] ?? (/^(npc_|prop_glados_core|generic_actor)/.test(c) ? 'CBaseFlex' : /^(prop_|weapon_|dynamic_prop)/.test(c) ? 'CBaseAnimating' : 'CBaseEntity'); };
/** Every member a script class has, its own first. */
export function membersOf(type: string): ApiFn[] {
  const out: ApiFn[] = [], seen = new Set<string>();
  for (let t: string | undefined = type; t; t = BASES[t]) for (const f of MEMBERS.get(t)?.values() ?? []) if (!seen.has(f.name)) { seen.add(f.name); out.push(f); }
  if (/^(string|array|table|function|int|float)$/.test(type)) for (const f of MEMBERS.get(type === 'float' ? 'int' : 'any')!.values()) if (!seen.has(f.name)) out.push(f);
  return out;
}
export const ENTITY_TYPES = ['CBaseEntity', ...Object.keys(BASES)];
/** Names of every method any entity can have. */
export const ENTITY_METHODS = new Set(ENTITY_TYPES.flatMap((t) => [...MEMBERS.get(t)?.keys() ?? []]));
