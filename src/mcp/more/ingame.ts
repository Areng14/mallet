import type { GameShot } from '../../api';
import { type Claude, round, type Run } from '../host';
import { NO_GAME, Pack, Say } from '../say';
import { loaded, newView } from '../shot';
import { lastBuild } from './compile';

const tenth = (x: number) => Math.round(x * 10) / 10 + 0;
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'less than a minute' : m < 60 ? `${m} ${m === 1 ? 'minute' : 'minutes'}` : m < 2880 ? `${Math.round(m / 60)} hours` : `${Math.round(m / 1440)} days`; };
/** Pictures from the real game, in a map that was compiled before. */
const gameScreenshot: Run = async (c: Claude, a) => {
  const ed = c.ed, own = ed.views[0]; if (!ed.game) throw new Say(NO_GAME); if (!/[\\/]portal2$/i.test(ed.game.dir) || !ed.game.exe) throw new Say(`This works with Portal 2 only, and the user has ${ed.game.name}. Use screenshot.`);
  const key = 'game_screenshot ' + JSON.stringify(a), going = c.wish?.key === key; let shots: GameShot[] = [], notes: string[] = [];
  if (!going) {
    await loaded(ed); const said = (a.shots ?? [{ from: own.eye, yaw: own.yaw, pitch: own.pitch }]).map((s: any, i: number) => { const v = newView('3d'), how = c.stand(v, s, `Shot ${i + 1}`); return { shot: { eye: round(v.eye) as GameShot['eye'], pitch: Math.max(-89, Math.min(89, tenth(v.pitch))), yaw: tenth(((v.yaw + 180) % 360 + 360) % 360 - 180) }, how }; });
    shots = said.map((x: any) => x.shot); notes = said.map((x: any) => x.how);
  }
  const mine = lastBuild(c), user = ed.path ? await window.api.compiledMap(ed.path).catch(() => null) : null, both = [...(a.build !== 'yours' && user ? [{ name: user.name, time: user.time, who: "the user's compile" }] : []), ...(a.build !== 'users' && mine ? [{ ...mine, who: 'your compile' }] : [])].sort((x, y) => y.time - x.time), b = both[0];
  if (!going && !b) throw new Say(`There is no ${a.build === 'yours' ? 'compile of yours' : a.build === 'users' ? 'compile by the user' : 'compiled map'} to open. Use compile first.`);
  const r = await c.permit(key, going ? { title: '', text: [], yes: '' } : { title: `Let ${c.who} open Portal 2?`, text: [`It opens ${b.name} in a window and takes ${shots.length === 1 ? 'a picture' : `${shots.length} pictures`} there. ${a.keep_open ? 'The game then stays open for you to play.' : 'The game closes by itself after that.'}`, 'Close Portal 2 first if it is open.'], yes: 'Open Portal 2' }, async () => {
    const x = await window.api.mcpGame(b.name, shots, !!a.keep_open).catch((e: Error) => { throw new Say(e.message.replace(/^Error invoking.*?Error: /, '')); });
    return new Pack([{ type: 'text', text: `Real pictures from Portal 2, of ${b.name}, ${b.who} from ${ago(b.time)} ago. Changes made after that are not in them.${a.keep_open ? ' The game is still open, with the player at the last place.' : ''}` }, ...x.pictures.flatMap((data, i) => [{ type: 'text' as const, text: `${i + 1}. From [${shots[i].eye.join(', ')}], yaw ${Math.round(shots[i].yaw)}, pitch ${Math.round(shots[i].pitch)}${notes[i]}${x.held[i] ? '' : '. The game did not keep the camera there, so this may show another place'}` }, { type: 'image' as const, data, mimeType: 'image/jpeg' }])]);
  }); return r;
};
export const ingameRun: Record<string, Run> = { game_screenshot: gameScreenshot };
