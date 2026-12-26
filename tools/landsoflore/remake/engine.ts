/**
 * Lands of Lore (DOS CD), first round: walking. Steps, turns, passability, doors, wall clicks and the level's own
 * scripts, on the ported rules (`../rules.ts`) and script interpreter (`../emc.ts`), over byte images of the program's
 * two data segments. Scripts and level files are extracted before play (`npm run lol:extract`); constants come from
 * the user's `MAIN.EXE`. What a script calls that is not ported is counted and said in the log.
 */
import type { CoverageRow, Engine, FileSet } from '../../remake/engine';
import { LolRules, L, loadSegments } from '../rules.ts';
import { EmcState, loadEmc, type EmcScript } from '../emc.ts';
import { NATIVES, NATIVE_INFO } from '../natives.ts';
import type { LevelFiles } from './level-data.ts';

export type LolCmd =
  | { kind: 'move'; dir: 'forward' | 'back' | 'left' | 'right' }
  | { kind: 'turn'; dir: 'left' | 'right' }
  | { kind: 'click' }
  /** a labelled addition for looking around: the game changes level by script, which is not ported */
  | { kind: 'level'; step: 1 | -1 };
export type LolEvent = { type: 'blocked' } | { type: 'sound'; id: number } | { type: 'note'; text: string } | { type: 'error'; text: string };

export interface LolView {
  level: number; wallSet: string; block: number; x: number; y: number; facing: number;
  /** 1024 x 4 wall numbers, and the wall set's picture for each number */
  walls: Uint8Array; vmp: Uint8Array;
}

export interface LolWorld { levels: LevelFiles[]; exe: Uint8Array }

export interface LolState {
  world: LolWorld; level: number; g: LolRules; script: EmcScript; emc: EmcState | null;
  events: LolEvent[]; tick: number; doorsAt: number; missing: Record<number, number>; told: Set<string>;
}

/** how many shell ticks a moving door waits for its next stage (hyp: the program's timer period is not traced) */
const DOOR_TICKS = 3;
const BUTTON = { flags: 0, needsMember: 0 };
/** the level-start function of a level script (the program calls it with every event bit) */
const INIT = 0x400;

function host(st: () => LolState) {
  return (name: string, args: number[]): number => {
    const s = st();
    switch (name) {
      case 'script': runScript(s, args[0]!, args[1]!); return 0;
      case 'blocked': s.events.push({ type: 'blocked' }); return 0;
      case 'sound': case 'soundAt': s.events.push({ type: 'sound', id: args[0]! }); return 0;
      case 'doorSwitch': s.g.doorSwitch(args[0]!, args[2]!); return 0;
      case 'setHand': s.g.w16(0x8048, args[0]!); return 0;
      // the program asks whether the pointer is on the wall's decoration; here any click ahead counts
      case 'hitTest': return 1;
      case 'special1': return s.g.wallScript(args[0]!, args[1]!);
      case 'special2': return s.g.lever(args[0]!, args[1]!, 1);
      case 'special3': return s.g.lever(args[0]!, args[1]!, -1);
      case 'special4': return s.g.niche(args[0]!);
      case 'special5': return s.g.doorButton(args[0]!, args[1]!);
      case 'special6': note(s, 'A wall of this kind is not ported yet.'); return 0;
      case 'killMonsters': note(s, 'There are no monsters yet.'); return 0;
      // drawing, animation, button lights, timers and the automap: the shell draws from the state each frame
      default: return 0;
    }
  };
}

function note(s: LolState, text: string): void {
  if (s.told.has(text)) return;
  s.told.add(text);
  s.events.push({ type: 'note', text });
}

