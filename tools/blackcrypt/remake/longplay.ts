/**
 * A player for the Black Crypt remake without a browser: it starts a new game and plays on the way a person would, and says how far it got and what went wrong.
 *
 *   npx tsx tools/blackcrypt/remake/longplay.ts --seed 1 --presses 40000 --seconds 60 [--strong 500] [--log] [--out DIR]
 *
 * Every input is a press the exploring screen or the inventory lists (`BcGameSource.actions` / `perform` -> `BcUi.press` -> the verified dispatcher), on the click regions of the
 * picture as it is drawn (`headless.ts`); no debug command. It does read the state to decide (walls, doors, what an object is): it is a tester, not a fair opponent. The same
 * seed and options play the same game. `--strong N` is the labelled fallback: N extra hit points for every member, written into memory once.
 * `--map N` starts on level N instead of level 1 (debug: the party was never led there).
 *
 * What it reports (`findings`): a thing that should be clickable from where the party stands and is not, a press the screen lists and the input refuses, a press answered with
 * "not ported", a step that ends elsewhere than the game's own rule says, a restored save that goes another way than the running game, an exception.
 *
 * It never answers a riddle: a typed-answer plate (object type 0x21) that asks one is counted by level (`questions`) and left with Esc; nothing about it is read.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileSetFromMap } from '../../remake/engine';
import { checkGameView } from '../../remake-ui/check';
import { BcEngine, bcItemInfo, type BcCmd, type BcEvent, type BcState, type BcView, type BcWorld } from './engine';
import { bcEngine } from './shell-entry';
import type { AssetAccess } from '../../remake/registry';
import { BcGameSource } from './game-view';
import { ASSETS, attachLive, haveAssets, loadViewHeadless, type HeadlessScene } from './headless';
import { drawnHotspots } from './live-play';
import { BcUi, type DrawnHotspot, type UiOut } from './ui';
import { CELL, OBJ } from '../rules-spell9';
import { SLOT_CLASS } from '../rules-inventory';
import { SCROLL_LINE, scrollLines } from '../rules-missile';
import { weaponInfo } from '../rules';

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), '../../../data/blackcrypt/amiga');
export const haveLongPlay = () => haveAssets() && ['bcdfs', 'bcdfp', 'bcdft'].every(n => existsSync(resolve(DATA, n))) && existsSync(resolve(ASSETS, 'data/rules-tables.json'));
const table = <T>(rel: string): T => JSON.parse(readFileSync(resolve(ASSETS, rel), 'utf8')) as T;
/** the user's files with the rules bound as the shell binds them */
export async function loadWorld(): Promise<BcWorld> {
  const engine = await bcEngine({ json: async (rel: string) => table(rel) } as unknown as AssetAccess);
  return engine.load(fileSetFromMap(new Map(['bcdfs', 'bcdfp', 'bcdft'].map(n => [n, new Uint8Array(readFileSync(resolve(DATA, n)))] as const))), 'amiga');
}

export interface LongOptions { seed: number; presses: number; seconds?: number; /** the labelled fallback: extra hit points */ strong?: number; /** the labelled debug start on another level: nobody walked there */ map?: number; log?: (s: string) => void }
export interface LevelResult { first: number; presses: number; squares: number; visited: number }
export interface LongResult {
  seed: number; strong: number; presses: number; ticks: number; end: string; findings: Record<string, number>;
  levels: Record<number, LevelResult>; done: Record<string, number>; events: Record<string, number>;
  deaths: number; reloads: number; party: { level: number; hp: number; maxHp: number }[];
  /** typed-answer plates stood before, by level */ questions: Record<number, number>;
  /** what still bars the way at the end, on the level the bot stopped on and on every level it left */ barred: Record<number, string[]>;
}

const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;
/** classes below 0x10, and the item classes above it (game-rules 18, B.d-B.g) */
const ITEM_CLASS = new Set([0x13, 0x15, 0x18, 0x19, 0x1a, 0x1b, 0x1c, 0x23, 0x24, 0x25, 0x28, 0x29, 0x2a, 0x2b, 0x2c, 0x2d, 0x30]);
const isItem = (t: number) => (t < 0x10 && t !== 0x0f) || ITEM_CLASS.has(t);
/** ray spells worth throwing at a monster, and healing ones (spell ids, game-rules A.3) */
const CLEAR = new Set([21, 22, 24]);
const RAYS = new Set([0, 8, 11, 14, 16, 17, 23, 25, 28, 29, 30, 31, 33, 35, 36, 37, 38, 39, 47, 49, 50, 52, 55, 57, 58]);
const HEALS = new Set([3, 7, 9, 53]);

class Over extends Error {}
interface Node { x: number; y: number; cost: number; from: number; /** the step that leads here: the square stepped at */ via: number }
interface Goal { kind: string; x: number; y: number; facing?: number; id?: number; key?: number }

export class LongPlayer {
  st: BcState; readonly ui: BcUi; readonly src: BcGameSource; readonly res: LongResult;
  private readonly scenes = new Map<number, HeadlessScene>();
  private queue: BcCmd[] = [];
  private drawnAt = ''; private drawnNow: DrawnHotspot[] = [];
  private readonly visited = new Map<number, Set<number>>();
  /** tried and given up: goal key -> press count when it may be tried again */
  private readonly later = new Map<string, number>();
  private readonly pressed = new Map<string, number>();
  private readonly exits = new Map<string, number>();
  /** monsters no weapon the party has can hurt */
  private readonly avoid = new Set<number>();
  private bookAt = -1e9; private waits = 0;
  private saved: Uint8Array; private savedAt = 0; private sinceProgress = 0; private rounds = 1;
  private events: BcEvent[] = []; private readonly t0 = Date.now(); private readonly o: LongOptions;

