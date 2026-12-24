/**
 * Browser shell for the Black Crypt engine: DOM only. Owns the keyboard / window wiring, the text HUD and the glue to the walker view; pacing lives in `play-loop.ts`
 * (tick clock, held keys, no DOM) and the live scene in `live-scene.ts` / `live-play.ts`. Enabled by `?game=blackcrypt&play=1` in the walker page (`&region=ntsc` for the
 * 10-vblank tick). Dev server only: the retail files are fetched from the Vite `/data/` middleware, never shipped.
 */
import { BcEngine, describeEvent, type BcState } from './engine';
import { fileSetFromMap } from '../../remake/engine';
import { PlayLoop, DEFAULT_KEYMAP, type Region } from './play-loop';
import { createBcLive, type BcLive, type MonsterViewData, type BossFx, type SpecialPanels, type WallPieceArt } from './live-play';
import type { MonsterFxTables } from '../rules-monsterfx';
import type { EffectsJson } from './feedback-view';
import type { FloorItemTables } from '../rules-flooritem';
import type { SlotTableFile } from '@seer-project/dungeon';
import { bcEngine, fetchRegionLists } from './shell-entry';
import { BcUi, type UiOut } from './ui';
import { drawnHotspots } from './live-play';
import { fetchDoorAnim } from './door-anim';
import type { BlackCryptView } from '../../walker/games';
import { EndingScreen } from './ending-view';
import { ShellAudio, type AudioContextLike } from '../../remake/audio';
import type { MessageText } from './messages';

interface PoseLike { level: number; x: number; y: number; facing: 0 | 1 | 2 | 3 }
interface ViewLike { setPose(p: PoseLike): void; readonly pose: PoseLike }
export interface PlayHost {
  getView(): ViewLike; loadMap(level: number, pose: PoseLike): Promise<void>; setStatus(t: string): void; assetBase: string;
  /** the picture: pointer events on it go through the game's input model (ui.ts); absent = keys only */
  canvas?: HTMLCanvasElement;
  /** a mouse event -> surface (screen) pixels */
  surfacePoint?(ev: MouseEvent): { x: number; y: number };
}
type LiveView = ViewLike & Pick<BlackCryptView, 'setLive' | 'refreshLive' | 'banks' | 'items' | 'currentTick'>;