/** 0845:1343: a level function runs when its event mask holds one of the flags */
function runScript(s: LolState, fn: number, flags: number): void {
  if (s.emc) return;                                     // a script's own natives do not start another here
  const e = new EmcState(s.script);
  e.reset();
  if (!e.start(fn) || !(flags & e.mask())) return;
  e.setVariable(0, flags);
  e.setVariable(1, 0xffff);
  e.setVariable(5, fn);
  e.setVariable(6, (s.g.u8(L.lastDir) << 24) >> 24);
  s.emc = e;
  try {
    for (let n = 0; n < 20000; n++) {
      const live = e.step((k, state) => {
        const native = NATIVES[k];
        if (native) return native(s.g, state);
        s.missing[k] = (s.missing[k] ?? 0) + 1;
        const info = NATIVE_INFO[k];
        note(s, `Script function ${k}${info ? ` (${info[0]})` : ''} is not ported yet.`);
        return 0;
      });
      if (!live) return;
    }
    s.events.push({ type: 'error', text: `script ${fn} did not end` });
  } catch (err) {
    s.events.push({ type: 'error', text: `script ${fn}: ${err instanceof Error ? err.message : String(err)}` });
  } finally {
    s.emc = null;
  }
}

/** the wall tables (2d2c:14a0) and the grid (2d2c:057c) of a level, over cleared blocks */
function loadLevel(s: LolState, n: number): void {
  const files = s.world.levels.find(l => l.level === n);
  if (!files) throw new Error(`level ${n} is not extracted`);
  const g = s.g;
  s.level = n;
  s.script = loadEmc(files.inf);
  g.ds.fill(0, L.blocks, L.blocks + 0x2800);
  g.ds.fill(0, L.doors, L.doors + 12);
  // the wall tables start empty here (the program clears part of them by script)
  for (const at of [L.wallFlags, L.wallShape, L.wallVmp]) g.ds.fill(0, at, at + 80);
  g.fs.fill(0, L.wallSpecial, L.wallSpecial + 80);
  g.fs.fill(0, L.wallAutomap, L.wallAutomap + 80);
  g.loadWalls(files.wll, 0);
  const cmz = files.cmz;
  const size = cmz[4]! | (cmz[5]! << 8);
  for (let b = 0; b < 0x400; b++) {
    for (let side = 0; side < 4; side++) g.setWall(b, side, cmz[6 + b * size + side] ?? 0);
    const at = g.block(b);
    g.w8(at + 8, 5);
    if (g.f8(L.wallAutomap + ((g.wall(b, 0) << 24) >> 24)) === 0x11) g.w8(at + 9, (g.u8(at + 9) & 0xef) | 0x20);
  }
}

/** a place to stand when the level's scripts name none: the first open square with an open neighbour (ours) */
function openSquare(g: LolRules): [number, number] {
  for (let b = 0; b < 0x400; b++) {
    if (g.wall(b, 0) || g.wall(b, 1) || g.wall(b, 2) || g.wall(b, 3)) continue;
    for (let d = 0; d < 4; d++) if (g.passable(g.newBlock(b, d), d)) return [b, d];
  }
  return [0, 0];
}

function enter(s: LolState, n: number, place: boolean): void {
  loadLevel(s, n);
  if (place) s.g.w16(L.party, 0);
  runScript(s, INIT, 0xffff);
  if (place) {
    if (!s.g.u16(L.party)) {
      const [b, d] = openSquare(s.g);
      s.g.w16(L.party, b); s.g.w16(L.dir, d);
      note(s, 'The party stands on a square the remake chose: how the program places it is not ported yet.');
    }
    s.g.w16(L.updateFlags, 0);
    runScript(s, s.g.u16(L.party), 1);
  }
}