  constructor(world: BcWorld, o: LongOptions) {
    this.o = o; this.st = BcEngine.newGame(world, o.seed, o.map ? { map: o.map } : {});
    const lists = table<{ inputRegions: ConstructorParameters<typeof BcUi>[0]['lists'] }>('data/rules-tables.json').inputRegions;
    this.ui = new BcUi({ lists, tickMs: 160 });
    this.src = new BcGameSource({ state: () => this.st, ui: this.ui, drawn: () => this.drawn(), send: u => this.send(u), assist: true });
    this.res = { seed: o.seed, strong: o.strong ?? 0, presses: 0, ticks: 0, end: '', findings: {}, levels: {}, done: {}, events: {}, deaths: 0, reloads: 0, party: [], questions: {}, barred: {} };
    if (o.strong) for (let k = 0; k < 4; k++) { const c = 0x1758 + 0xa8 * k; for (const w of [0x4e, 0x50]) this.a.setW(c + w, this.a.w(c + w) + o.strong); }
    this.saved = BcEngine.save(this.st);
  }
  private get a() { return this.st.sim.a; }
  private get x() { return this.a.w(0x1742); }
  private get y() { return this.a.w(0x1740); }
  private get f() { return this.a.w(0x1744) & 3; }
  private get v(): BcView { return BcEngine.view(this.st); }
  private cell(x: number, y: number) { return ((this.a.w(CELL(x, y)) << 16) | this.a.w(CELL(x, y) + 2)) >>> 0; }
  private find(what: string) { if (this.v.held && /listed|clicked|taken|no way|in hand/.test(what)) { this.did('presses refused while the party is held'); return; } this.res.findings[what] = (this.res.findings[what] ?? 0) + 1; if (this.res.findings[what] === 1) this.log(`FINDING ${what}`); }
  private did(what: string) { this.res.done[what] = (this.res.done[what] ?? 0) + 1; this.sinceProgress = 0; }
  private log(s: string) { this.o.log?.(`${String(this.res.presses).padStart(6)} m${this.st.map} (${this.x},${this.y}) f${this.f}  ${s}`); }
  private at() { return `level ${this.st.map} (${this.x}, ${this.y}) facing ${this.f}`; }

  // ------------------------------------------------------------------ input and time
  /** the picture is drawn only for a press in it: the panel's regions do not depend on it */
  private look = false;
  private drawn(): DrawnHotspot[] {
    if (!this.look) return [];
    const m = this.st.map, key = `${this.res.ticks}:${m}:${this.x}:${this.y}:${this.f}:${this.res.presses}`;
    if (key === this.drawnAt) return this.drawnNow;
    const pose = { level: m, x: this.x, y: this.y, facing: this.f as 0 | 1 | 2 | 3 };
    let s = this.scenes.get(m); if (!s) { s = loadViewHeadless(m, pose); attachLive(s, () => this.st); this.scenes.set(m, s); }
    s.view.setPose(pose); s.view.refreshLive();
    this.drawnAt = key; return (this.drawnNow = drawnHotspots(s.view.items, s.view.banks, 0));
  }
  private send(u: UiOut) { this.queue.push(...u.cmds); for (const n of u.notes) if (/not ported|not wired/.test(n)) this.find(`answered "${n.replace(/^[^:]*: /, '')}"`); }
  private tick(n = 1): BcEvent[] {
    const all: BcEvent[] = [];
    this.clock();
    for (let i = 0; i < n; i++) {
      const ev = BcEngine.step(this.st, this.queue.splice(0)); this.res.ticks++;
      for (const e of ev) { this.res.events[e.what] = (this.res.events[e.what] ?? 0) + 1; if (/open$|unsupported|ignored/.test(e.what) && !/door|picker|scroll/.test(e.what)) this.find(`event ${e.what}`); }
      all.push(...ev); this.send(this.ui.advance(160, this.v));
      if (this.st.sim.gameOver) throw new Over('party dead');
    }
    this.events = all; return all;
  }
  private clock() { if (this.res.presses >= this.o.presses || (this.o.seconds && Date.now() - this.t0 > this.o.seconds * 1000)) throw new Over('time'); }
  /** a press the screen lists; false = not listed now. It counts as one input and one tick goes by */
  private act(id: string, ticks = 1): boolean {
    this.clock();
    this.look = /^bc\.r\d\.6[4-9a-f]\./.test(id);
    const listed = this.src.during(this.v, () => { if (!this.src.actions().some(a => a.id === id && !a.disabled)) return false; if (!this.src.perform(id)) this.find(`listed but refused: ${id}`); return true; });
    if (!listed) return false;
    this.res.presses++; const L = this.level(); L.presses++; this.sinceProgress++;
    this.tick(ticks); return true;
  }
  private press(region: number, button: 'left' | 'right' = 'left', ticks = 1) { return this.act(`bc.r${this.ui.st.mode}.${region.toString(16).padStart(2, '0')}.${button}`, ticks); }
  private level() { return (this.res.levels[this.st.map] ??= { first: this.res.presses, presses: 0, squares: 0, visited: 0 }); }
  private seen() { let s = this.visited.get(this.st.map); if (!s) { s = new Set(); this.visited.set(this.st.map, s); } return s; }

  /** back to the exploring screen */
  private home(): void {
    for (let g = 0; g < 8; g++) {
      const v = this.v;
      if (v.plaque) { this.act('bc.dismiss'); continue; }
      if (v.reader || v.picker) { this.leaveQuestion(); continue; }
      if (this.ui.st.mode !== 1) { this.act('bc.back'); continue; }
      if (this.ui.st.options) { this.press(9); continue; }
      return;
    }
    this.find(`cannot get back to the exploring screen from mode ${this.ui.st.mode}`); throw new Over('stuck screen');
  }
  /** a picker or a scroll is the original's own screen: a press there */
  private leaveQuestion() { const p = this.v.picker; this.res.presses++; this.send(p?.kind === 'char' ? this.ui.key('F1', this.v) ?? this.ui.pointer(0, 0, 'right', this.v, []) : this.ui.pointer(0, 0, 'right', this.v, [])); this.tick();
    if (this.v.picker || this.v.reader) { this.send(this.ui.pointer(160, 180, 'right', this.v, [])); this.tick(); } }