export async function attachBlackCryptPlay(host: PlayHost, level: number) {
  const q = new URLSearchParams(window.location.search);
  // detection, rules tables and the engine factory are the shell's (tools/remake + shell-entry.ts); only the retail bytes are fetched here
  const names = ['bcdfs', 'bcdfp', 'bcdft'];
  const bytes = await Promise.all(names.map(async n => { const r = await fetch(`/data/blackcrypt/amiga/${n}`); if (!r.ok) throw new Error(`${n}: ${r.status}`); return new Uint8Array(await r.arrayBuffer()); }));
  const files = fileSetFromMap(new Map(names.map((n, i) => [n, bytes[i]])));
  const det = BcEngine.detect(files); if (!det) throw new Error('Black Crypt files not recognised');
  const eng = await bcEngine({ json: async p => ((await fetch(`${host.assetBase}/${p}`)).json().catch(() => null)) });
  const world = eng.load(files, det.variant) as ReturnType<typeof BcEngine.load>;
  const groups = ((await (await fetch(`${host.assetBase}/data/monster-names.json`)).json()) as { groups: Parameters<typeof createBcLive>[0]['groups'] }).groups;
  const doorAnim = await fetchDoorAnim(host.assetBase);
  // the floor-item drawers' tables (rules-tables.json `floorItem`, game-rules 33): items where the game draws them, as in the shell view; without them the package's anchors stay
  const rt = await fetch(`${host.assetBase}/data/rules-tables.json`).then(r => (r.ok ? r.json() : null)).catch(() => null) as { wallPiece?: WallPieceArt['tables'] | null; floorItem?: FloorItemTables | null; monsterView?: MonsterViewData | null; monsterFx?: MonsterFxTables | null } | null;
  const floorItems = rt?.floorItem ?? null, monsterView = rt?.monsterView ?? null;   // monsters where the game draws them (game-rules 34)
  // Estoroth's stage-4 backdrop (game-rules 35.2) in his place in the list
  const effects = rt?.monsterFx ? await fetch(`${host.assetBase}/data/bcspeed-effects.json`).then(r => (r.ok ? (r.json() as Promise<EffectsJson>) : null)).catch(() => null) : null;
  const bossFx: BossFx | null = rt?.monsterFx ? { tables: rt.monsterFx, effects } : null;
  const wallPieces: WallPieceArt | null = rt?.wallPiece ? { tables: rt.wallPiece, effects, panels: await fetch(`${host.assetBase}/data/special-panels.json`).then(r => (r.ok ? (r.json() as Promise<SpecialPanels>) : null)).catch(() => null) } : null;
  const v0 = host.getView().pose;
  const st: BcState = BcEngine.newGame(world, (Date.now() >>> 0), { map: level, pose: { x: v0.x, y: v0.y, facing: v0.facing } });
  const region: Region = q.get('region')?.toLowerCase() === 'ntsc' ? 'NTSC' : 'PAL';
  const loop = new PlayLoop(st, { region });
  // `&debug=1`: the live state on window.__bc for headless checks (not the game's)
  const dbg: { st: BcState; loop: PlayLoop; BcEngine: typeof BcEngine; ending?: EndingScreen } = { st, loop, BcEngine };
  if (q.get('debug') === '1') (window as unknown as { __bc: unknown }).__bc = dbg;
  const logLines: string[] = [];
  const hud = document.createElement('pre');
  hud.style.cssText = 'font:12px monospace;margin:0;padding:6px;white-space:pre-wrap;max-height:40vh;overflow:auto;background:#111;color:#ddd';
  (document.getElementById('sidebar') ?? document.body).prepend(hud);

  // spell book keys (shell policy, not the game's UI): T selects the character, Z X C V memorise row 0-3 of the open page, G H J K L cast slot 0-4
  let sel = 0;
  const rows: Record<string, number> = { KeyZ: 0, KeyX: 1, KeyC: 2, KeyV: 3 }, slotKeys: Record<string, number> = { KeyG: 0, KeyH: 1, KeyJ: 2, KeyK: 3, KeyL: 4 };
  // the game's input model (game-rules 17): region lists from the user's S_2 (via rules-tables.json), the per-frame hotspots of what the walker drew, the dispatcher
  const ui = new BcUi({ lists: await fetchRegionLists(host.assetBase), tickMs: loop.tickMs });
  if (!ui.hasRegions) host.setStatus('input: region tables not generated (npm run build-assets); only the view hotspots are clickable');
  const apply = (o: UiOut | null) => {
    if (!o) return;
    // the game menu (Esc / region 0x5B, game-rules 28) is drawn by the shell's view only: here the world is not stopped and the request is reported
    if (o.gameMenu) o.notes.push('game menu (A4+0x1E88 = 1): open the shell (tools/remake/index.html) for BlackCrypt\'s menu screen and the save slots');
    for (const c of o.cmds) if (c.kind !== 'gameMenu') loop.command(c);
    if (o.notes.length) { logLines.push(...o.notes); host.setStatus(o.notes.join(' / ')); }
  };
  const drawn = () => { const v = host.getView() as unknown as LiveView; return v.items && v.banks ? drawnHotspots(v.items, v.banks, v.currentTick) : []; };
  if (host.canvas && host.surfacePoint) {
    host.canvas.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 && ev.button !== 2) return;
      if (live?.animating) return;   // inside the door click: no input (see view-factory.ts)
      const p = host.surfacePoint!(ev); apply(ui.pointer(p.x, p.y, ev.button === 2 ? 'right' : 'left', BcEngine.view(st), drawn())); draw();
    });
    host.canvas.addEventListener('contextmenu', ev => ev.preventDefault());
  }
  window.addEventListener('keydown', ev => {
    if (live?.animating) { if (DEFAULT_KEYMAP[ev.code]) ev.preventDefault(); return; }
    const g = ui.key(ev.code, BcEngine.view(st), ev.repeat, ev.key);
    if (g) { apply(g); ev.preventDefault(); return; }
    if (ev.code === 'KeyT' && !ev.repeat) { sel = (sel + 1) & 3; draw(); ev.preventDefault(); }
    else if (rows[ev.code] !== undefined && !ev.repeat) { loop.command({ kind: 'memorise', char: sel, row: rows[ev.code] }); ev.preventDefault(); }
    else if (slotKeys[ev.code] !== undefined && !ev.repeat) { loop.command({ kind: 'cast', char: sel, slot: slotKeys[ev.code] }); ev.preventDefault(); }
    else if (DEFAULT_KEYMAP[ev.code]) { loop.keyDown(ev.code); ev.preventDefault(); }
  });
  window.addEventListener('keyup', ev => { if (DEFAULT_KEYMAP[ev.code]) loop.keyUp(ev.code); });
  window.addEventListener('blur', () => loop.releaseAll());
  // `&keys=KeyW,KeyW,KeyE` pre-queues one-tick presses (for screenshots and smoke runs)
  for (const k of (q.get('keys') ?? '').split(',')) if (DEFAULT_KEYMAP[k]) loop.command(DEFAULT_KEYMAP[k].cmd);

  let attached: LiveView | null = null, live: BcLive | null = null;
  const attach = () => {
    const v = host.getView() as unknown as LiveView;
    if (v === attached || typeof v.setLive !== 'function' || !v.banks?.['monsters']) return;
    attached = v;
    live = createBcLive({ state: () => st, banks: v.banks, groups, getPose: () => v.pose, doorAnim, floorItems, monsterView, bossFx, wallPieces, slots: () => (v as unknown as { slots?: SlotTableFile }).slots ?? null, mirror: () => (v as unknown as { mirrorToggleActive?: boolean }).mirrorToggleActive ?? false });   // clicks go through ui.ts, not the package pick
    v.setLive(live);
  };

  const draw = () => {
    const v = BcEngine.view(st);
    const prow = v.party.map((p, k) => `${k === sel ? '>' : ' '}${p.name.padEnd(10)} L${p.level} ${String(p.hp).padStart(3)}/${String(p.maxHp).padEnd(3)} ${p.alive ? '' : 'DEAD'} [${p.spells.join(' ') || '-'}]`);
    const pg = v.book?.pages[v.party[sel].page];
    const bookLine = pg ? `book p${pg.page}${pg.owned ? '' : ' (not owned)'}: ${pg.spells.map((s, r) => `${'ZXCV'[r]}=${s.id}(L${s.level}${s.timer ? ` ${s.timer}t` : ''})`).join(' ')}` : 'no spell book';
    const ahead = v.ahead.monsters.length ? `ahead: ${v.ahead.monsters.length} monster(s)` : '';
    hud.textContent = `map ${v.map}  tick ${v.tick}  (${v.pose.x},${v.pose.y}) ${'NESW'[v.pose.facing]}  ${ahead}${v.gameOver ? '  GAME OVER' : ''}\n${prow.join('\n')}\n${bookLine}\n\n${logLines.slice(-14).join('\n')}\n\ncursor keys move / strafe, Del / Insert turn, F1-F4 inventory, Esc menu (game keys, one step per press); W/S/A/D Q/E O Space 1-4 (hold to repeat)\nclick a door switch / lock, right-click empty = inventory / back; T select char, Z X C V memorise, G H J K L cast slot`;
  };
  draw();
  // the ending (game-rules 24): a 320 x 200 picture over the page once FORCEHAMMER has ended the game (ending-view.ts); mouse buttons only, as the original
  let ending: EndingScreen | null = null, endCtx: CanvasRenderingContext2D | null = null;
  // the epilogue's music (game-rules 30) through an audio service of the hook's own (the shell's is not here): made at the ending, unlocked by the page's first gesture
  // (the click that ends the fight or any later one; browsers keep audio suspended until then)
  let audio: ShellAudio | null = null;
  const unlockAudio = () => audio?.unlock();
  window.addEventListener('pointerdown', unlockAudio, true); window.addEventListener('keydown', unlockAudio, true);
  const startEnding = async () => {
    const C = window as unknown as { AudioContext?: new () => AudioContextLike; webkitAudioContext?: new () => AudioContextLike }, K = C.AudioContext ?? C.webkitAudioContext;
    audio = new ShellAudio(() => (K ? new K() : null), { region });
    audio.unlock();   // allowed when the page has had a gesture already (the last click of the fight); otherwise the next click unlocks it
    const texts = await fetch(`${host.assetBase}/data/messages.json`).then(r => (r.ok ? (r.json() as Promise<MessageText>) : null)).catch(() => null);
    const c = document.createElement('canvas'); c.width = 320; c.height = 200; c.id = 'bc-ending';
    c.style.cssText = 'position:fixed;inset:0;margin:auto;width:min(100vw,160vh);height:auto;aspect-ratio:320/200;image-rendering:pixelated;background:#000;z-index:1000';
    const at = (ev: PointerEvent) => { const r = c.getBoundingClientRect(); return [Math.floor(((ev.clientX - r.left) / (r.width || 1)) * 320), Math.floor(((ev.clientY - r.top) / (r.height || 1)) * 200)] as const; };
    c.addEventListener('pointerdown', ev => { if (ev.button === 0 || ev.button === 2) ending?.button(true, ...at(ev), ev.button === 2 ? 'right' : 'left'); ev.preventDefault(); });
    c.addEventListener('pointerup', ev => { if (ev.button === 0 || ev.button === 2) ending?.button(false, ...at(ev), ev.button === 2 ? 'right' : 'left'); });
    c.addEventListener('contextmenu', ev => ev.preventDefault());
    document.body.appendChild(c); endCtx = c.getContext('2d');
    ending = new EndingScreen({ fetchBytes: async n => { const r = await fetch(`/data/blackcrypt/amiga/${n}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; }, texts, region, status: t => host.setStatus(t), audio }, BcEngine.view(st).victoryText);
    dbg.ending = ending;
  };
  let endingAsked = false;
  return {
    /** call once per animation frame; returns the pose to render when it changed */
    update(dtMs: number): PoseLike | null {
      if (BcEngine.view(st).won) { if (!endingAsked) { endingAsked = true; void startEnding(); } if (ending && endCtx) ending.draw(endCtx, dtMs); return null; }
      attach();
      apply(ui.advance(dtMs, BcEngine.view(st)));
      const before = BcEngine.view(st).map;
      const { ticks, events } = loop.update(dtMs);
      // the door slide: real time, one script step per PAL vblank (door-anim.ts)
      if (live?.advance(dtMs) && ticks === 0) { attached?.refreshLive(); return null; }
      if (ticks === 0) return null;
      for (const e of events) if (!['step-party', 'ramp', 'wipe'].includes(e.what)) logLines.push(`${e.tick} ${describeEvent(e)}`);
      live?.feed(events); live?.tick();
      const v = BcEngine.view(st);
      const p = { level: v.map, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 };
      let changed: PoseLike | null = null;
      if (v.map !== before) { void host.loadMap(v.map, p); }
      else { const cur = host.getView().pose; if (cur.x !== p.x || cur.y !== p.y || cur.facing !== p.facing) { host.getView().setPose(p); changed = p; } }
      attached?.refreshLive();
      draw();
      return changed;
    },
  };
}