function makeState(world: LolWorld): LolState {
  const { ds, fs } = loadSegments(world.exe);
  const g = new LolRules({ call: host(() => st) }, ds, fs);
  const st: LolState = { world, level: 0, g, script: { code: new Uint8Array(0), order: [], text: new Uint8Array(0) }, emc: null, events: [], tick: 0, doorsAt: 0, missing: {}, told: new Set() };
  return st;
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
/** the fields of the data segment a game in progress changes and a save holds */
const SAVED: [number, number][] = [[L.blocks, 0x2800], [0x804c, 0x100], [L.party, 0x20], [L.doors, 12], [L.seed, 4], [0x8048, 2]];

export function makeLolEngine(levels: LevelFiles[] | null): Engine<LolWorld, LolState, LolCmd, LolEvent, LolView> {
  return {
    id: 'lol',
    timing: { tickMs: 55 },
    detect(files: FileSet) {
      if (!files.has('MAIN.EXE') || !files.has('GAME.DAT')) return null;
      return { engine: 'lol', variant: 'dosvga', title: 'Lands of Lore', evidence: ['MAIN.EXE', 'GAME.DAT'].map(n => `${n} ${files.size(n)}`) };
    },
    load(files: FileSet) {
      const exe = files.read('MAIN.EXE');
      if (!exe) throw new Error('MAIN.EXE is missing');
      if (!levels) throw new Error('Lands of Lore levels are not extracted: run `npm run lol:extract`');
      return { exe, levels };
    },
    newGame(world, seed, opts) {
      const s = makeState(world), o = (opts ?? {}) as { level?: number };
      s.g.w16(L.seed, seed); s.g.w16(L.seed + 2, seed >>> 16);
      enter(s, o.level ?? 1, true);
      return s;
    },
    step(s, cmds) {
      // events of the start (before the first tick) reach the shell with the first tick
      if (s.tick > 0) s.events = [];
      s.tick++;
      try {
        for (const c of cmds) {
          if (c.kind === 'move') s.g.step(c.dir, BUTTON);
          else if (c.kind === 'turn') s.g.turn(c.dir, BUTTON);
          else if (c.kind === 'click') s.g.clickAhead();
          else {
            const i = s.world.levels.findIndex(l => l.level === s.level);
            const next = s.world.levels[(i + c.step + s.world.levels.length) % s.world.levels.length]!;
            enter(s, next.level, true);
            s.events.push({ type: 'note', text: `Level ${next.level} (jumped to: the remake's own key).` });
          }
        }
        if (s.tick - s.doorsAt >= DOOR_TICKS) { s.doorsAt = s.tick; s.g.doorTimer(); }
      } catch (e) {
        s.events.push({ type: 'error', text: e instanceof Error ? e.message : String(e) });
      }
      return s.events;
    },
    view(s) {
      const g = s.g, block = g.u16(L.party);
      const walls = new Uint8Array(0x1000);
      for (let b = 0; b < 0x400; b++) for (let side = 0; side < 4; side++) walls[4 * b + side] = g.wall(b, side);
      return {
        level: s.level, wallSet: s.world.levels.find(l => l.level === s.level)!.wallSet,
        block, x: block & 31, y: block >> 5, facing: g.u16(L.dir) & 3, walls, vmp: g.ds.slice(L.wallVmp, L.wallVmp + 256),
      };
    },
    save(s) {
      return new TextEncoder().encode(JSON.stringify({
        v: 1, level: s.level, tick: s.tick, doorsAt: s.doorsAt, missing: s.missing,
        ds: SAVED.map(([at, n]) => b64(s.g.ds.subarray(at, at + n))),
      }));
    },
    restore(world, bytes) {
      const j = JSON.parse(new TextDecoder().decode(bytes)) as { v: number; level: number; tick: number; doorsAt: number; missing: Record<number, number>; ds: string[] };
      if (j.v !== 1) throw new Error('not a save of this version');
      const s = makeState(world);
      loadLevel(s, j.level);
      SAVED.forEach(([at], i) => s.g.ds.set(unb64(j.ds[i]!), at));
      s.tick = j.tick; s.doorsAt = j.doorsAt; s.missing = j.missing;
      return s;
    },
    coverage(): CoverageRow[] {
      return [
        { area: 'steps, turns, passability', grade: 'harness' },
        { area: 'doors and wall switches', grade: 'harness', note: 'where on the wall a click lands is not checked; door timing hyp' },
        { area: 'level scripts', grade: 'harness', note: `the interpreter and ${Object.keys(NATIVES).length} of the game's functions; the others are reported and do nothing` },
        { area: 'level loading', grade: 'code', note: 'wall table harness; grid and start of level read from the code' },
        { area: '3D view', grade: 'hyp', note: 'walls only: no door pictures, decorations, items or monsters; not compared with the program' },
        { area: 'start square, level changes, party, items, monsters, combat, magic, shops, dialogue, sound', grade: 'open' },
      ];
    },
  };
}