  // ------------------------------------------------------------------ the map as the game has it
  /** what a step onto the square meets, by the game's enter test (rules-death.ts enterParty), read without entering */
  private meet(x: number, y: number): { t: 'free' | 'monster' | 'door' | 'locked' | 'shut' | 'block' | 'field' | 'jump'; id?: number; nx?: number; ny?: number; map?: number; cost: number } {
    const a = this.a; let cost = 1;
    for (const id of this.st.sim.chain(x, y)) {
      const o = OBJ(id), t = a.b(o + 5), inert = a.w(o + 0xa) !== 0;
      if (a.w(o) & 0x8000) return { t: this.avoid.has(id) ? 'block' : 'monster', id, cost: 6 };
      if (t === 0x11 && !(a.b(o + 0xf) & 1)) {
        if (a.w(o + 0xe) === 2) return { t: 'locked', id, cost: 4 };
        return { t: this.st.sim.chain(x, y).some(q => a.b(OBJ(q) + 5) === 0x0f) ? 'door' : 'shut', id, cost: 4 };
      }
      if ((t === 0x14 || t === 0x12) && !inert && !(t === 0x14 && a.w(o + 0x10) === 1)) {
        const w = a.w(o + 0x10), map = t === 0x12 && (w === 2 || w === 3) ? a.b(o + 7) : 0;
        if (w === 4) return { t: 'free', cost: 1 };
        return { t: 'jump', id, nx: a.w(o + 0xc), ny: a.w(o + 0xe), map, cost: t === 0x14 ? 25 : 2 };
      }
      if ((t === 0x17 || t === 0x2f) && !inert || t === 0x1f) return { t: 'block', id, cost: 0 };
      if (t === 0x10 && !inert) { const k = a.w(o + 0xc); if (k === 2 || (k === 3 && a.w(o + 0x10) === 1)) return { t: 'field', id, cost: 8 }; if (k === 3) cost += 12; }
      if (t === 0x1e && !inert) cost += 4;
    }
    return { t: 'free', cost };
  }
  private wall(x: number, y: number, d: number) { return (this.cell(x, y) & (0x1000 << d)) !== 0; }
  private keyFor(lockSquare: number): number {
    const a = this.a, x = lockSquare & 63, y = lockSquare >> 6;
    for (const id of this.st.sim.chain(x, y)) if (a.b(OBJ(id) + 5) === 0x22 && a.w(OBJ(id) + 0xe)) { const want = a.w(OBJ(id) + 0xc); for (const it of this.carried()) if (a.b(OBJ(it.id) + 5) === 6 && a.w(OBJ(it.id) + 0xc) === want) return it.id; }
    return 0;
  }
  /** every square the party can come to now, cheapest first, with the way there */
  private reach(): { nodes: Map<number, Node>; exits: Goal[] } {
    const nodes = new Map<number, Node>(), exits: Goal[] = [], s = this.y * 64 + this.x; nodes.set(s, { x: this.x, y: this.y, cost: 0, from: -1, via: -1 });
    const open: Node[] = [nodes.get(s)!], done = new Set<number>();
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (open[i].cost < open[bi].cost) bi = i;
      const n = open.splice(bi, 1)[0], k = n.y * 64 + n.x; if (done.has(k)) continue; done.add(k);
      for (let d = 0; d < 4; d++) {
        if (this.wall(n.x, n.y, d)) continue;
        const x = n.x + DIRS[d][0], y = n.y + DIRS[d][1]; if (x < 0 || y < 0 || x > 63 || y > 63) continue;
        if ((this.later.get(`edge:${this.st.map}:${k}:${d}`) ?? 0) > this.res.presses) continue;
        const m = this.meet(x, y), via = y * 64 + x; let tx = x, ty = y;
        if (m.t === 'block' || m.t === 'shut' || (m.t === 'field' && !this.means(m.id!)) || (m.t === 'locked' && !this.keyFor(via))) continue;
        if (m.t === 'jump') { if (m.map) { exits.push({ kind: 'exit', x: n.x, y: n.y, facing: d, id: m.map, key: via }); continue; } tx = m.nx!; ty = m.ny!; }
        const q = ty * 64 + tx, c = n.cost + m.cost, old = nodes.get(q);
        if (!old || c < old.cost) { const e = { x: tx, y: ty, cost: c, from: k, via }; nodes.set(q, e); open.push(e); }
      }
    }
    return { nodes, exits };
  }

  // ------------------------------------------------------------------ moving
  private face(d: number): boolean { for (let g = 0; g < 4 && this.f !== d; g++) if (!this.act(((d - this.f) & 3) === 3 ? 'bc.r1.05.left' : 'bc.r1.06.left', 2)) return false; return this.f === d; }
  /** one step in map direction d; true = the party moved. A door is opened, a monster fought */
  private step(d: number): boolean {
    const x = this.x + DIRS[d][0], y = this.y + DIRS[d][1], via = y * 64 + x, m = this.meet(x, y), map = this.st.map;
    if (m.t === 'monster') { this.face(d); this.fight(); return false; }
    if (m.t === 'locked') { this.unlock(d); return false; }
    if (m.t === 'field') { this.dispel(d, m.id!); return false; }
    if (m.t === 'door') {
      if (!this.face(d)) return false;
      if (!this.press(0x64, 'left', 6)) { this.find(`a door with a chain cannot be clicked: ${this.at()}`); this.later.set(`edge:${map}:${this.y * 64 + this.x}:${d}`, 1e9); return false; }
      if (this.meet(x, y).t === 'door') { this.later.set(`edge:${map}:${this.y * 64 + this.x}:${d}`, this.res.presses + 60); } else this.did('doors opened');
      return false;
    }
    const rel = (d - this.f) & 3, region = [2, 4, 1, 3][rel], from = this.y * 64 + this.x;
    if (!this.press(region, 'left', 2)) { if (this.v.held) { this.tick(8); return false; } this.find(`no way to step: ${this.at()}`); return false; }
    const why = this.events.find(e => e.what === 'blocked'), moved = this.events.some(e => e.what === 'step-party');
    if (moved) {
      this.level().visited = this.seen().size; const seen = map === this.st.map ? this.seen() : this.visited.get(map)!;
      if (!seen.has(via)) { seen.add(via); this.sinceProgress = 0; } this.seen().add(this.y * 64 + this.x);
      if (m.t === 'free' && map === this.st.map && this.y * 64 + this.x !== via && !this.events.some(e => /^(trap|trigger|teleport|special)/.test(e.what))) this.find(`a plain step went elsewhere: ${map} (${x}, ${y}) -> ${this.at()}`);
    } else {
      if (why && why.why !== 'monster') this.find(`step refused (${String(why.why)}) where the way looked open: level ${map} (${x}, ${y})`);
      this.later.set(`edge:${map}:${from}:${d}`, this.res.presses + 25);
    }
    return moved;
  }
  /** walk to a square; false = something came between */
  private go(nodes: Map<number, Node>, x: number, y: number): boolean {
    const path: { from: number; via: number; to: number }[] = []; let k = y * 64 + x;
    for (let n = nodes.get(k); n && n.from >= 0; n = nodes.get(k)) { path.unshift({ from: n.from, via: n.via, to: k }); k = n.from; }
    for (const p of path) {
      for (let g = 0; ; g++) {
        if (this.threat()) return false;
        const here = this.y * 64 + this.x; if (here !== p.from) return false;
        const d = DIRS.findIndex(([dx, dy]) => this.x + dx === (p.via & 63) && this.y + dy === p.via >> 6); if (d < 0) return false;
        const map = this.st.map; if (this.step(d)) { if (this.st.map !== map || this.y * 64 + this.x !== p.to) return false; break; }
        if (g > 3) return false;
      }
    }
    return this.x === x && this.y === y;
  }

  // ------------------------------------------------------------------ fighting, resting
  private near(): number { for (let i = 0; i < 4; i++) { const d = (this.f + i) & 3; if (!this.wall(this.x, this.y, d)) { const x = this.x + DIRS[d][0], y = this.y + DIRS[d][1]; if (x >= 0 && y >= 0 && x < 64 && y < 64 && this.meet(x, y).t === 'monster') return d; } } return -1; }
  private threat(): boolean { if (this.near() < 0) return false; this.fight(); return true; }
  private fight() {
    this.home(); let quiet = 0; const e0 = this.res.events['monster-dead'] ?? 0;
    for (let g = 0; g < 400; g++) {
      const d = this.near(); if (d < 0) { if (++quiet > 3) break; this.tick(); continue; } quiet = 0;
      if (this.v.held) { this.tick(4); continue; }
      if (this.f !== d) { this.face(d); continue; }
      const foe = this.st.sim.chain(this.x + DIRS[d][0], this.y + DIRS[d][1]).find(i => this.a.w(OBJ(i)) & 0x8000)!;
      if (!this.arm(foe)) { this.avoid.add(foe); this.did('monsters left alone (no weapon hurts them)'); return; }
      const v = this.v; let acted = false;
      for (let pos = 0; pos < 4; pos++) {
        const k = v.order[pos], p = v.party[k]; if (!p.alive) continue;
        if (k !== 0) { const i = p.slots.findIndex(s => RAYS.has(s)); if (i >= 0) { if (this.ui.st.sel !== k) this.press(0x46 + k); if (this.press(0x50 + i, 'left', 2)) { acted = true; if (this.v.picker || this.v.reader) this.leaveQuestion(); continue; } } }
        const h = p.busy & 1 ? 0 : 1, second = pos > 1 && v.party[v.order[pos === 2 ? 1 : 0]].alive;   // the back row strikes only when the one before it is dead
        if (!second && p.busy !== 3 && (h || k === 0) && (h ? !p.hands[1] || this.weapon(p.hands[1]) : p.hands[0] !== 0 && this.weapon(p.hands[0]))) {
          const e = this.res.events.swing ?? 0, m = this.near() === this.f; if (this.press(0x3c + pos)) { acted = true; if (this.v.reader || this.v.picker) this.leaveQuestion(); }
          if (m && this.v.party[k].busy === p.busy && (this.res.events.swing ?? 0) === e && !this.events.some(q => /attack|throw|shot/.test(q.what))) this.find(`an attack press does nothing (class ${this.a.b(OBJ(p.hands[h]) + 5)}, ${h ? 'right' : 'left'} hand)`);
        }
        if (this.near() < 0) break;
      }
      if (!acted) this.tick(2);
      if (g === 399) { this.find(`a fight that does not end: ${this.at()}`); this.later.set(`edge:${this.st.map}:${this.y * 64 + this.x}:${d}`, this.res.presses + 2000); }
    }
    const won = (this.res.events['monster-dead'] ?? 0) - e0; if (won > 0) { this.did('fights'); this.log(`fight over, ${won} dead, hp ${this.v.party.map(p => p.hp).join(' ')}`); }
  }
  /** can the front row hurt this monster? The Fighter takes the best blade for it from the bags first */
  private arm(foe: number): boolean {
    const a = this.a, type = a.b(OBJ(foe) + 1), v = this.v, rate = (k: number, id: number) => {
      const p = v.party[k]; if (id && !(this.weapon(id) && a.b(OBJ(id) + 5) !== 0x24 && (a.b(OBJ(id) + 4) & (1 << p.cls)))) return -1;
      const i = weaponInfo({ cls: p.cls, level: p.level, gfx: id ? a.w(OBJ(id)) : 0, extra: id ? a.w(OBJ(id) + 0xc) : 0, monType: type, activeItem36Gfx: 0 }, this.st.world.rules.weaponBase); return !i || i.base < 0 ? -1 : i.base + i.sides / 2 + i.bonus;
    };
    const now = rate(0, v.party[0].hands[1]), best = this.carried().map(c => [rate(0, c.id), c.id]).reduce((b, c) => (c[0] > b[0] ? c : b), [now + 1, 0]);
    if (best[1] && v.party[0].alive && !v.party[0].busy && this.fetch(best[1])) { this.home(); this.press(0x15 + 10 * v.order.indexOf(0)); if (this.v.party[0].hands[1] === best[1]) { this.did('better weapons taken in hand'); this.log(`weapon #${best[1]} ${a.w(OBJ(best[1])).toString(16)} rate ${best[0]} for #${v.party[0].hands[1]} rate ${now}, in hand #${a.w(0x1a22)}, busy ${v.party[0].busy}`); } if (a.w(0x1a22)) this.stow(); }
    const w = this.v; return w.order.some((k, pos) => w.party[k].alive && ((pos < 2 && rate(k, w.party[k].hands[1]) >= 0) || (k !== 0 && w.party[k].slots.some(s => RAYS.has(s)))));
  }
  private weapon(id: number) { const c = this.a.b(OBJ(id) + 5); return c <= 3 || c === 0x24; }
  private hurt() { return this.v.party.some(p => p.alive && p.hp < p.maxHp * 0.55); }
  private rest() {
    if (this.near() >= 0 || !this.v.party.some(p => p.alive && p.food > 2100 && p.water > 2100)) return;
    this.home(); this.memorise(); this.home(); const before = this.v.party.map(p => p.hp).join(' ');
    if (!this.press(8)) return; if (!this.press(0x5a)) { this.find(`the rest button is not listed: ${this.at()}`); return; }
    const n0 = this.v.party.filter(p => p.alive).length;
    for (let g = 0; g < 400; g++) { this.tick(16); const v = this.v; if (!v.resting || this.near() >= 0 || v.party.filter(p => p.alive).length < n0 || v.party.every(p => !p.alive || p.hp >= p.maxHp * 0.9) || v.party.some(p => p.alive && (p.food < 2050 || p.water < 2050))) break; }
    if (this.v.resting) this.press(0x5a); this.home(); this.did('rests'); this.log(`rested: ${before} -> ${this.v.party.map(p => p.hp).join(' ')}`);
  }
  /** the spell book: rays (and healing for those who have none ready) from every owned page, by the book's own clicks */
  private memorise() {
    this.bookAt = this.res.presses;
    for (let k = 1; k < 4; k++) {
      if (!this.v.party[k].alive || !this.v.party[k].slots.includes(255)) continue;
      this.home(); if (this.ui.st.sel !== k && !this.press(0x46 + k)) continue; if (!this.press(0x0e)) { this.find('the spell book button is not listed'); return; }
      for (let pg = 0; pg < 5; pg++) {
        const v = this.v, p = v.party[k], page = v.book?.pages[p.page]; if (page?.owned) page.spells.forEach((s, row) => { if (!s.timer && s.level <= p.level && (CLEAR.has(s.id) ? !p.slots.some(q => CLEAR.has(q)) : RAYS.has(s.id) || HEALS.has(s.id)) && this.v.party[k].slots.includes(255)) { const n = this.v.party[k].spells.length; this.press(row); if (this.v.party[k].spells.length > n) this.did('spells memorised'); } });
        if (!this.press(0x14)) break;
      }
    }
    this.home();
  }
  private heal() {
    for (let k = 1; k < 4; k++) for (;;) {
      const v = this.v, i = v.party[k].slots.findIndex(s => HEALS.has(s)), pos = v.order.reduce((b, c, q) => (v.party[c].alive && (b < 0 || v.party[c].hp / v.party[c].maxHp < v.party[v.order[b]].hp / v.party[v.order[b]].maxHp) ? q : b), -1);
      if (i < 0 || !v.party[k].alive || pos < 0 || v.party[v.order[pos]].hp > v.party[v.order[pos]].maxHp * 0.6) break;
      this.home(); if (this.ui.st.sel !== k) this.press(0x46 + k); const n = v.party[k].spells.length; if (!this.press(0x50 + i)) break;
      if (this.v.picker?.kind === 'char') {
        const rects = this.ui.regionsNow([]); let hit = false;
        for (const r of rects) { if (hit || !(r.mask & 0x20)) continue; const before = JSON.stringify(this.v.picker); this.res.presses++; this.send(this.ui.pointer(r.x + (r.w >> 1), r.y + (r.h >> 1), 'left', this.v, [])); this.tick(); if (JSON.stringify(this.v.picker) !== before) hit = true; }
        if (!hit) { this.find('the healing question takes no click'); this.leaveQuestion(); }
      }
      if (this.v.party[k].spells.length >= n) break; this.did('healing cast');
    }
  }
  private eat() {
    for (let k = 0; k < 4; k++) for (const [need, cls] of [['food', 0x0e], ['water', 5]] as const) for (let g = 0; g < 6; g++) {
      const p = this.v.party[k]; if (!p.alive || p[need] > 2600) break;
      const it = this.carried().find(c => this.a.b(OBJ(c.id) + 5) === cls && (cls === 0x0e || (this.a.w(OBJ(c.id) + 0xe) === 0x9e && this.a.b(OBJ(c.id) + 7) !== 0))); if (!it) break;
      if (!this.fetch(it.id)) break; this.open(k); const was = p[need]; for (let q = 0; q < 8 && this.a.w(0x1a22) === it.id && this.v.party[k][need] < 4000; q++) if (!this.press(0x11)) break;
      if (this.v.party[k][need] > was) this.did(need === 'food' ? 'meals' : 'drinks'); if (this.a.w(0x1a22)) this.stow(); if (this.v.party[k][need] <= was) break;
    }
    this.home();
  }

  // ------------------------------------------------------------------ things
  /** everything in the party's containers: who, which box, which cell */
  private carried(): { id: number; k: number; box: number; cell: number }[] {
    const a = this.a, out: { id: number; k: number; box: number; cell: number }[] = [];
    for (let k = 0; k < 4; k++) for (let b = 0; b < 5; b++) { const box = a.w(0x1758 + 0xa8 * k + 0x3a + 2 * b); if (box) for (let id = a.w(OBJ(box) + 0xc), g = 0; id && g < 32; id = a.w(OBJ(id) + 0x12), g++) out.push({ id, k, box: b, cell: a.b(OBJ(id) + 6) }); }
    return out;
  }
  private open(k: number) { if (this.ui.st.mode === 2 && this.ui.st.cur === k) return true; return this.act(`bc.char.${k}`) && this.ui.st.mode === 2; }
  /** a carried thing into the hand */
  private fetch(id: number): boolean {
    const c = this.carried().find(q => q.id === id); if (!c || this.a.w(0x1a22)) return false;
    if (!this.open(c.k)) return false; if (this.v.party[c.k].openBox !== c.box) this.press(0x14 + c.box);
    this.press(0x1e + c.cell); if (this.a.w(0x1a22) !== id) { this.find(`a carried item cannot be taken in hand (class ${this.a.b(OBJ(id) + 5)})`); if (this.a.w(0x1a22)) this.stow(); return false; }
    return true;
  }
  /** the thing in hand is worn, wielded or put away; else it goes back on the floor */
  private stow(): void {
    const id = this.a.w(0x1a22); if (!id) return; const cls = this.a.b(OBJ(id) + 5), info = bcItemInfo(this.st, id)!, gone = () => this.a.w(0x1a22) !== id;
    for (let k = 0; k < 4 && !gone(); k++) {
      const p = this.v.party[k]; if (!p.alive || p.busy) continue; const word = (i: number) => p.pack[i];
      if (cls === 0x13 || cls === 0x23) { const b = cls === 0x23 && (info.gfx === 0xaa || info.gfx === 0x1a) ? 4 : [0, 1, 2, 3].find(q => !p.boxes[q]); if (b !== undefined && !p.boxes[b] && this.open(k)) this.press(0x14 + b); if (gone()) { this.did('containers taken'); if (this.a.w(0x1a22)) continue; } }
      else if (info.usable & (1 << p.cls)) {
        const i = [...SLOT_CLASS].findIndex((c, q) => c === cls && !word(q)), hand = (cls <= 3 || cls === 8 || cls === 0x24) ? [2, 3].find(q => !word(q)) : undefined, slot = i >= 0 ? i : hand;
        if (slot !== undefined && this.open(k)) { this.press(0x0a + (slot % 6)); if (gone()) this.did('things worn'); }
      }
    }
    for (let k = 0; k < 4 && !gone(); k++) {
      const p = this.v.party[k]; if (!p.alive) continue;
      for (let b = 0; b < 4 && !gone(); b++) if (p.boxes[b] && this.open(k)) this.press(0x14 + b);
    }
    this.home();
    if (this.a.w(0x1a22) === id) { this.press(0x65); this.later.set(`item:${this.st.map}:${id}`, 1e9); if (this.a.w(0x1a22)) this.find(`nothing can be done with the thing in hand (class ${cls})`); }
    else if (this.a.w(0x1a22)) this.stow();
  }
  private unlock(d: number) {
    const x = this.x + DIRS[d][0], y = this.y + DIRS[d][1], key = this.keyFor(y * 64 + x), edge = `edge:${this.st.map}:${this.y * 64 + this.x}:${d}`;
    if (!key || !this.fetch(key)) { this.later.set(edge, this.res.presses + 400); return; }
    this.home(); this.face(d); if (!this.press(0x6b, 'left', 6)) this.find(`a lock cannot be clicked: ${this.at()}`);
    if (this.a.w(0x1a22)) { this.later.set(edge, this.res.presses + 400); this.find(`the key does not turn: ${this.at()}`); this.stow(); } else { this.did('locks opened'); this.log('unlocked'); }
  }

  /** how a magic field or a deadly glyph can be taken away now: a memorised spell or a scroll in a bag */
  private means(id: number): { k: number; slot: number } | { scroll: number; row: number; k: number } | null {
    const a = this.a, field = a.w(OBJ(id) + 0xc) === 2, need = a.w(OBJ(id) + 0xe), v = this.v, spells = field ? [22, 24] : [21], off = field ? 0x4c46 : 0x4e0a;
    if (this.cell(this.x, this.y) & 0x40000000) return null;
    for (let k = 1; k < 4; k++) if (v.party[k].alive && v.party[k].level >= need) { const slot = v.party[k].slots.findIndex(s => spells.includes(s)); if (slot >= 0) return { k, slot }; }
    for (const c of this.carried()) if (a.b(OBJ(c.id) + 5) === 4 && a.w(OBJ(c.id) + 0x10) >= need) { const row = scrollLines(a, c.id).findIndex(l => SCROLL_LINE[l]?.off === off), k = v.party.findIndex(p => p.alive && (a.b(OBJ(c.id) + 4) & (1 << p.cls))); if (row >= 0 && k >= 0) return { scroll: c.id, row, k }; }
    return null;
  }
  private dispel(d: number, id: number) {
    const m = this.means(id), edge = `edge:${this.st.map}:${this.y * 64 + this.x}:${d}`, x = this.x + DIRS[d][0], y = this.y + DIRS[d][1]; if (!m) { this.later.set(edge, this.res.presses + 100); return; }
    this.home(); this.face(d);
    if ('slot' in m) { if (this.ui.st.sel !== m.k) this.press(0x46 + m.k); this.press(0x50 + m.slot, 'left', 3); }
    else {
      const pos = this.v.order.indexOf(m.k), hand = 0x15 + 10 * pos; if (!this.fetch(m.scroll)) { this.later.set(edge, this.res.presses + 200); return; }
      this.home(); this.press(hand); for (let g = 0; g < 40 && this.v.party[m.k].busy; g++) this.tick();
      const was = this.a.w(0x1a22);   // the weapon waits in the hand meanwhile
      if (!this.press(0x3c + pos) || !this.v.reader) this.find(`a scroll does not open from the hand: ${this.at()}`); else { this.res.presses++; const u = this.ui.press(m.row, 'left', this.v, []); if (u) this.send(u); else this.find('a line of the scroll takes no click'); this.tick(3); if (this.v.reader) this.leaveQuestion(); this.did('scrolls read'); }
      for (let g = 0; g < 40 && this.v.party[m.k].busy; g++) this.tick();
      this.home(); if (this.a.w(0x1a22) !== was) this.find('the thing in hand changed while a scroll was read'); this.press(hand); if (this.a.w(0x1a22)) this.stow();
    }
    if (this.st.sim.chain(x, y).includes(id) && this.a.b(OBJ(id) + 5) === 0x10) { this.find(`a magic field stays after the spell: ${this.at()}`); this.later.set(edge, this.res.presses + 200); } else { this.did('fields dispelled'); this.log('field gone'); }
  }

  // ------------------------------------------------------------------ what to do next
  private goals(nodes: Map<number, Node>): Goal[] {
    const a = this.a, map = this.st.map, out: Goal[] = [], seen = this.seen(), ok = (k: string) => (this.later.get(k) ?? 0) <= this.res.presses;
    for (const [k, n] of nodes) {
      for (const id of this.st.sim.chain(n.x, n.y)) {
        const o = OBJ(id), t = a.b(o + 5), nib = a.b(o + 4) >> 4; if (a.w(o) & 0x8000) continue; const side = [1, 2, 4, 8].indexOf(nib);
        if (isItem(t) && t !== 0x0f && ok(`item:${map}:${id}`)) {
          if (side >= 0) { if (this.wall(n.x, n.y, side)) out.push({ kind: 'alcove', x: n.x, y: n.y, facing: side, id }); }
          else { const c = [0, 1, 2, 3].find(q => ((1 << ((q + 3) & 3)) | (1 << q)) === nib); if (c !== undefined) out.push({ kind: 'item', x: n.x, y: n.y, facing: c, id }); }
        }
        if (t === 0x1d && side >= 0 && !(a.b(o + 0xb) & 2) && (this.pressed.get(`${map}:${id}:${k}`) ?? 0) < this.rounds) out.push({ kind: 'switch', x: n.x, y: n.y, facing: side, id });
        if (t === 0x20 && side >= 0 && ok(`plaque:${map}:${k}:${side}`)) out.push({ kind: 'plaque', x: n.x, y: n.y, facing: side, id });
        if (t === 0x21 && side >= 0 && ok(`plate:${map}:${k}`)) out.push({ kind: 'question', x: n.x, y: n.y, facing: side, id });
      }
      for (let d = 0; d < 4; d++) if (!this.wall(n.x, n.y, d)) {
        const x = n.x + DIRS[d][0], y = n.y + DIRS[d][1]; if (x < 0 || y < 0 || x > 63 || y > 63) continue; const via = y * 64 + x;
        for (const id of this.st.sim.chain(x, y)) if (a.b(OBJ(id) + 5) === 0x1f && !(a.w(OBJ(id)) & 0x8000) && ok(`panel:${map}:${via}`)) {
          const o = OBJ(id), want = a.w(o + 0xe), fit = this.carried().find(c => (want ? a.b(OBJ(c.id) + 5) === 0x2b && a.w(OBJ(c.id) + 0xc) === want : a.w(OBJ(c.id)) === 0x12 && a.b(OBJ(c.id) + 7) === 0));
          if (fit) out.push({ kind: want ? 'panel' : 'fountain', x: n.x, y: n.y, facing: d, id: fit.id, key: via });
        }
        const m = this.meet(x, y); if (!seen.has(via) && m.t !== 'block' && m.t !== 'shut' && (m.t !== 'field' || this.means(m.id!)) && !m.map && (m.t !== 'locked' || this.keyFor(via)) && ok(`edge:${map}:${k}:${d}`)) out.push({ kind: 'walk', x: n.x, y: n.y, facing: d, key: via });
      }
    }
    return out;
  }
  private static readonly WEIGHT: Record<string, number> = { item: 0, alcove: 0, panel: 0, plaque: 3, question: 3, fountain: 6, switch: 12, walk: 5, exit: 1000 };
  private turn1() {
    this.home(); this.threat();
    if (this.a.w(0x1a22)) { this.stow(); return; }
    const v = this.v; if (v.party.some(p => p.alive && (p.food < 2300 || p.water < 2300))) this.eat();
    if (this.hurt()) { this.heal(); if (this.hurt()) this.rest(); }
    if (this.res.presses - this.bookAt > 250 && this.near() < 0) this.memorise();
    const { nodes, exits } = this.reach(); this.level().squares = Math.max(this.level().squares, nodes.size);
    const cost = (g: Goal) => (nodes.get(g.y * 64 + g.x)?.cost ?? 1e6) + LongPlayer.WEIGHT[g.kind] + (g.kind === 'exit' ? 400 * (this.exits.get(`${this.st.map}:${g.key}`) ?? 0) : 0) + (g.kind === 'walk' ? this.meet(g.key! & 63, g.key! >> 6).cost : 0);
    const all = [...this.goals(nodes), ...exits]; if (!all.length) { this.nothingLeft(); return; }
    const g = all.reduce((b, c) => (cost(c) < cost(b) ? c : b)), name = `${g.kind}:${this.st.map}:${g.y * 64 + g.x}:${g.facing}`; this.doing = `${g.kind} at (${g.x}, ${g.y}) facing ${g.facing}, party at (${this.x}, ${this.y})`;
    if (g.kind === 'exit' && this.sinceProgress > 1500) { this.nothingLeft(); }
    if (!this.go(nodes, g.x, g.y)) { const t = (this.pressed.get(name) ?? 0) + 1; this.pressed.set(name, t); if (t % 12 === 0) { this.later.set(g.kind === 'item' || g.kind === 'alcove' ? `item:${this.st.map}:${g.id}` : `edge:${this.st.map}:${g.y * 64 + g.x}:${g.facing}`, this.res.presses + 500); if (g.kind === 'exit') this.exits.set(`${this.st.map}:${g.key}`, (this.exits.get(`${this.st.map}:${g.key}`) ?? 0) + 1); } if (!this.events.length) this.tick(); return; }
    this.arrive(g);
  }
  private doing = '';
  private arrive(g: Goal) {
    const map = this.st.map, k = this.y * 64 + this.x, d = g.facing!;
    switch (g.kind) {
      case 'item': {
        this.face(d); const ok = this.press(0x65); if (!ok) this.find(`the floor cannot be clicked: ${this.at()}`);
        if (this.a.w(0x1a22)) { this.did('items taken'); if (this.a.w(0x1a22) !== g.id) this.did('another item of the pile came first'); this.stow(); } else { if (this.st.sim.chain(this.x, this.y).includes(g.id!)) this.find(`a floor item cannot be taken: ${this.at()}`); this.later.set(`item:${map}:${g.id}`, 1e9); }
        break;
      }
      case 'alcove': {
        this.face(d); if (!this.press(0x69)) { this.find(`an alcove cannot be clicked: ${this.at()}`); this.later.set(`item:${map}:${g.id}`, 1e9); break; }
        if (this.a.w(0x1a22)) { this.did('alcoves emptied'); this.stow(); } else { this.find(`the alcove's item cannot be taken: ${this.at()}`); this.later.set(`item:${map}:${g.id}`, 1e9); }
        break;
      }
      case 'switch': {
        this.face(d); const key = `${map}:${g.id}:${k}`; this.pressed.set(key, (this.pressed.get(key) ?? 0) + 1);
        if (!this.press(0x6d, 'left', 12)) this.find(`a switch cannot be clicked: ${this.at()}`); else { this.did('switches pressed'); this.log('switch'); }
        break;
      }
      case 'plaque': { this.face(d); this.later.set(`plaque:${map}:${k}:${d}`, 1e9); if (!this.press(0x6a)) this.find(`a plaque cannot be clicked: ${this.at()}`); else { this.did(this.v.plaque ? 'plaques read' : 'plaques refused'); this.home(); } break; }
      case 'question': {
        this.face(d); this.later.set(`plate:${map}:${k}`, 1e9);
        if (!this.press(0x6f)) this.find(`a typed-answer plate cannot be clicked: ${this.at()}`);
        else if (this.v.plate) { this.res.questions[map] = (this.res.questions[map] ?? 0) + 1; this.send(this.ui.key('Escape', this.v)!); this.tick(); if (this.v.plate) this.find(`a riddle cannot be left: ${this.at()}`); }
        else { this.did('plates opened (the manual is not asked)'); this.later.clear(); }
        this.home(); break;
      }
      case 'panel': case 'fountain': {
        this.later.set(`panel:${map}:${g.key}`, this.res.presses + (g.kind === 'panel' ? 30 : 3000)); if (!this.fetch(g.id!)) break; this.home(); this.face(d);
        const b = [this.a.b(OBJ(g.id!) + 7), this.a.w(0x1a22)]; if (!this.press(0x6e, 'left', 8)) this.find(`a panel or fountain cannot be clicked: ${this.at()}`);
        if (g.kind === 'panel') { if (this.a.w(0x1a22)) this.find(`a fitting piece is not taken: ${this.at()}`); else this.did('panel pieces set'); } else if (this.a.b(OBJ(g.id!) + 7) !== b[0]) this.did('flasks filled'); else this.find(`the flask is not filled: ${this.at()}`);
        if (this.a.w(0x1a22)) this.stow(); break;
      }
      case 'walk': { for (let i = 0; i < 4 && this.st.map === map && this.y * 64 + this.x === k; i++) { if (this.step(d)) break; } break; }
      case 'exit': {
        const e = `${map}:${g.key}`; this.exits.set(e, (this.exits.get(e) ?? 0) + 1); this.barred(); this.keep(true);
        for (let i = 0; i < 4 && this.st.map === map; i++) this.step(d);
        if (this.st.map !== map) { if (this.st.map !== g.id) this.find(`the stairs led to ${this.st.map}, not ${g.id}`); this.log(`now on level ${this.st.map}`); if (!this.res.levels[this.st.map]) this.sinceProgress = 0; this.level(); this.keep(true); }
        break;
      }
    }
  }
  /** what bars the way on this level as it is now */
  private barred() {
    const { nodes } = this.reach(), a = this.a, out = new Map<string, number>();
    for (const n of nodes.values()) for (let d = 0; d < 4; d++) if (!this.wall(n.x, n.y, d)) {
      const x = n.x + DIRS[d][0], y = n.y + DIRS[d][1]; if (x < 0 || y < 0 || x > 63 || y > 63 || nodes.has(y * 64 + x)) continue; const m = this.meet(x, y); if (m.t === 'jump' || m.t === 'free') continue;
      out.set(`${m.t}${m.id ? ` 0x${a.b(OBJ(m.id) + 5).toString(16)}` : ''} (${x}, ${y})`, 1);
    }
    this.res.barred[this.st.map] = [...out.keys()];
  }
  private nothingLeft() {
    // a monster that cannot be hurt stands in the way: it moves on, or the party goes round it
    if (this.waits < 150 && [...this.avoid].some(id => this.st.sim.monsterIds.includes(id) && [0, 1, 2, 3].some(d => !this.wall(this.x, this.y, d) && this.st.sim.chain(this.x + DIRS[d][0], this.y + DIRS[d][1]).includes(id)))) { this.waits++; this.tick(4); return; } if (this.rounds >= 4) throw new Over('nothing left to do'); this.rounds++; this.sinceProgress = 0; this.exits.clear(); this.log(`nothing new: every switch may be pressed again (round ${this.rounds})`); this.tick(16); }

  // ------------------------------------------------------------------ saves
  private keep(force = false) {
    if (!force && (this.res.presses - this.savedAt < 300 || this.near() >= 0 || this.hurt())) return; if (this.v.party.some(p => !p.alive)) return;
    this.saved = BcEngine.save(this.st); this.savedAt = this.res.presses;
    const twin = BcEngine.restore(this.st.world, this.saved); if (Buffer.compare(BcEngine.save(twin), this.saved)) this.find('a restored game does not save the same bytes');
    for (let i = 0; i < 12; i++) BcEngine.step(twin, []); this.tick(12); if (Buffer.compare(BcEngine.save(twin), BcEngine.save(this.st))) this.find(`a restored game goes another way (level ${this.st.map})`);
    this.look = true; for (const e of checkGameView(this.src.snapshot())) this.find(`model: ${e}`);
  }
  private reload() { this.res.reloads++; this.st = BcEngine.restore(this.st.world, this.saved); for (let i = 0; i < 1 + (this.res.reloads % 7); i++) BcEngine.step(this.st, []); this.queue = []; this.ui.st.mode = 1; this.ui.st.options = 0; this.drawnAt = ''; this.log(`loaded the last save (${this.res.reloads})`); }

  run(): LongResult {
    this.seen().add(this.y * 64 + this.x); let tries = 0, at = 0, still = 0, last = 0;
    for (;;) {
      try { this.clock(); this.turn1(); still = this.res.presses === last && !this.waits ? still + 1 : 0; if (this.res.presses !== last) this.waits = 0; last = this.res.presses; if (still > 60) { this.log(`stalled: ${this.doing}`); throw new Over(`stalled: ${this.doing}`); } if (this.v.won) throw new Over('won'); if (this.v.party.some(p => !p.alive) && tries < 6) { this.res.deaths++; tries++; this.reload(); } else this.keep(); if (this.savedAt !== at) { at = this.savedAt; tries = 0; } }
      catch (e) {
        if (!(e instanceof Over)) { this.find(`exception: ${(e as Error).message} at ${((e as Error).stack ?? '').split('\n')[1]?.trim().replace(/\(.*\/(.*)\)/, '$1')}`); this.res.end = 'exception'; break; }
        if (e.message === 'party dead' && this.res.reloads < 40) { this.res.deaths++; this.reload(); continue; }
        this.res.end = e.message; break;
      }
    }
    try { this.barred(); } catch { /* the state at an exception */ }
    this.res.party = this.v.party.map(p => ({ level: p.level, hp: p.hp, maxHp: p.maxHp })); return this.res;
  }
}

export const longPlay = (world: BcWorld, o: LongOptions): LongResult => new LongPlayer(world, o).run();

async function main() {
  const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? undefined : process.argv[i + 1]; };
  const lines: string[] = [], log = process.argv.includes('--log'), p = new LongPlayer(await loadWorld(), { seed: +(arg('seed') ?? 1), presses: +(arg('presses') ?? 40000), map: arg('map') ? +arg('map')! : undefined, seconds: arg('seconds') ? +arg('seconds')! : undefined, strong: arg('strong') ? +arg('strong')! : undefined, log: s => { lines.push(s); if (log) console.log(s); } });
  const r = p.run(); console.log(JSON.stringify(r, null, 1)); const out = arg('out');
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(resolve(out, `seed${r.seed}.json`), JSON.stringify(r)); writeFileSync(resolve(out, `seed${r.seed}.log`), lines.join('\n')); writeFileSync(resolve(out, `seed${r.seed}.save`), BcEngine.save(p.st)); }
}
if (process.argv[1]?.endsWith('longplay.ts')) void main();
