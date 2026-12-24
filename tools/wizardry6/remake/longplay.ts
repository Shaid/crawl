/**
 * A player for the Wizardry 6 remake at the engine level (no browser): it plays a game from an empty roster the way a person would, and says how far it got.
 *
 *   npx tsx tools/wizardry6/remake/longplay.ts --seed 1 --steps 60000 [--seconds S] [--party FILE] [--out DIR] [--strong 200] [--rogue] [--log]
 *
 * It sends only what the shell sends for a player's keys and clicks ({@link PLAYER_CMDS}; no warp, encounter, chest, meet, camp, equip or plan command) and never writes to the
 * engine's memory. It does read the state to decide (walls, doors, hit points, what a menu offers): it is a tester, not a fair opponent. The same seed and options play the
 * same game. `strong` is a separate kind of run: the party begins with that many extra hit points, written into memory once, and the result says so.
 *
 * `--warp LEVEL[,X,Y]` is another kind of run ({@link WarpPlayer}), off by default and named in its output: the party is put on a level with the engine's debug warp and
 * plays from there with a player's inputs only; every further warp, and an item given with `--give` or `--fill`, is counted and printed.
 *
 *   npx tsx tools/wizardry6/remake/longplay.ts --party SAVE --warp 7 --seed 1 --steps 5000000 --seconds 300 [--strong 500] [--xp N] [--give ID] [--fill ID] [--brawl] [--log] [--out DIR]
 *
 * It never answers a question: a typed line gets Esc or an empty line, a puzzle's list its last entry, and the place is noted (`answers`). It does not read what is right.
 */
import { makeEngine, campRun, chestRun, itemRecord, level as levelOf, levelRun, menuRun, npcRun, optRun, partyRun, puzzleRun, runFountainPick, type W6Cmd, type W6Event, type W6State, type W6World } from './engine';
import { A4, L2_BASE, L2_STRIDE, L3_BASE, L3_STRIDE } from './image';
import { livePlanes } from '../live-planes';
import { tryMove } from '../movement';
import { giveItem } from '../npc-script';
import { ORDER } from '../combat-menu';
import { OPT } from '../options-menu';
import { SHEET } from '../sheet';
import { NPC_OPT } from '../npc';
import { LAYOUT } from '../combat-sim';
import type { CellPlanes } from '../evaluate-cell';

type Engine = ReturnType<typeof makeEngine>;
type Region = readonly [number, number, number, number];
interface Wait { kind: string; prompt?: string; member?: number; regions: readonly Region[] }
interface Bytes { u8(a: number): number; u16(a: number): number }

/** the commands a player's keys and clicks become (keys.ts, view-factory.ts) */
export const PLAYER_CMDS = new Set(['move', 'turn', 'options', 'menuKey', 'menuClick', 'restEnd', 'fountainLeave', 'npcLeave', 'cast', 'use']);

export interface LongOptions {
  seed: number; steps: number;
  /** stop after this many seconds of real time */
  seconds?: number;
  /** begin from a save of an earlier run instead of an empty roster */
  from?: Uint8Array;
  /** what the player of that run had seen (`LongPlayer.memory()`) */
  memory?: ReturnType<LongPlayer['memory']>;
  /** the labelled fallback: extra hit points for every member at the start */
  strong?: number;
  /** the other labelled fallback: this much experience for every member of the save it begins from (the levels come through the game's own level-up screens) */
  xp?: number;
  /** the other style of play: a member who can hide in the third place, and nothing thrown away until a find has to be left for full packs */
  rogue?: boolean;
  /** compare a restored save with the running game at the first `twin` inputs of every kind of screen */
  twin?: number;
  log?: (line: string) => void;
  /** a warp run ({@link WarpPlayer}): the level to look at and, if wanted, where to begin on it; `give` = items put in a pack by a debug step */
  warp?: { level: number; x?: number; y?: number; give?: number[]; /** fill every pack and bag with this item (a debug step, to come to the hand-out with no room left) */ fill?: number; /** pick FIGHT once with everybody met (a player's choice, but not this player's usual one) */ brawl?: boolean };
  /** called with a save at each new screen of interest and each new level */
  keep?: (name: string, save: Uint8Array) => void;
}
/** what a warp run did on its level */
export interface WarpResult {
  level: number;
  /** squares with floor in every part of the level, and those stood on or stepped onto (a teleport's square counts) */
  squares: number; entered: number;
  /** the debug warps, and how many new squares each one led to */
  landings: { x: number; y: number; why: 'asked for' | 'arrival' | 'part'; entered: number }[];
  /** debug items given */
  gifts: number[];
  /** ways to another level that were taken */
  crossings: string[];
  /** entity kinds that acted on the squares stepped onto */
  kinds: Record<number, number>;
  /** squares left out: a deadly fall, and fights lost there twice */
  deadly: number; tooHard: number;
  /** squares never stood on, by what the level's data has on or before them */
  left: number;
  /** why the run ended */
  end: string;
}
export interface LongResult {
  seed: number; strong: number; /** experience given (the labelled fallback) */ xp?: number; steps: number;
  findings: string[];
  /** commands given per level, and the squares walked on */
  levels: Record<number, { first: number; steps: number; cells: number }>;
  fights: { met: number; won: number; fled: number; lost: number; rounds: number };
  wipes: number; reloads: number; saves: number; rests: number;
  /** party levels at the end and the best they were */
  party: number[]; best: number;
  /** a warp run: what the debug commands did and what was seen from there; absent in a normal run */
  warp?: WarpResult;
  /** what was done to its end, by name */
  done: Record<string, number>;
  /** places that want an answer: level and kind only */
  answers: Record<string, number>;
  events: Record<string, number>;
}

const prng = (seed: number) => { let a = (seed * 0x9e3779b9) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const G = (d: number) => A4 + d;
const P = (i: number) => A4 - 17922 + i * 0x1b0;
const field = (v: number, pos: number, width: number) => (v >> pos) & ((1 << width) - 1);

/** who the bot makes: race and class as the creation menus list them, and what the class is for */
const PARTY = [
  { name: 'ARN', race: 6, gender: 0, want: [0] }, { name: 'BEO', race: 2, gender: 0, want: [0] }, { name: 'CYR', race: 7, gender: 0, want: [0] },
  { name: 'DOV', race: 3, gender: 0, want: [2] }, { name: 'EDA', race: 1, gender: 0, want: [5, 1] }, { name: 'FYN', race: 1, gender: 0, want: [1] },
] as const;
/** the attributes a class wants, best first */
const ATTRS: Record<number, number[]> = { 0: [0, 3, 4, 5], 1: [1, 4, 5, 3], 2: [2, 3, 5, 1], 5: [1, 4, 3, 5] };
/** the skills a class wants, best first (record +308 + k) */
const SKILLS: Record<number, number[]> = { 3: [16, 1, 15], 0: [1, 2, 3, 4, 8], 1: [28, 15, 4], 2: [26, 3, 8], 5: [25, 6, 5] };
/** the spells picked first (ids of the game's spell table) */
const LEARN = [64, 48, 0, 10, 39, 2, 22, 51, 66, 49, 13, 53, 55, 17, 38, 25, 43, 27, 58, 5, 7, 19, 61];
/** what may be cast at monsters: id, whether it takes the whole group, whether it only disables */
const ATTACK_SPELLS: readonly (readonly [number, boolean, boolean])[] = [
  [48, true, true], [55, true, true], [22, true, false], [2, true, false], [17, true, false], [43, true, false], [25, true, false], [27, true, false], [5, true, false], [7, true, false], [19, true, false], [40, true, false],
  [66, false, false], [58, false, false], [0, false, false], [9, false, false], [65, false, false], [47, false, false], [35, false, false], [20, false, false]];
/** the party level each dungeon level is entered at (the bot's own caution, not a rule of the game) */
const READY: Record<number, number> = { 0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 7, 6: 8, 7: 9, 8: 10, 9: 11, 10: 11, 11: 12, 12: 12, 13: 13 };

class GiveUp extends Error {}
/** a warp run has seen what it can */
class Finished extends Error {}

export class LongPlayer {
  E: Engine; world: W6World; st: W6State; o: LongOptions; r: () => number;
  n = 0; res: LongResult; private t0 = Date.now();
  visited: Set<number>[] = Array.from({ length: 14 }, () => new Set<number>());
  /** visited cells and tries as they were at the last save */
  protected savedVisited: number[][] | null = null; protected savedTried: [Map<string, number>, Set<string>] | null = null; protected lostAt = ''; protected trying = '';
  /** things tried at a cell with the level's flags as they stood */
  protected tried = new Map<string, number>();
  private twins = new Map<string, number>();
  protected lastSave = 0; protected dirty = new Set<number>(); protected danger = new Map<string, number>();
  protected fightAt = ''; protected planned = -1; private junkAt = 0; private won = false;

  constructor(E: Engine, world: W6World, o: LongOptions) {
    this.E = E; this.world = world; this.o = o; this.r = prng(o.seed);
    this.st = o.from ? E.restore(world, o.from) as W6State : E.newGame(world, o.seed) as W6State;
    this.res = { seed: o.seed, strong: o.strong ?? 0, steps: 0, findings: [], levels: {}, fights: { met: 0, won: 0, fled: 0, lost: 0, rounds: 0 }, wipes: 0, reloads: 0, saves: 0, rests: 0, party: [], best: 0, done: {}, answers: {}, events: {} };
    for (let i = 0; i < 6; i++) this.dirty.add(i);
    if (o.from && (o.strong || o.xp)) this.strengthen(o.strong ?? 0);
    if (o.memory) {
      this.visited = o.memory.visited.map(v => new Set(v)); this.savedVisited = o.memory.visited; this.tried = new Map(o.memory.tried); this.danger = new Map(o.memory.danger);
      this.npcDone = new Set(o.memory.npc); this.res = structuredClone(o.memory.res); this.res.findings = []; this.res.seed = o.seed; this.n0 = this.res.steps;
    }
  }
  protected n0 = 0;
  /** what the player remembers, for a later run that goes on from this one's save */
  memory(): { visited: number[][]; tried: [string, number][]; danger: [string, number][]; npc: string[]; res: LongResult } {
    return { visited: this.visited.map(v => [...v]), tried: [...this.tried], danger: [...this.danger], npc: [...this.npcDone], res: this.res };
  }

  /** the engine's mode, read afresh (a step changes it behind the compiler's back) */
  get mode(): W6State['mode'] { return this.st.mode; }

  // ---- input ---------------------------------------------------------------------------------------------------------------------------------------------------
  log(t: string): void { this.o.log?.(`${this.n} L${this.st.pose.level} (${this.st.pose.x},${this.st.pose.y}) ${t}`); }
  did(what: string): void { this.res.done[what] = (this.res.done[what] ?? 0) + 1; if (this.res.done[what] === 1) this.log(`first: ${what}`); }
  found(t: string): void { if (this.res.findings.length < 60) { this.res.findings.push(`#${this.n} L${this.st.pose.level} ${this.st.mode}: ${t}`); this.log(`FINDING ${t}`); } }

  send(c: W6Cmd): W6Event[] {
    if (!PLAYER_CMDS.has(c.kind)) throw new Error(`not a player's command: ${c.kind}`);
    if (++this.n > this.o.steps || (this.o.seconds && this.n % 64 === 0 && Date.now() - this.t0 > this.o.seconds * 1000)) throw new GiveUp('steps');
    const st = this.st;
    let twin: W6State | null = null;
    if (this.o.twin) {
      const w = st.mode === 'explore' ? null : this.wait(), key = `${st.mode}:${w?.kind}:${w?.prompt ?? ''}:${st.opts ? 'o' : ''}`, k = this.twins.get(key) ?? 0;
      if (k < this.o.twin || (st.mode === 'explore' && this.n % 97 === 0)) {
        this.twins.set(key, k + 1);
        const bytes = this.E.save(st);
        if (k === 0) this.o.keep?.(`at-${key.replace(/\W+/g, '-')}`, bytes);
        twin = this.E.restore(this.world, bytes) as W6State;
      }
    }
    this.seen = null;
    const mode = st.mode, ev = this.E.step(st, [c]) as W6Event[];
    for (const e of ev) this.see(e, c);
    if (twin) {
      this.E.step(twin, [c]);
      const a = new TextDecoder().decode(this.E.save(st)), b = new TextDecoder().decode(this.E.save(twin));
      if (a !== b) { let k = 0; while (a[k] === b[k]) k++; this.found(`a restored save (${mode}) plays on differently after ${c.kind}: ...${a.slice(Math.max(0, k - 60), k + 30)}... / ...${b.slice(Math.max(0, k - 60), k + 30)}...`); }
    }
    return ev;
  }
  protected see(e: W6Event, c: W6Cmd): void {
    const R = this.res;
    R.events[e.what] = (R.events[e.what] ?? 0) + 1;
    switch (e.what) {
      case 'encounter': R.fights.met++; this.planned = -1; this.fightAt = `${this.st.pose.level},${this.st.pose.x},${this.st.pose.y}`; this.log(`fight ${e.scripted ? '(scripted) ' : ''}${(e.groups as { count: number }[]).map(g => g.count).join('+')} hp ${this.hps().join(' ')}`); break;
      case 'victory': R.fights.won++; this.won = true; this.log(`won, hp ${this.hps().join(' ')}`); break;
      case 'fled': R.fights.fled++; this.did('run from a fight'); this.log('fled'); break;
      case 'orders': R.fights.rounds++; break;
      case 'party-wiped': case 'death': R.wipes++; if (this.st.fight || this.fightAt) R.fights.lost++; this.log(`${e.what}`); break;
      case 'member-died': this.log(`member ${e.member} dies`); break;
      case 'level-up': R.best = Math.max(R.best, e.level as number); this.dirty.add(e.member as number); this.log(`member ${e.member} level ${e.level}`); break;
      case 'taken': this.dirty.add(e.who as number); break;
      case 'teleport': if (e.to !== null && e.to !== undefined) { this.did('level change'); this.log(`to level ${e.to}`); } break;
      case 'spun': this.did('spinner'); break;
      case 'pushed': this.did('pusher'); break;
      case 'map-changed': case 'lock-opened': this.log(e.what); break;
      case 'refused': if (/: .|does not take|not at|not while/.test(String(e.why))) this.found(`refused ${JSON.stringify(c)}: ${e.why}`); break;
      case 'entity-unmodelled': case 'npc-unported': case 'not-ported': this.found(`${e.what} ${JSON.stringify({ ...e, tick: undefined })}`); break;
      default: break;
    }
  }
  /** what the player is asked now, and the memory as the open screen has it */
  open(): { wait: Wait | null; mem: Bytes } {
    if (this.seen?.n !== this.n || this.seen.st !== this.st) this.seen = { n: this.n, st: this.st, r: this.openNow() };
    return this.seen.r;
  }
  /** forget what the open screen held (the state was changed outside `send`) */
  protected fresh(): void { this.seen = null; }
  private seen: { n: number; st: W6State; r: { wait: Wait | null; mem: Bytes } } | null = null;
  private openNow(): { wait: Wait | null; mem: Bytes } {
    const st = this.st;
    const as = (r: { wait: unknown; mem: Bytes }) => ({ wait: r.wait as Wait | null, mem: r.mem });
    switch (st.mode) {
      case 'create': return as(partyRun(st));
      case 'combat': return as(menuRun(st));
      case 'options': return as(optRun(st));
      case 'camp': return as(campRun(st));
      case 'chest': return as(chestRun(st));
      case 'npc': return as(npcRun(st));
      case 'levelup': return as(levelRun(st));
      case 'puzzle': return as(puzzleRun(st));
      case 'fountain': return { wait: runFountainPick(st, st.fountain!.pick ?? { inputs: [], mouse: st.mouse ?? 1 }).wait as Wait, mem: st.m };
      default: return { wait: null, mem: st.m };
    }
  }
  wait(): Wait | null { return this.open().wait; }
  /** a click on region k (negative: from the end) of what is on screen */
  click(k: number): W6Event[] {
    const w = this.wait(), q = w?.regions.at(k);
    if (!q) { this.found(`no region ${k} at ${this.st.mode} ${w?.kind} ${w?.prompt} (${w?.regions.length})`); return this.key(13); }
    return this.send({ kind: 'menuClick', x: q[0] * 8 + 4, y: q[1] * 8 + 4 });
  }
  key(k: number): W6Event[] { return this.send({ kind: 'menuKey', key: k }); }
  type(t: string): void { for (const ch of t) this.key(ch.charCodeAt(0)); this.key(13); }
  at(mode: string, prompt?: string, kind?: string): boolean {
    if (this.st.mode !== mode) return false;
    const w = this.wait();
    return (prompt === undefined || w?.prompt === prompt) && (kind === undefined || w?.kind === kind);
  }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.r() * a.length)]!; }

  // ---- the party ------------------------------------------------------------------------------------------------------------------------------------------------
  get size(): number { return s16(this.st.m.u16(G(-15306))); }
  rec(i: number, o: number, m: Bytes = this.st.m): number { return m.u8(P(i) + o); }
  word(i: number, o: number, m: Bytes = this.st.m): number { return s16(m.u16(P(i) + o)); }
  members(): number[] { return Array.from({ length: this.size }, (_, i) => i); }
  hp(i: number): number { return this.st.mode === 'combat' ? s16(this.st.m.u16(LAYOUT.memBase + i * 44 + 2)) : this.word(i, 24); }
  hps(): number[] { return this.members().map(i => this.hp(i)); }
  cond(i: number): number { return this.st.mode === 'combat' ? this.st.m.u8(LAYOUT.memBase + i * 44 + 0x22) : this.rec(i, 417); }
  able(i: number): boolean { return this.cond(i) === 0 && !this.rec(i, 292) && !this.rec(i, 293) && this.hp(i) > 0; }
  level(): number { const l = this.members().map(i => this.word(i, 36)); return l.reduce((a, b) => a + b, 0) / (l.length || 1); }
  health(): number { let a = 0, b = 0; for (const i of this.members()) { a += Math.max(0, this.hp(i)); b += this.word(i, 26); } return b ? a / b : 0; }
  spell(id: number, o: number): number { return this.st.m.u8(G(-31698) + 6 * id + o); }
  knows(i: number, id: number, m: Bytes = this.st.m): boolean { return ((m.u8(P(i) + 392 + (id >> 3)) >> (id & 7)) & 1) === 1; }
  /** the highest power member i can and dares to cast `id` at, 0 = not at all */
  power(i: number, id: number): number {
    if (!this.knows(i, id)) return 0;
    const lvl = this.spell(id, 1), cost = this.spell(id, 2), pts = this.word(i, 40 + 4 * this.spell(id, 0));
    if (!cost) return 0;
    return Math.max(0, Math.min(6, this.word(i, 36) - lvl + 1 < 1 ? 1 : this.word(i, 36) - lvl + 1, Math.floor(pts / cost)));
  }
  item(id: number): Uint8Array { return itemRecord(this.world, id); }
  /** an item of the story: one the game will not let go of, or a key */
  plot(id: number): boolean { const it = this.item(id); return !!(it[59]! & 2) || it[60] === 15; }
  carried(i: number, m: Bytes = this.st.m): number[] { return Array.from({ length: m.u8(P(i) + 428) }, (_, r) => m.u16(P(i) + 64 + 8 * r)); }

  // ---- a new party ------------------------------------------------------------------------------------------------------------------------------------------------
  /** the shown position of menu item `item` among `flags` */
  shown(flags: readonly number[], item: number): number { let n = 0; for (let i = 0; i < item; i++) if (flags[i]) n++; return n; }
  menuFlags(): number[] {
    const n = this.size, free = Array.from({ length: 16 }, (_, k) => this.st.m.u8(G(-29122) + k)).some(x => x === 1);
    return [free && n < 6 ? 1 : 0, n ? 1 : 0, n ? 1 : 0, n > 1 ? 1 : 0, n ? 0 : 1, 1, 1, 1];
  }
  partyMenu(item: number): void { this.click(this.shown(this.menuFlags(), item)); }
  makeParty(): void {
    this.partyMenu(5);
    for (const [k, c] of PARTY.entries()) {
      this.click(0);
      this.type(c.name);
      let spent = 0, row = 0, turn = 0;
      for (let guard = 0; guard < 4000 && this.wait()?.prompt !== 'menu'; guard++) {
        const { wait, mem } = this.open(), rec = A4 - 10452;
        switch (wait!.prompt) {
          case 'race': this.click(c.race); break;
          case 'gender': this.click(c.gender); break;
          case 'class': {
            // the classes offered keep the class table's order; their names are the regions' lengths, so the choice goes by the text at each row
            const names = Array.from({ length: 14 }, (_, q) => this.world.msg?.(0x78 + q) ?? '');
            const rows = wait!.regions.map(q => q[2] - q[0] + 1), sets = offeredClasses(names.map(t => t.length), rows);
            const at = (this.o.rogue && k === 2 ? [3, 4, 6] : [...c.want]).map(q => sets.indexOf(q)).find(x => x >= 0) ?? 0;
            this.click(at); row = 0; turn = 0;
            break;
          }
          case 'attr': {
            if (wait!.regions.length >= 5) { this.click(4); break; }
            const cls = mem.u8(rec + 415), wantRow = (ATTRS[cls] ?? [0, 3])[Math.floor(turn / 3) % (ATTRS[cls]?.length ?? 2)]!;
            if (row === wantRow) { this.key(0x0a); turn++; if (++spent > 200) { this.key(0x0b); row = (row + 1) % 7; spent = 0; } } else { this.key(0x0b); row = (row + 1) % 7; }
            break;
          }
          case 'karma': case 'portrait': case 'confirm': this.key(13); break;
          case 'skill': this.spend('skill', rec); break;
          case 'realm': case 'list': this.learn(mem, rec, wait!); break;
          default: this.key(13);
        }
      }
      this.log(`made member ${k}`);
    }
    this.click(-1);
    for (let k = 0; k < 6; k++) { this.partyMenu(0); this.click(0); }
    if (this.size !== 6) this.found(`a party of ${this.size}`);
    this.did('party of six made');
    this.partyMenu(3);
    if (this.o.strong) this.strengthen(this.o.strong);
  }
  /** the labelled fallback: `n` extra hit points each (and as much stamina, in a run that begins from a save) */
  protected strengthen(n: number): void {
    if (this.o.xp) { this.res.xp = this.o.xp; for (const i of this.members()) { const v = this.word(i, 12) * 65536 + (this.word(i, 14) & 0xffff) + this.o.xp; this.st.m.w16(P(i) + 12, v >>> 16); this.st.m.w16(P(i) + 14, v & 0xffff); } this.log(`FALLBACK RUN: ${this.o.xp} experience each`); }
    if (n) for (const i of this.members()) for (const o of this.o.from ? [24, 26, 28, 30] : [24, 26]) this.st.m.w16(P(i) + o, this.word(i, o) + n);
    this.st.m.wrote.clear(); if (n) this.log(`FALLBACK RUN: ${n} extra hit points each`);
  }
  /**
   * The skill pages of the creation and of a level-up, to their end: the points go to the first skill of SKILLS below its cap. Which skill the cursor is on is seen
   * by what an added point changes; an added point that changes nothing means the points are gone.
   */
  private spend(prompt: 'skill' | 'spend', rec: number): void {
    const firsts = [0, 10, 17, 22, 30], skills = (): number[] => { const { mem } = this.open(); return Array.from({ length: 30 }, (_, k) => mem.u8(rec + 308 + k)); };
    const on = () => this.wait()?.prompt === prompt, cls = this.open().mem.u8(rec + 415), want = SKILLS[cls] ?? [1, 15, 26];
    const special = skills().slice(17, 22).some(x => x > 0);
    let page = 0, dry = 0;
    for (let g = 0; g < 40 && on(); g++) {
      const goal = dry > 4 ? undefined : want.find(k => skills()[k]! < (k >= 22 ? 95 : 70));
      if (goal === undefined || (goal >= firsts[page]! && goal < firsts[page + 1]!)) {
        for (let row = 0; row < 10 && on(); row++) {
          let old = skills(); this.click(1);
          let k = skills().findIndex((x, q) => x !== old[q]);
          if (k < 0) break;
          if (goal === undefined || k === goal) { for (let n = 0; n < 60 && k >= 0; n++) { old = skills(); if (old[k]! >= (k >= 22 ? 95 : 70) && goal !== undefined) break; this.click(1); k = skills().findIndex((x, q) => x !== old[q]); } dry = 0; break; }
          this.click(0); this.click(3);
        }
      }
      dry++;
      if (on()) this.click(4);
      page = (page + 1) % 4; if (page === 2 && !special) page = 3;
    }
  }
  /** a spell to learn: the first of LEARN on offer, else any (the pick's list is the record's known bits while it is open) */
  private learnRealm = 0; private learnPos = 0;
  private learn(m: Bytes, rec: number, w: Wait): void {
    const offered = Array.from({ length: 82 }, (_, k) => k).filter(k => (m.u8(rec + 392 + (k >> 3)) >> (k & 7)) & 1);
    const goal = LEARN.find(k => offered.includes(k)) ?? offered[0];
    if (goal === undefined) { this.key(13); return; }
    const realm = this.spell(goal, 0);
    if (w.prompt === 'realm') { this.learnRealm = realm; this.learnPos = 0; this.click(realm); if (this.wait()?.prompt === 'realm') this.click(realm); return; }
    const at = offered.filter(k => this.spell(k, 0) === this.learnRealm).indexOf(goal);
    if (at < 0) { this.click(realm); return; }
    if (this.learnPos < at) { this.key(0x0b); this.learnPos++; } else this.key(13);
  }

  // ---- the options menu -----------------------------------------------------------------------------------------------------------------------------------------
  options(item: number): W6Event[] {
    if (this.st.mode !== 'explore') return [];
    this.send({ kind: 'options' });
    return this.click(this.size < 2 && item > OPT.order ? item - 1 : item);
  }
  save(why: string): void {
    this.options(OPT.disk);
    if (!this.at('options', 'disk')) return;
    this.click(0);
    this.lastSave = this.n; this.res.saves++; this.savedVisited = this.visited.map(v => [...v]); this.savedTried = [new Map(this.tried), new Set(this.npcDone)];
    this.log(`saved (${why}) level ${this.level().toFixed(1)} hp ${this.hps().join(' ')}`);
  }
  /** back to the last save: out through the disk menu, or from the graveyard */
  reload(): void {
    if (this.st.mode === 'explore') { this.options(OPT.disk); if (this.at('options', 'disk')) this.click(2); }
    for (let k = 0; k < 5 && this.st.mode === 'over'; k++) this.key(13);
    if (this.st.mode !== 'create') return;
    this.res.reloads++;
    this.partyMenu(4);
    if (this.st.mode === 'create') { this.found('the saved game did not come back'); throw new GiveUp('no save'); }
    if (this.savedVisited) this.visited = this.savedVisited.map(v => new Set(v));
    if (this.savedTried) { this.tried = new Map(this.savedTried[0]); this.npcDone = new Set(this.savedTried[1]); }
    if (this.lostAt) { this.tried.set(this.lostAt, (this.tried.get(this.lostAt) ?? 0) + 1); this.lostAt = ''; }   // what killed the party is remembered
    this.lastSave = this.n;
    for (let i = 0; i < 6; i++) this.dirty.add(i);
    this.log(`resumed, hp ${this.hps().join(' ')}`);
  }
  rest(): void { this.res.rests++; this.options(OPT.rest); }

  /** the sheet of member i, a command of it done by `fn`, and out again */
  sheet(i: number, item: number, fn: () => void): boolean {
    this.options(OPT.review);
    if (this.at('options', 'pick')) this.click(i);
    if (!this.at('options', 'menu')) return false;
    if (!this.sheetItem(i, item)) { this.leaveSheet(); return false; }
    fn();
    this.leaveSheet();
    return true;
  }
  sheetFlags(i: number): number[] {
    const { mem } = this.open(), f = new Array<number>(12).fill(1), n = mem.u8(P(i) + 428);
    if (this.st.opts?.sheet !== undefined) { f.fill(0); for (const k of [0, 7, 3, 8, 1, 4, 11]) f[k] = 1; }
    if (this.size < 2) { f[10] = 0; f[2] = 0; }
    if (!n) { f[3] = 0; f[7] = 0; f[6] = 0; }
    if (n < 2) f[5] = 0;
    if (!n && !mem.u16(P(i) + 20) && !mem.u16(P(i) + 22)) f[2] = 0;
    if (mem.u8(P(i) + 417) || mem.u8(P(i) + 292) || mem.u8(P(i) + 293)) { f[1] = 0; f[6] = 0; }
    return f;
  }
  sheetItem(i: number, item: number): boolean {
    const f = this.sheetFlags(i), w = this.wait();
    if (w && w.regions.length !== f.reduce((a, b) => a + b, 0)) this.found(`the sheet offers ${w.regions.length} commands, ${f.join('')} expected`);
    if (!f[item]) return false;
    this.click(this.shown(f, item));
    return true;
  }
  leaveSheet(): void {
    for (let g = 0; g < 60 && this.st.mode === 'options'; g++) {
      const w = this.wait();
      if (!w) return;
      if (w.kind === 'line' || w.kind === 'press') this.key(13);
      else if (w.prompt === 'power') this.click(-1);
      else this.click(-1);
    }
  }
  /**
   * The sheet's other commands, each to its end, from a fresh save that is loaded again afterwards (so a trade or a new profession does not change the game played):
   * trade (gold and an item), examine, review, merge, the skill pages, a new name, face and profession, a spell and an item used.
   */
  chores(): void {
    this.save('before trying the sheet');
    const mem = () => this.open().mem, on = (p: string, k?: string) => this.at('options', p, k), rows = (i: number, ok: (id: number, fl: number, kind: number) => boolean) => this.carried(i, mem()).findIndex((id, r) => ok(id, mem().u8(P(i) + 71 + 8 * r), mem().u8(P(i) + 68 + 8 * r)));
    const need = (c: boolean, t: string) => { if (c) this.did(t); else this.found(`sheet: ${t} failed (${this.wait()?.kind} ${this.wait()?.prompt})`); };
    const long = (i: number, o: number) => mem().u16(P(i) + o) * 65536 + mem().u16(P(i) + o + 2);
    const giver = this.members().find(i => long(i, 20) > 1 && rows(i, (_, f) => !(f & 3)) >= 0), taker = this.members().find(i => i !== giver && this.rec(i, 428) < 10);
    if (giver !== undefined && taker !== undefined) this.sheet(giver, SHEET.trade, () => {
      const g = long(giver, 20), t = long(taker, 20), n = mem().u8(P(taker) + 428) + mem().u8(P(taker) + 429), r = rows(giver, (_, f) => !(f & 3));
      this.click(taker);
      if (on('number')) { this.type(String(g + 1)); need(on('number'), 'an amount over the purse is asked again'); this.type('1'); }
      need(long(giver, 20) === g - 1 && long(taker, 20) === t + 1, 'gold traded');
      this.click(r);
      if (on('number')) this.key(13);
      if (on('number')) this.type('1');
      need(mem().u8(P(taker) + 428) + mem().u8(P(taker) + 429) >= n, 'item traded');
      this.did('sheet trade done');
    });
    const has = this.members().find(i => this.rec(i, 428) > 0);
    if (has !== undefined) this.sheet(has, SHEET.examine, () => { this.click(0); for (let g = 0; g < 9 && !on('menu'); g++) { if (on('item')) this.click(-1); else this.key(13); } need(on('menu'), 'item examined'); });
    this.sheet(0, SHEET.review, () => { if (on('who')) this.click(1); need(this.st.mode === 'options', 'another member viewed'); });
    this.sheet(0, SHEET.skill, () => { for (let g = 0; g < 9 && !on('menu'); g++) this.key(13); need(on('menu'), 'skill pages read'); });
    this.sheet(5, SHEET.edit, () => {
      this.click(0); this.type('ZEB');
      need(mem().u8(P(5)) === 90 && mem().u8(P(5) + 3) === 0, 'renamed');
      const face = mem().u8(P(5) + 412);
      this.click(1); this.click(1); need(on('portrait') && mem().u8(P(5) + 412) === (face + 1) % 42, 'another face'); this.click(2);
      const cls = mem().u8(P(5) + 415);
      this.click(2);
      if (this.wait()!.regions.length > 1) { this.click(1); need(mem().u8(P(5) + 415) !== cls && mem().u16(P(5) + 36) === 1, 'profession changed'); this.equipWaits(5); }
    });
    const medic = this.members().find(i => this.power(i, 64) > 0 && this.able(i));
    if (medic !== undefined) this.sheet(medic, SHEET.spell, () => {
      const before = this.word(medic, 40 + 4 * this.spell(64, 0), mem());
      this.pickSpell(medic, 64, 1, 0);
      for (let g = 0; g < 9 && !on('menu'); g++) this.key(13);
      need(this.word(medic, 40 + 4 * this.spell(64, 0), mem()) < before, 'spell cast on the sheet');
    });
    const user = this.members().find(i => this.able(i) && rows(i, id => this.item(id)[60] === 12) >= 0);
    if (user !== undefined) { const r = rows(user, id => this.item(id)[60] === 12); this.sheet(user, SHEET.use, () => { this.click(r); for (let g = 0; g < 12 && !on('menu'); g++) { if (on('who') || on('item')) this.click(0); else this.key(13); } need(on('menu'), 'item used on the sheet'); }); }
    this.reload();
  }
  protected choresAt = [2, 5, 9];
  /** how good an item is in category k for member i */
  worth(i: number, id: number, k: number): number {
    const it = this.item(id);
    if (it[63] === 1) return -1;                                   // a person would find out the hard way; the bot knows a cursed one
    if (k >= 2 || it[60] === 11) return 1 + s8(it[70]!);
    const dmg = s16((it[24]! << 8) | it[25]!) + it[26]! * (it[27]! + 1) / 2;
    if (i >= 3) return it[65]! === 3 ? 12 + dmg : it[65]! >= 1 ? 6 + dmg : 1;     // the back row needs reach
    return it[65]! >= 2 ? 0.5 : dmg + s8(it[71]!) + (it[59]! & 4 ? -1 : 0);
  }
  /** EQUIP: the best row of every category; needs `equip` waits to be answered from the rows' own lines */
  equipWaits(i: number): void {
    let k = -1, lastRows = '';
    for (let g = 0; g < 24; g++) {
      const { wait, mem } = this.open();
      if (wait?.prompt === 'power') { this.click(0); continue; }
      if (wait?.prompt !== 'equip') return;
      const rows = wait.regions.slice(0, -1).map(q => q[1] - 9), ids = rows.map(r => mem.u16(P(i) + 64 + 8 * r));
      const kinds = ids.map(id => this.item(id)[60]!);
      k = kinds.every(x => x >= 5 && x <= 10) ? 2 : 0;
      const sig = JSON.stringify([rows, ids]);
      const val = ids.map(id => this.worth(i, id, k));
      const best = val.indexOf(Math.max(...val));
      if (sig === lastRows && g > 16) { this.click(-1); continue; }
      lastRows = sig;
      this.click(val[best]! > 0 ? best : wait.regions.length - 1);
    }
  }
  equip(i: number): void {
    this.dirty.delete(i);
    if (this.cond(i) >= 3 || !this.rec(i, 428)) return;
    if (this.sheet(i, SHEET.equip, () => this.equipWaits(i))) this.did('equip on the sheet');
  }
  /** throw away what nobody will use when a pack is full */
  makeRoom(): void {
    for (const i of this.members()) {
      if (this.rec(i, 428) < 9) continue;
      const rows = this.carried(i).map((id, r) => ({ id, r, it: this.item(id), fl: this.rec(i, 71 + 8 * r) }));
      const cheap = rows.filter(x => !(x.fl & 0x43) && !this.plot(x.id) && x.it[60]! !== 12).sort((a, b) => this.price(a.id) - this.price(b.id))[0];
      if (!cheap) continue;
      if (this.rec(i, 429) < 11 && this.r() < 0.5) {
        this.sheet(i, SHEET.bag, () => { if (this.at('options', 'bag')) { this.click(0); if (this.at('options', 'item')) { this.click(cheap.r); this.did('item put in the bag'); } } });
      } else this.sheet(i, SHEET.drop, () => { this.click(cheap.r); this.did('item dropped'); });
    }
  }
  price(id: number): number { const r = this.item(id); return ((r[16]! << 24) | (r[17]! << 16) | (r[18]! << 8) | r[19]!) >>> 0; }

  // ---- spells and items out of fights --------------------------------------------------------------------------------------------------------------------------
  /** the pick's three stages for spell `id` at power `p`, then a member or group target */
  pickSpell(i: number, id: number, p: number, target: number): boolean {
    const mode = this.st.mode, realm = this.spell(id, 0);
    if (this.wait()?.prompt !== 'realm') { this.found(`no realm pick for a spell (${this.wait()?.prompt})`); return false; }
    if (realm !== 0) this.click(realm);
    if (this.at(mode, 'realm')) this.click(realm);
    if (!this.at(mode, 'list')) { this.found(`the spell list did not open (${this.wait()?.prompt})`); return false; }
    const list = Array.from({ length: 82 }, (_, k) => k).filter(k => this.spell(k, 0) === realm && this.knows(i, k));
    for (let k = 0; k < list.indexOf(id); k++) this.click(8);
    this.click(9);
    if (!this.at(mode, 'power')) { this.found('the power pick did not open'); return false; }
    if (p > 1) this.click(p - 1);
    if (this.at(mode, 'power')) this.click(p - 1);
    if (this.at(mode, 'power')) { this.found(`power ${p} of spell ${id} is not taken`); this.click(-1); return false; }
    if (this.st.mode !== mode) return true;
    const w = this.wait();
    if (w?.prompt === 'pick' || w?.prompt === 'move' || w?.prompt === 'who' || w?.kind === 'pick') this.click(target); else if (w?.prompt === 'target') this.click(target);
    return true;
  }
  cast(i: number, id: number, p: number, target = 0): boolean {
    if (this.st.mode !== 'explore' || p < 1 || !this.able(i)) return false;
    this.send({ kind: 'cast', who: i });
    if (this.mode !== 'camp') return false;
    this.pickSpell(i, id, p, target);
    for (let g = 0; g < 20 && this.mode === 'camp'; g++) this.key(13);
    this.did('spell cast in camp');
    return true;
  }
  /** use the item in row r of member i on the map */
  useItem(i: number, r: number): void {
    if (this.st.mode !== 'explore' || !this.able(i) || !this.rec(i, 428)) return;
    this.send({ kind: 'use', who: i });
    if (!this.at('camp', 'item')) return;
    for (let k = 0; k < r; k++) this.click(2);
    this.click(0);
    for (let g = 0; g < 20 && this.mode === 'camp'; g++) { if (this.wait()?.prompt === 'pick') this.click(i); else this.key(13); }
    this.did('item used in camp');
  }

  // ---- fights ----------------------------------------------------------------------------------------------------------------------------------------------------
  private lastMember = -2; private tries = 0;
  private groups(): { living: number; id: number; hp: number }[] {
    const m = this.st.m, n = s16(m.u16(G(-15140))), out = [];
    for (let g = 1; g <= n; g++) {
      const b = LAYOUT.memBase + g * LAYOUT.memStride, c = m.u8(b + 413);
      let living = 0, hp = 0;
      for (let i = 0; i < c; i++) { const h = s16(m.u16(b + i * 44 + 2)); if (m.u8(b + i * 44 + 0x22) < 3 && h > 0) { living++; hp += h; } }
      out.push({ living, id: m.u8(b + 410), hp });
    }
    return out;
  }
  private runAway = false; private ran = 0;
  fight(): void {
    const { wait: w, mem } = this.open(), f = this.st.fight!;
    if (!w) { this.found('a fight without a wait'); throw new GiveUp('fight'); }
    if (this.planned !== f.round) {
      this.planned = f.round; this.lastMember = -2;
      const able = this.members().filter(i => this.able(i)).length;
      // running never works in a set-piece fight: after three rounds of it they stand and fight
      if (f.round === 0) this.ran = 0;
      this.runAway = (this.health() < 0.35 || able <= 2 || f.round > 80) && this.ran++ < 3;
    }
    if (w.prompt === 'menu') {
      if (w.member === -1) { this.click(0); this.lastMember = -2; return; }
      const i = w.member!, x0 = Math.min(...w.regions.map(q => q[0]));
      const order = x0 <= 1;   // the order menu begins one cell into its window, the attack modes and the parries three
      if (!order) { this.click(Math.floor(this.r() * w.regions.length)); return; }
      if (this.lastMember !== i) { this.lastMember = i; this.tries = 0; } else this.tries++;
      this.order(i, mem, w);
      return;
    }
    if (w.prompt === 'target') { this.click(Math.floor(this.r() * Math.min(2, w.regions.length - 1))); return; }
    if (w.prompt === 'move') { const low = this.members().filter(i => this.cond(i) < 3).sort((a, b) => this.hp(a) / this.word(a, 26) - this.hp(b) / this.word(b, 26))[0] ?? 0; this.click(low); return; }
    this.click(-1);   // a pick nobody asked for is left
  }
  orderFlags(i: number, m: Bytes, w: Wait): number[] {
    const u = (o: number) => m.u8(P(i) + o), A = LAYOUT.memBase + i * 44, cls = u(415), f = new Array<number>(11).fill(1);
    if (u(413) !== 7) f[8] = 0;
    if (m.u8(A + 43) || (![3, 13, 4, 6, 12].includes(cls) && !u(324))) f[6] = 0;
    if (!u(428)) f[4] = 0;
    // backup and cancel are there once an earlier member has orders
    if (!this.members().some(k => k < i && this.able(k))) { f[9] = 0; f[10] = 0; }
    const n = f.reduce((a, b) => a + b, 0);
    if (n === w.regions.length + 1) f[0] = 0;                       // no reach, or no ammunition: the first entry is missing
    else if (n !== w.regions.length) this.found(`the order menu of member ${i} offers ${w.regions.length} entries, ${f.join('')} expected`);
    return f;
  }
  private order(i: number, m: Bytes, w: Wait): void {
    const f = this.orderFlags(i, m, w), go = (o: number): boolean => { if (!f[o]) return false; this.click(this.shown(f, o)); return true; };
    const gs = this.groups(), living = gs.reduce((a, g) => a + g.living, 0), reachable = gs.filter(g => g.living).length;
    if (this.tries > 3) { if (go(ORDER.parry)) return; }
    if (this.runAway && go(ORDER.run)) return;
    // the wounded first
    const heal = this.power(i, 64);
    if (heal && f[ORDER.spell]) {
      const low = this.members().filter(k => this.cond(k) < 3 && this.hp(k) < this.word(k, 26) * 0.45).sort((a, b) => this.hp(a) - this.hp(b))[0];
      if (low !== undefined) { go(ORDER.spell); if (this.pickSpell(i, 64, Math.min(heal, 2), low)) this.did('healing spell in a fight'); return; }
    }
    if (f[ORDER.spell] && reachable) {
      const big = gs.map((g, k) => ({ ...g, k })).filter(g => g.living).sort((a, b) => b.hp - a.hp)[0]!;
      const tough = living >= 3 || gs.some(g => g.hp > 25) || this.health() < 0.6;
      const opts = ATTACK_SPELLS.map(([id, all, dis]) => ({ id, all, dis, p: this.power(i, id) })).filter(s => s.p > 0 && (!s.dis || (big.living >= 2 && this.st.fight!.round < 2)));
      if (tough && opts.length) {
        const score = (s: { id: number; all: boolean; dis: boolean; p: number }) => this.spell(s.id, 1) * Math.min(s.p, 3) * (s.all ? Math.min(big.living, 6) : 1) * (s.dis ? 2 : 1) + this.r();
        const s = opts.sort((a, b) => score(b) - score(a))[0]!;
        go(ORDER.spell);
        // the target list shows the groups in order, one group is taken without asking
        if (this.pickSpell(i, s.id, Math.max(1, Math.min(s.p, 3)), big.k)) this.did('attack spell in a fight');
        return;
      }
    }
    if (f[ORDER.use] && this.st.fight!.round === 0 && this.r() < 0.15 && this.useInFight(i, f)) return;
    if (f[ORDER.hide] && this.r() < 0.4 && go(ORDER.hide)) { this.did('hide in a fight'); return; }
    if (go(ORDER.fight)) return;
    go(ORDER.parry);
  }
  /** a carried one-shot attack item (a spell word with a target at monsters) */
  private useInFight(i: number, f: number[]): boolean {
    const r = this.carried(i).findIndex(id => { const it = this.item(id), w = (it[28]! << 8) | it[29]!; return w > 0 && [12, 13, 16].includes(it[60]!) && this.spell(w % 256, 4) === 2; });
    if (r < 0) return false;
    this.click(this.shown(f, ORDER.use));
    if (!this.at('combat', 'item')) return true;
    for (let k = 0; k < r; k++) this.click(2);
    this.click(0);
    if (this.at('combat', 'target')) this.click(0);
    this.did('item used in a fight');
    return true;
  }

  // ---- chests, found items, level-up, meetings, puzzles, the fountain --------------------------------------------------------------------------------------------
  private chestTries = 0; private handing = 0;
  chest(): void {
    const { wait: w, mem } = this.open();
    if (!w) { this.key(13); return; }
    if (w.prompt === 'page') { this.key(13); return; }
    if (w.prompt === 'loot') { this.loot(mem, w); return; }
    if (w.prompt === 'menu') {
      const who = this.members().filter(i => this.able(i));
      if (!who.length) { this.click(4); return; }
      if (this.chestTries === 0) { this.chestTries++; this.click(0); if (this.at('chest', 'pick')) this.click(who.at(-1)!); this.did('chest inspected'); return; }
      const knock = who.find(i => this.power(i, 39) > 0);
      if (knock !== undefined && this.chestTries === 1) { this.chestTries++; this.click(3); if (this.at('chest', 'pick')) this.click(knock); if (this.at('chest', 'realm')) this.pickSpell(knock, 39, 1, 0); this.did('spell at a chest'); return; }
      if (this.chestTries <= 3) { this.chestTries++; this.click(1); if (this.at('chest', 'pick')) this.click(who[0]!); if (this.at('chest', 'disarm')) this.click(0); this.did('chest disarm tried'); return; }
      this.click(2); if (this.at('chest', 'pick')) this.click(who[0]!); this.did('chest opened by hand');
      this.chestTries = 0;
      return;
    }
    this.click(-1);
  }
  private loot(m: Bytes, w: Wait): void {
    const n = s16(m.u16(G(-3114)));
    this.handing++;
    const room = this.members().filter(i => this.cond(i) < 3 && m.u8(P(i) + 428) < 10);
    const bags = this.members().filter(i => m.u8(P(i) + 428) >= 10 && m.u8(P(i) + 429) < 12);
    const k = 0, id = m.u16(G(-5446) + 2 * k), must = m.u16(G(-3100) + 2 * k) === 1;
    const full = !room.length && !bags.length;
    if (n <= 0 || this.handing > 40 || (full && !must && this.r() < 0.4)) {
      const left = n > 0;
      this.click(-1);
      if (this.st.mode !== 'chest') { this.did(left ? 'found items left behind' : 'found items handed out'); this.handing = 0; } else if (this.handing > 60) { this.found('the hand-out screen cannot be left'); throw new GiveUp('loot'); }
      return;
    }
    const it = this.item(id), can = (i: number) => ((it[54 + (m.u8(P(i) + 415) >> 3)]! >> (m.u8(P(i) + 415) & 7)) & 1) && ((it[56 + (m.u8(P(i) + 413) >> 3)]! >> (m.u8(P(i) + 413) & 7)) & 1);
    const load = (i: number) => m.u16(P(i) + 32) / Math.max(1, m.u16(P(i) + 34));
    const who = [...room].sort((a, b) => (can(b) ? 1 : 0) - (can(a) ? 1 : 0) || load(a) - load(b))[0] ?? this.pick(bags.length ? bags : this.members());
    this.click(k);
    if (this.at('chest', 'loot')) this.click(k);
    if (this.at('chest', 'pick')) this.click(who);
    if (full) this.did('found item given with full packs');
    if (this.st.mode !== 'chest') { this.did('found items handed out'); this.handing = 0; }
    void w;
  }
  levelUp(): void {
    const { wait: w, mem } = this.open();
    if (!w) { this.key(13); return; }
    // whose turn it is: the first member still short of the level the points come from is the one with points to spend
    const who = this.members().find(i => mem.u8(P(i) + 424) > 0) ?? 0;
    if (w.prompt === 'spend') { this.spend('spend', P(who)); return; }
    if (w.prompt === 'realm' || w.prompt === 'list') {
      // the member whose pools are shown full
      const m = this.members().find(i => this.word(i, 40, mem) === 999 && this.word(i, 60, mem) === 999) ?? 0;
      this.learn(mem, P(m), w);
      this.did('spell learned at a level-up');
      return;
    }
    this.key(13);
  }
  private npcSteps = 0; private npcDone = new Set<string>(); private npcWho = 0;
  meet(): void {
    const w = this.wait(), id = s16(this.st.m.u16(G(-15102)));
    if (this.npcSteps++ > 400) { this.found('a meeting that does not end'); throw new GiveUp('npc'); }
    if (!w) { this.key(13); return; }
    if (w.kind === 'more' || w.kind === 'delay') { this.key(13); return; }
    if (w.kind === 'line') {
      this.did('talk begun');
      // a made-up word, then Esc
      if (this.npcSteps % 2) { this.type('QXZ'); if (!this.at('npc', undefined, 'line')) return; }
      const place = `level ${this.st.pose.level}`;
      this.send({ kind: 'npcLeave' });
      if (this.st.mode !== 'npc') { this.res.answers[`${place}: a person asks`] = (this.res.answers[`${place}: a person asks`] ?? 0) + 1; this.log('a question: left with Esc'); }
      return;
    }
    if (w.kind === 'pick') { this.click(this.npcWho); return; }
    const once = (k: string) => { const q = `${this.st.pose.level}:${id}:${k}`; if (this.npcDone.has(q)) return false; this.npcDone.add(q); return true; };
    if (w.regions.length === 8) {
      const rich = this.members().filter(i => this.able(i));
      this.npcWho = rich[0] ?? 0;
      if (once('talk')) { this.click(NPC_OPT.talk); return; }
      if (once('pool')) { this.click(NPC_OPT.pool); return; }
      if (once('trade')) { this.click(NPC_OPT.trade); if (this.at('npc', undefined, 'pick')) this.click(this.npcWho); this.trade(this.npcWho); return; }
      if (this.o.warp?.brawl && once('fight')) { this.click(NPC_OPT.fight); this.did('a person fought'); return; }
      this.click(NPC_OPT.leave);
      return;
    }
    this.click(-1);
  }
  private npcMem(): Bytes { return this.open().mem; }
  /** a whole trade: what the packs hold and nobody wants is sold, then what the gold buys, then out */
  trade(who: number): void {
    const menu = () => this.at('npc', undefined, 'menu');
    const skip = () => { for (let g = 0; g < 10 && this.st.mode === 'npc' && ['delay', 'more'].includes(this.wait()?.kind ?? ''); g++) this.key(13); };
    skip();
    if (!menu()) return;
    const m0 = this.npcMem(), flags = [1, 1, 1, 1];
    if (m0.u8(G(-8874)) & 2) { flags[0] = 0; flags[1] = 0; }
    const n = this.wait()!.regions.length;
    if (n === 3) flags[0] = 0; else if (n === 2) { flags[0] = 0; flags[1] = 0; } else if (n !== 4) return;
    if (flags[1]) {
      this.click(this.shown(flags, 1));
      const rows = this.carried(who, this.npcMem()).map((id, r) => ({ id, r })).filter(x => !this.plot(x.id) && !(this.npcMem().u8(P(who) + 71 + 8 * x.r) & 1)).reverse();
      for (const x of rows.slice(0, 3)) {
        for (let g = 0; g < 24; g++) this.click(1);              // to the top of the list
        for (let g = 0; g < x.r; g++) this.click(2);
        this.click(0); skip();
        const w = this.wait();
        if (w?.kind === 'menu' && w.regions.length === 2) { this.click(0); skip(); this.did('item sold'); }
        if (this.st.mode !== 'npc' || this.wait()?.regions.length !== 4) break;
      }
      if (this.st.mode === 'npc' && this.wait()?.regions.length === 4) this.click(3);
      skip();
    }
    if (this.st.mode !== 'npc') return;
    if (this.wait()!.regions.length === 4) {
      const gold = () => this.npcMem().u16(P(who) + 22) + 65536 * this.npcMem().u16(P(who) + 20);
      this.click(0);
      // the whole list once from its top: what is a key, then what somebody can wear or use for a tenth of the purse, up to three things
      const stock = Array.from({ length: s16(this.npcMem().u16(G(-8676))) }, (_, k) => this.npcMem().u16(G(-8796) + 2 * this.npcMem().u16(G(-8736) + 2 * k)));
      let row = 0, bought = 0;
      for (const [k, id] of stock.entries()) {
        const g0 = gold(), kind = this.item(id)[60]!;
        if (this.st.mode !== 'npc' || bought >= 3 && !this.plot(id) || !(this.plot(id) || (kind === 12 && this.price(id) * 5 < g0) || this.price(id) * 2 < g0)) continue;
        for (; row < k - bought; row++) this.click(2);
        this.click(0); skip();
        if (gold() < g0) { this.did('item bought'); bought++; }
      }
      this.click(3);
      skip();
    }
    if (this.st.mode === 'npc' && this.wait()?.kind === 'menu') this.click(-1);
    this.did('trade done');
    this.dirty.add(who);
  }
  puzzle(): void {
    const w = this.wait(), key = `level ${this.st.pose.level}: a puzzle (${w?.kind === 'line' ? 'typed line' : 'list'})`;
    this.res.answers[key] = (this.res.answers[key] ?? 0) + 1;
    this.log(key); this.asked.add(`${this.st.pose.level}:${this.here()}`);
    if (w?.kind === 'line') this.key(13); else this.click(-1);
  }
  private drank = 0;
  fountain(): void {
    const m = this.st.m, B = L3_BASE + this.st.pose.level * L3_STRIDE, idx = this.st.fountain!.idx, e = m.u16(B + 576 + 2 * idx);
    const good = (e & 0x7f) !== 0 && (e & 0x7f00) === 0;
    const needs = good ? this.members().filter(i => this.cond(i) < 3 && ((e & 4 && this.hp(i) < this.word(i, 26)) || (e & 1 && this.word(i, 28) < this.word(i, 30)) || (e & 2 && [0, 1, 2, 3, 4, 5].some(k => this.word(i, 40 + 4 * k) < this.word(i, 42 + 4 * k))))) : [];
    if (needs.length && this.drank++ < 60) { this.click(needs[0]!); this.did('fountain'); return; }
    this.drank = 0;
    this.send({ kind: 'fountainLeave' });
  }

  // ---- the map ---------------------------------------------------------------------------------------------------------------------------------------------------
  private cellsOf = new Map<number, Map<number, number[]>>();
  /** the entity slots of each square of a level (their places never change) */
  slots(lv: number): Map<number, number[]> {
    let c = this.cellsOf.get(lv);
    if (!c) {
      c = new Map(); this.cellsOf.set(lv, c);
      const L = this.world.levels[lv]!, e = L.links.entities;
      for (let k = 0; k < 144; k++) { const o = L.links.regionOrigin[e.region[k]!]; if (!e.kind[k] || !o) continue; const at = (o.y + e.localY[k]!) * L.width + o.x + e.localX[k]!; c.set(at, [...(c.get(at) ?? []), k]); }
    }
    return c;
  }
  /** whether slot k of level lv still acts: its trigger flag is clear (the live table on the party's level, the kept one elsewhere) */
  active(lv: number, k: number): boolean {
    const m = this.st.m, bit = m.u8(L3_BASE + lv * L3_STRIDE + 1440 + k), t = G(lv === this.st.pose.level ? -18290 : -30310) + lv * 10;
    return !((m.u8(t + (bit >> 3)) >> (bit & 7)) & 1);
  }
  ent(lv: number, k: number): { kind: number; w0: number; w1: number; e: number; op: number } {
    const m = this.st.m, B = L3_BASE + lv * L3_STRIDE;
    return { kind: m.u8(B + 864 + k), w0: m.u16(B + 2 * k), w1: m.u16(B + 288 + 2 * k), e: m.u16(B + 576 + 2 * k), op: m.u8(B + 1584 + k) };
  }
  planes(lv: number): CellPlanes {
    if (lv === this.st.pose.level) return levelOf(this.st).planes as CellPlanes;
    const L = this.world.levels[lv]!, L2 = L2_BASE + lv * L2_STRIDE;
    return livePlanes({ ...L.planes, level: lv, region: L.planes.region ?? [] }, L.origin, off => this.st.m.u8(L2 + off));
  }
  /** the doors of a square as its door entity sets them on arrival */
  doors(lv: number, at: number): number[] {
    const d = [0, 0, 0, 0];
    for (const k of this.slots(lv).get(at) ?? []) { const q = this.ent(lv, k); if (q.kind === 7 && this.active(lv, k)) for (let s = 0; s < 4; s++) d[s] = field(q.e, 2 * s, 2); }
    return d;
  }
  private sig(lv: number): string { let t = ''; for (let k = 0; k < 10; k++) t += String.fromCharCode(this.st.m.u8(G(lv === this.st.pose.level ? -18290 : -30310) + lv * 10 + k)); return t; }
  /** where a step onto `at` leads: the square itself, a teleport's end, or null for a square to stay off */
  protected land(lv: number, at: number): { lv: number; at: number; cost: number } | null {
    let cost = 0;
    for (const k of this.slots(lv).get(at) ?? []) {
      if (!this.active(lv, k)) continue;
      const q = this.ent(lv, k);
      if (q.kind === 12 || q.kind === 13) cost += this.asked.has(`${lv}:${at}`) ? 80 : 5;
      if (q.kind === 9) { if (field(q.e, 8, 4) === 4) return null; cost += 40; }
      if (q.kind === 1 && q.w0 !== 3 && q.w0 <= 6) { const d = this.world.levels[lv]!.links.teleportDest[k]; if (d) return { lv: d.level, at: d.y * this.world.levels[d.level]!.width + d.x, cost: cost + 1 }; }
    }
    cost += (this.danger.get(`${lv}:${at}`) ?? 0) * 60;
    return { lv, at, cost };
  }
  /** shortest ways from the party over every level it may enter; the walls, doors and teleports as they are now */
  protected search(goal: (lv: number, at: number, d: number) => boolean, allowed: (lv: number, at: number) => boolean): { path: { dir: number; lv: number; at: number }[]; lv: number; at: number } | null {
    const st = this.st, start = `${st.pose.level}:${st.pose.y * this.world.levels[st.pose.level]!.width + st.pose.x}`;
    const from = new Map<string, { prev: string; dir: number }>(), dist = new Map<string, number>([[start, 0]]);
    const buckets: string[][] = [[start]], pl = new Map<number, CellPlanes>();
    const fly = s16(st.m.u16(G(-18136))) !== 0;
    for (let d = 0; d < buckets.length; d++) for (const cur of buckets[d] ?? []) {
      if (dist.get(cur) !== d) continue;
      const [lv, at] = cur.split(':').map(Number) as [number, number], L = this.world.levels[lv]!;
      if (cur !== start && goal(lv, at, d)) {
        const path = []; for (let c = cur; c !== start;) { const f = from.get(c)!; const [l, a] = c.split(':').map(Number) as [number, number]; path.unshift({ dir: f.dir, lv: l, at: a }); c = f.prev; }
        return { path, lv, at };
      }
      let p = pl.get(lv); if (!p) pl.set(lv, p = this.planes(lv));
      const doors = cur === start ? [0, 1, 2, 3].map(k => st.m.u16(G(-18146) + 2 * k)) : this.doors(lv, at);
      for (let dir = 0; dir < 4; dir++) {
        const m = tryMove(p, L.links, at % L.width, Math.floor(at / L.width), dir, dir, doors, fly && lv === 8);
        if (m.kind !== 'moved') continue;
        const to = this.land(lv, m.y * L.width + m.x);
        if (!to || (to.lv !== lv && !allowed(to.lv, to.at))) continue;
        const key = `${to.lv}:${to.at}`, nd = d + 1 + to.cost;
        if (nd < (dist.get(key) ?? Infinity)) { dist.set(key, nd); from.set(key, { prev: cur, dir }); (buckets[nd] ??= []).push(key); }
      }
    }
    return null;
  }
  face(dir: number): void {
    for (let g = 0; g < 4 && this.st.mode === 'explore' && this.st.pose.facing !== dir; g++) this.send({ kind: 'turn', by: ((dir - this.st.pose.facing + 4) & 3) === 3 ? -1 : 1 });
  }
  here(): number { return this.st.pose.y * this.world.levels[this.st.pose.level]!.width + this.st.pose.x; }
  protected mark(): void {
    const lv = this.st.pose.level, at = this.here();
    const L = this.res.levels[lv] ??= { first: this.n0 + this.n, steps: 0, cells: 0 };
    L.steps++;
    if (!this.visited[lv]!.has(at)) { this.visited[lv]!.add(at); L.cells = Math.max(L.cells, this.visited[lv]!.size); }
    if (L.steps === 1) { this.log(`reached level ${lv}`); this.o.keep?.(`level-${lv}`, this.E.save(this.st)); }
  }
  /** one step along a way; false when it did not lead where it should (something happened on the way) */
  protected step(dir: number): boolean {
    this.face(dir);
    if (this.st.mode !== 'explore' || this.st.pose.facing !== dir) return false;
    const before = `${this.st.pose.level}:${this.here()}`;
    this.send({ kind: 'move', dir: 'forward' });
    this.mark();
    return `${this.st.pose.level}:${this.here()}` !== before;
  }
  protected allowed = (lv: number): boolean => this.level() >= (READY[lv] ?? 1) - 0.01 || lv === this.st.pose.level;
  protected grind = 0; protected asked = new Set<string>();

  /** what there is to try on a square besides standing on it; '' = nothing */
  protected things(lv: number, at: number): string {
    const out: string[] = [];
    for (const k of this.slots(lv).get(at) ?? []) {
      if (!this.active(lv, k)) continue;
      const q = this.ent(lv, k);
      if (q.kind === 3) out.push('face');
      else if (q.kind === 13 && field(q.e, 11, 1)) out.push('face');
      else if (q.kind === 16 && field(q.e, 6, 1)) out.push('face');
      else if (q.kind === 25) out.push('face');
      else if (q.kind === 8) out.push('search');
      else if (q.kind === 7) for (let d = 0; d < 4; d++) { if ([1, 2].includes(field(q.e, 2 * d, 2))) out.push(`door${d}`); if (field(q.e, 2 * d + 8, 2) === 2) out.push(`hidden${d}`); }
      else if (q.kind === 0x13) out.push('item');
    }
    return out.join(',');
  }
  private tryKey(lv: number, at: number): string { return `${lv}:${at}:${this.things(lv, at)}:${/item|door/.test(this.things(lv, at)) ? this.members().map(i => this.carried(i).filter(id => this.plot(id)).join('.')).join('/') : ''}`; }
  protected wantsTry(lv: number, at: number): boolean { const t = this.things(lv, at); return t !== '' && (this.tried.get(this.tryKey(lv, at)) ?? 0) < (/door|item/.test(t) ? 1 + Math.floor(this.level() / 2) : 1); }
  /** everything a person does at a square that has something: look all ways, search, open, force or pick a door, hold up what they carry */
  protected tryHere(): void {
    const lv = this.st.pose.level, at = this.here(), t = this.things(lv, at), key = this.tryKey(lv, at);
    this.tried.set(key, (this.tried.get(key) ?? 0) + 1); this.trying = key;
    const still = () => this.st.mode === 'explore' && this.st.pose.level === lv && this.here() === at;
    const f0 = this.st.pose.facing;
    for (let d = 0; d < 4 && still(); d++) {
      const dir = (f0 + d) & 3;
      this.face(dir);
      if (!still()) return;
      if (t.includes('search') || t.includes(`hidden${dir}`)) { this.options(OPT.search); this.did('searched'); this.settle(); if (!still()) return; }
      if (t.includes(`door${dir}`)) { this.lock(); if (!still()) return; }
      if (t.includes('face')) { this.options(OPT.open); this.leaveSheet(); this.settle(); if (!still()) return; }
    }
    if (t.includes('item')) for (const i of this.members()) for (const [r, id] of this.carried(i).entries()) {
      if (!this.plot(id) || !still()) continue;
      const before = this.sig(lv);
      this.useItem(i, r); this.settle();
      if (!still() || this.sig(lv) !== before) { this.did('key item used'); return; }
    }
  }
  /** the locked door ahead: the spell, then the picks, then force */
  private lock(): void {
    const dir = this.st.pose.facing, shut = () => this.st.mode === 'explore' && [1, 2].includes(this.doors(this.st.pose.level, this.here())[dir]!);
    for (const i of this.members()) for (const id of new Set(this.carried(i).filter(x => this.plot(x)))) {
      const r = this.carried(i).indexOf(id), k = `key:${this.st.pose.level}:${this.here()}:${dir}:${id}`;
      if (r < 0 || !shut() || this.tried.has(k)) continue;
      this.tried.set(k, 1);
      this.useItem(i, r); this.settle();
      if (!shut()) { this.did('door opened with its key'); return; }
    }
    for (const i of this.members()) { const p = this.power(i, 39); if (p && shut()) { this.cast(i, 39, Math.min(p, 3)); this.settle(); this.did('spell at a door'); } }
    for (let g = 0; g < 6 && shut(); g++) {
      this.options(OPT.open);
      if (!this.at('options', 'menu')) return;
      const how = g % 2, who = this.members().filter(i => this.able(i));
      if (!who.length) { this.click(2); return; }
      const best = [...who].sort((a, b) => (how ? this.rec(b, 323) - this.rec(a, 323) : this.rec(b, 300) - this.rec(a, 300)))[0]!;
      this.click(how); if (this.at('options', 'pick')) this.click(best);
      this.did(how ? 'lock picked at' : 'door forced at');
      if (this.at('options', 'menu')) this.click(2);
      this.settle();
    }
    if (!shut()) { this.did('locked door opened'); this.log('a locked door is open'); }
  }
  /** play whatever came up until the party can walk again */
  protected settle(): void { for (let g = 0; g < 4000 && this.st.mode !== 'explore' && this.st.mode !== 'over' && this.st.mode !== 'create'; g++) this.once(); }

  /** the party looks after itself; true when it did something */
  protected care(): boolean {
    const dead = this.members().filter(i => this.cond(i) >= 3);
    if (dead.length && this.st.disk) { this.log(`${dead.length} dead: back to the save`); this.reload(); return true; }
    if (this.dirty.size) { const i = [...this.dirty][0]!; if (i >= this.size) this.dirty.delete(i); else this.equip(i); return true; }
    if (!this.st.disk) { this.save('start'); return true; }
    // spells first, then sleep
    for (const i of this.members()) {
      const low = this.members().filter(k => this.cond(k) < 3 && this.hp(k) < this.word(k, 26) * 0.75).sort((a, b) => this.hp(a) / this.word(a, 26) - this.hp(b) / this.word(b, 26))[0], p = this.power(i, 64);
      if (low !== undefined && p && this.able(i)) { this.cast(i, 64, Math.min(p, 3), low); return true; }
    }
    const tired = this.members().some(i => this.cond(i) < 3 && (this.word(i, 28) < this.word(i, 30) * 0.4 || this.rec(i, 292) > 0 || this.rec(i, 293) > 0));
    const dry = this.members().some(i => this.power(i, 64) === 0 && this.knows(i, 64));
    const worn = this.health() < 0.8 || this.members().some(i => this.hp(i) < this.word(i, 26) * 0.6);
    if ((tired || worn || (dry && this.health() < 0.95)) && this.resting < 60) { this.resting++; this.rest(); return true; }
    if ((!this.o.rogue || this.res.done['found items left behind']) && this.members().some(i => this.rec(i, 428) >= 10) && this.n > this.junkAt + 200) { this.junkAt = this.n; this.makeRoom(); return true; }
    if ((this.won || this.n - this.lastSave > 350) && this.health() > 0.8) { this.won = false; this.save('on the way'); return true; }
    if (this.choresAt.length && this.level() >= this.choresAt[0]!) { this.choresAt.shift(); this.chores(); return true; }
    if (this.resting) this.resting = Math.max(0, this.resting - 1);
    return false;
  }
  protected resting = 0; protected path: { dir: number; lv: number; at: number }[] = []; protected goalTry = false;
  explore(): void {
    if (this.care()) { this.path = []; return; }
    this.trying = '';
    const next = this.path.shift();
    if (next) {
      if (!this.step(next.dir) || this.st.mode !== 'explore' || this.st.pose.level !== next.lv || this.here() !== next.at) this.path = [];
      else if (!this.path.length && this.goalTry) this.tryHere();
      return;
    }
    if (this.wantsTry(this.st.pose.level, this.here())) { this.tryHere(); return; }
    this.mark();
    // the nearest square nobody stood on (this level first by distance), else one with something to try, else a wander for fights
    let g = this.search((lv, at) => !this.visited[lv]!.has(at), this.allowed);
    this.goalTry = false;
    const t = this.search((lv, at) => this.wantsTry(lv, at), this.allowed);
    if (t && (!g || t.path.length < g.path.length + 10)) { g = t; this.goalTry = true; }
    if (!g) g = this.search((lv, at) => !this.visited[lv]!.has(at), () => true);   // nothing else is left: a level it is not ready for
    if (g) { this.path = g.path; this.grind = 0; return; }
    // nothing new within reach: walk about for fights until the party is ready for the next level or strong enough to try the doors again
    if (this.grind++ === 0) this.log(`nothing new at party level ${this.level().toFixed(1)}: walking for fights (levels seen ${Object.keys(this.res.levels).join(' ')})`);
    const w = this.search((lv, at, d) => d > 6 && !this.asked.has(`${lv}:${at}`) && this.r() < 0.06, this.allowed);
    if (w) { this.path = w.path; return; }
    this.send({ kind: 'turn', by: 1 });
  }

  // ---- the loop ---------------------------------------------------------------------------------------------------------------------------------------------------
  once(): void {
    const st = this.st;
    if (st.mode !== 'npc') this.npcSteps = 0;
    switch (st.mode) {
      case 'create':
        if (st.disk) this.reload(); else { for (let k = 0; k < 16; k++) if (st.m.u8(G(-29122) + k)) { this.regroup(); return; } this.makeParty(); }
        return;
      case 'explore': this.explore(); return;
      case 'combat': this.fight(); return;
      case 'chest': this.chest(); return;
      case 'levelup': this.levelUp(); return;
      case 'npc': this.meet(); return;
      case 'puzzle': this.puzzle(); return;
      case 'fountain': this.fountain(); return;
      case 'camp': this.key(13); return;
      case 'options': this.leaveSheet(); return;
      case 'over': this.lost(); return;
    }
  }
  /** a party lost before its first save: the same characters again from the roster */
  private regroup(): void {
    for (let k = 0; k < 6 && this.menuFlags()[0]; k++) { this.partyMenu(0); this.click(0); }
    this.partyMenu(3);
    for (let i = 0; i < 6; i++) this.dirty.add(i);
    this.visited = Array.from({ length: 14 }, () => new Set<number>());
  }
  protected lost(): void {
    const q = this.fightAt.split(',').map(Number);
    if (q.length === 3) { const key = `${q[0]}:${q[2]! * this.world.levels[q[0]!]!.width + q[1]!}`; this.danger.set(key, (this.danger.get(key) ?? 0) + 1); }
    this.lostAt = this.trying; this.trying = '';
    this.fightAt = ''; this.path = [];
    this.log(`the party is lost (${this.res.wipes})`);
    if (this.st.disk) this.reload(); else { for (let k = 0; k < 5 && (this.st.mode as string) === 'over'; k++) this.key(13); }
  }
  run(): LongResult {
    try {
      let last = '', same = 0;
      for (;;) {
        this.once();
        const now = `${this.st.mode}:${this.st.tick}`;
        if (now === last) { if (++same > 50) { this.found('nothing left to press'); break; } } else { same = 0; last = now; }
      }
    } catch (e) {
      if (e instanceof Finished) this.log(`finished: ${e.message}`);
      else if (!(e instanceof GiveUp)) this.found(`exception ${(e as Error).stack?.split('\n').slice(0, 6).join(' | ')}`);
      else if (e.message !== 'steps') this.found(`given up: ${e.message}`);
    }
    this.res.steps = this.n0 + this.n; this.res.party = this.members().map(i => this.word(i, 36)); this.res.best = Math.max(this.res.best, ...this.res.party);
    return this.res;
  }
}

/**
 * A warp run: the levels ordinary play cannot reach without answering a question. The party is put on `warp.level` by the engine's debug warp, looks at everything it can walk
 * to with a player's inputs, then is put into the next part it has not seen (first where the level's stairs and teleporters arrive), and so on; last it takes the ways to
 * other levels. Questions stay unanswered: what lies behind one is another part. Every warp and gift is in the result and the log.
 */
export class WarpPlayer extends LongPlayer {
  readonly target: number; readonly w: WarpResult;
  /** squares stepped onto (level:square), kept over a reload: this is what was seen, not what the party remembers */
  readonly entered = new Set<string>();
  private landed = new Map<number, number>(); private crossed = new Set<string>(); private avoid = new Set<number>(); private begun = false;
  private readonly floor: Set<number>;
  constructor(E: Engine, world: W6World, o: LongOptions) {
    super(E, world, o);
    this.target = o.warp!.level;
    this.floor = new Set(this.parts(false).filter(p => p.length > 1).flat());
    this.w = this.res.warp = { level: this.target, squares: this.floor.size, entered: 0, landings: [], gifts: [], crossings: [], kinds: {}, deadly: 0, tooHard: 0, left: 0, end: 'time' };
    for (const at of this.floor) for (const k of this.slots(this.target).get(at) ?? []) { const q = this.ent(this.target, k); if (q.kind === 9 && field(q.e, 8, 4) === 4) { this.avoid.add(at); this.w.deadly++; } }
    this.choresAt = [];   // the sheet's commands were played in the normal runs
  }
  /** the level's connected squares as the walls stand; `doors`: with locked doors shut */
  parts(doors: boolean): number[][] {
    const lv = this.target, L = this.world.levels[lv]!, pl = this.planes(lv), seen = new Set<number>(), out: number[][] = [];
    for (let s = 0; s < L.width * L.height; s++) {
      if ((L.planes.region?.[s] ?? -1) < 0 || seen.has(s)) continue;
      const q = [s]; seen.add(s);
      for (let k = 0; k < q.length; k++) for (let d = 0; d < 4; d++) {
        const at = q[k]!, m = tryMove(pl, L.links, at % L.width, Math.floor(at / L.width), d, d, doors ? this.doors(lv, at) : [0, 0, 0, 0], !doors && lv === 8);
        const to = m.kind === 'moved' ? m.y * L.width + m.x : -1;
        if (to >= 0 && !seen.has(to)) { seen.add(to); q.push(to); }
      }
      out.push(q);
    }
    return out;
  }
  /** the squares where a teleport or stairs from anywhere put the party on this level */
  arrivals(): number[] {
    const out = new Set<number>();
    for (const L of this.world.levels) L.links.teleportDest.forEach((d, k) => { if (d && L.links.entities.kind[k] === 1 && d.level === this.target) out.add(d.y * this.world.levels[d.level]!.width + d.x); });
    const e = this.world.levels[this.target]!.entrance;
    if (e) out.add(e.y * this.world.levels[this.target]!.width + e.x);
    return [...out];
  }
  /** THE DEBUG WARP: not a player's input, so it does not go through `send` */
  private warpTo(at: number, why: WarpResult['landings'][number]['why']): void {
    const W = this.world.levels[this.target]!.width, x = at % W, y = Math.floor(at / W);
    if (++this.n > this.o.steps) throw new GiveUp('steps');
    this.landed.set(at, (this.landed.get(at) ?? 0) + 1);
    this.w.landings.push({ x, y, why, entered: 0 });
    this.log(`DEBUG WARP ${this.w.landings.length} to level ${this.target} (${x},${y}), ${why}`);
    this.path = []; this.seenAt(this.target, at);
    this.debug({ kind: 'warp', level: this.target, x, y });
    this.toSave = true;
  }
  private toSave = false;
  private debug(c: W6Cmd): void { for (const e of this.E.step(this.st, [c]) as W6Event[]) this.see(e, c); this.fresh(); }
  private seenAt(lv: number, at: number): void {
    const key = `${lv}:${at}`;
    if (this.entered.has(key)) return;
    this.entered.add(key); this.visited[lv]!.add(at);
    if (lv !== this.target) return;
    if (this.floor.has(at)) { this.w.entered++; const l = this.w.landings.at(-1); if (l) l.entered++; }
    for (const k of this.slots(lv).get(at) ?? []) if (this.active(lv, k)) { const kind = this.ent(lv, k).kind; this.w.kinds[kind] = (this.w.kinds[kind] ?? 0) + 1; }
  }
  protected override see(e: W6Event, c: W6Cmd): void {
    super.see(e, c);
    if (e.what === 'step') this.seenAt(this.stepLevel, (e.y as number) * this.world.levels[this.stepLevel]!.width + (e.x as number));
    if (e.what === 'npc-moved') this.did(e.level === this.target ? 'moved by a script' : 'moved to another level by a script');
    if (e.what === 'pushed' || (e.what === 'teleport' && (e.to === null || e.to === undefined))) this.seenAt(this.target, (e.y as number) * this.world.levels[this.target]!.width + (e.x as number));
  }
  private stepLevel = 0;
  override send(c: W6Cmd): W6Event[] {
    this.stepLevel = this.st.pose.level;
    const was = `${this.st.pose.level}:${this.here()}`, ev = super.send(c), now = this.st.pose.level;
    if (now !== this.stepLevel && ev.some(e => e.what === 'teleport' || e.what === 'npc-moved')) {
      const L = this.world.levels, name = (q: string) => { const [l, a] = q.split(':').map(Number) as [number, number]; return `${l}(${a % L[l]!.width},${Math.floor(a / L[l]!.width)})`; };
      const to = `${now}:${this.here()}`, t = `${name(was)} -> ${name(to)}${ev.some(e => e.what === 'npc-moved') ? ' by a script' : ''}`;
      this.crossed.add(to);
      if (this.stepLevel === this.target && !this.w.crossings.includes(t)) this.w.crossings.push(t);
    }
    return ev;
  }
  protected override land(lv: number, at: number): { lv: number; at: number; cost: number } | null {
    if (lv === this.target && (this.avoid.has(at) || this.gone(at) || (this.danger.get(`${lv}:${at}`) ?? 0) >= 2)) return null;
    const to = super.land(lv, at);
    return to && to.lv === this.target && this.gone(to.at) ? null : to;
  }
  protected override allowed = (lv: number): boolean => lv === this.target;
  /** what was seen stays seen after a death: only the party goes back */
  override reload(): void {
    const v = this.visited;
    // a save from which the party dies every time (poisoned past help): the run begins again with the party it was given
    this.again = this.res.saves === this.savedAt ? this.again + 1 : 0; this.savedAt = this.res.saves;
    if (this.again >= 4 && this.o.from) {
      this.again = 0; this.log('no way on from this save: THE PARTY AS IT WAS GIVEN again');
      this.did('begun again with the first party');
      this.st = this.E.restore(this.world, this.o.from) as W6State; this.fresh(); this.path = []; this.toSave = false;
      if (this.o.strong || this.o.xp) this.strengthen(this.o.strong ?? 0);
      for (const id of this.o.warp!.give ?? []) this.give(id);
      this.next();
    } else super.reload();
    this.visited = v;
  }
  private again = 0; private savedAt = -1;
  /** a poisoned party is not saved: the save could be past help */
  override save(why: string): void { if (this.members().some(i => this.rec(i, 295) > 0) && this.st.disk) { this.lastSave = this.n; return; } super.save(why); }
  private water = 0;
  private level0 = 0;
  override explore(): void {
    if (this.o.xp && !this.begun) {
      // the experience becomes levels at the end of the next won fight: one is waited for where the party stands, before the warp
      this.level0 ||= this.level();
      if (this.level() < this.level0 + 0.5) { if (!this.care()) this.send({ kind: 'turn', by: 1 }); return; }
    }
    if (!this.begun) {
      this.begun = true;
      this.log(`A WARP RUN on level ${this.target}: the party did not get here by itself`);
      for (const id of this.o.warp!.give ?? []) this.give(id);
      if (this.o.warp!.fill !== undefined) this.fill(this.o.warp!.fill);
      const q = this.o.warp!, W = this.world.levels[this.target]!.width;
      if (q.x !== undefined && q.y !== undefined) this.warpTo(q.y * W + q.x, 'asked for'); else this.next();
      return;
    }
    if (this.st.pose.level !== this.target) { this.next(); return; }
    if (this.toSave && this.health() > 0.5 && !this.members().some(i => this.cond(i) >= 3)) { this.toSave = false; this.save('after the warp'); return; }
    if (this.care()) { this.path = []; return; }
    this.trying = '';
    const go = this.path.shift();
    if (go) {
      const before = this.visited[this.target]!.size;
      if (!this.step(go.dir) || this.st.mode !== 'explore' || this.st.pose.level !== go.lv || this.here() !== go.at) { this.path = []; if (this.visited[this.target]!.size === before) this.missed(go.lv, go.at); }
      else if (!this.path.length && this.goalTry) this.tryHere();
      return;
    }
    let g = this.search((lv, at) => lv === this.target && !this.visited[lv]!.has(at) && !this.gone(at), this.allowed);
    if ((!g || g.path.length > 6) && this.wantsTry(this.st.pose.level, this.here())) { this.tryHere(); return; }
    this.goalTry = false;
    const t = this.search((lv, at) => lv === this.target && this.wantsTry(lv, at), this.allowed);
    if (t && (!g || t.path.length < g.path.length + 10)) { g = t; this.goalTry = true; }
    if (!g && this.target === 8 && this.water < 12 && this.cross()) return;
    // the ways out of the level, each once
    if (!g) g = this.search((lv, at) => lv !== this.target && !this.crossed.has(`${lv}:${at}`), (lv, at) => lv === this.target || !this.crossed.has(`${lv}:${at}`));
    if (g) { this.path = g.path; return; }
    this.next();
  }
  private misses = new Map<number, number>();
  private gone(at: number): boolean { return (this.misses.get(at) ?? 0) > 4; }
  /** a step that did not arrive (a question's step back, a pusher): five times and the square is left alone */
  private missed(lv: number, at: number): void { if (lv === this.target) { this.misses.set(at, (this.misses.get(at) ?? 0) + 1); if (this.gone(at)) this.asked.add(`${lv}:${at}`); } else this.crossed.add(`${lv}:${at}`); }
  /** the next part of the level nobody has stood in, by a warp; the run is over when there is none */
  private next(): void {
    const busy = this.slots(this.target), parts = this.parts(true), big = this.floor, arr = this.arrivals();
    const ok = (at: number) => big.has(at) && !this.visited[this.target]!.has(at) && !this.avoid.has(at) && (this.landed.get(at) ?? 0) < 2 && (this.danger.get(`${this.target}:${at}`) ?? 0) < 2;
    const a = arr.find(ok);
    if (a !== undefined) { this.warpTo(a, 'arrival'); return; }
    const rest = parts.map(p => p.filter(ok)).filter(p => p.length).sort((x, y) => y.length - x.length)[0];
    if (!rest) { this.w.end = 'nothing left to land on'; throw new Finished(this.w.end); }
    this.warpTo(rest.find(at => !busy.has(at)) ?? rest[0]!, 'part');
  }
  /** A DEBUG STEP: an item put into the first pack with room */
  private give(id: number): void {
    const m = this.st.m, c = { m, a4: A4, random: () => 0 } as never;
    for (const i of this.members()) {
      if (this.rec(i, 428) >= 10) continue;
      giveItem(c, { read: () => this.item(id) } as never, [], i, id, -1);
      m.wrote.clear(); this.fresh(); this.w.gifts.push(id); this.log(`DEBUG GIFT: item ${id} to member ${i}`); return;
    }
    this.found(`no room for the item ${id}`);
  }
  /** A DEBUG STEP: every pack (10) and bag (12) filled up */
  private fill(id: number): void {
    const m = this.st.m, c = { m, a4: A4, random: () => 0 } as never;
    let n = 0;
    for (const i of this.members()) while (n < 200 && giveItem(c, { read: () => this.item(id) } as never, [], i, id, -1) !== -1) n++;
    m.wrote.clear(); this.fresh(); this.w.gifts.push(id); this.log(`DEBUG GIFT: ${n} of item ${id}, every pack and bag full`);
  }
  /** level 8: at the water's edge, the item that lets the party across, then on over the water */
  private cross(): boolean {
    const m = this.st.m, L = this.world.levels[8]!, pl = this.planes(8), own = this.members().flatMap(i => this.carried(i).map((id, r) => ({ i, r, id }))).find(x => { const it = this.item(x.id); return it[69] === 5; });
    if (!own || m.u16(G(-18136))) return false;
    const wet = (at: number) => !!L.planes.flagP?.[at], dry = (at: number, on: boolean) => { for (let d = 0; d < 4; d++) { const q = tryMove(pl, L.links, at % L.width, Math.floor(at / L.width), d, d, this.doors(8, at), on); if (q.kind === 'moved') { const to = q.y * L.width + q.x; if (wet(to) && !this.visited[8]!.has(to) && !this.gone(to)) return d; } } return -1; };
    const here = this.here();
    if (dry(here, true) < 0) {
      const g = this.search((lv, at) => lv === 8 && !wet(at) && dry(at, true) >= 0, this.allowed);
      if (!g) return false;
      this.path = g.path; return true;
    }
    this.water++;
    this.useItem(own.i, own.r); this.settle();
    if (m.u16(G(-18136))) this.did('the water opened by the item'); else this.found('the item did not open the water');
    return true;
  }
  protected override lost(): void {
    super.lost();
    this.toSave = false;
  }
  override run(): LongResult {
    const r = super.run(), v = this.visited[this.target]!;
    this.w.tooHard = [...this.floor].filter(at => (this.danger.get(`${this.target}:${at}`) ?? 0) >= 2).length;
    this.w.left = [...this.floor].filter(at => !v.has(at)).length;
    if (r.findings.length && this.w.end === 'time') this.w.end = 'time or a finding';
    return r;
  }
}

/** which class each row of the class menu is, by the lengths of the rows' texts (rows keep the class order); ambiguous lengths take the earliest class left */
export function offeredClasses(names: readonly number[], rows: readonly number[]): number[] {
  const memo = new Map<string, number[] | null>();
  const go = (r: number, c: number): number[] | null => {
    if (r === rows.length) return [];
    const key = `${r}:${c}`;
    if (memo.has(key)) return memo.get(key)!;
    let out: number[] | null = null;
    for (let k = c; k < names.length && !out; k++) if (names[k] === rows[r]) { const rest = go(r + 1, k + 1); if (rest) out = [k, ...rest]; }
    memo.set(key, out);
    return out;
  };
  return go(0, 0) ?? [];
}

if (process.argv[1]?.endsWith('longplay.ts')) {
  const arg = (n: string, d: number) => { const k = process.argv.indexOf(`--${n}`); return k < 0 ? d : Number(process.argv[k + 1]); };
  const text = (n: string) => { const k = process.argv.indexOf(`--${n}`); return k < 0 ? undefined : process.argv[k + 1]; };
  const { loadAssets, retailFiles } = await import('./node-files');
  const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const E = makeEngine(loadAssets()), world = E.load(retailFiles(undefined, true), 'amiga') as W6World, out = text('out'), from = text('party');
  if (out) mkdirSync(out, { recursive: true });
  // an exported .crawlsave holds the engine's bytes in an envelope
  const savedBytes = (b: Uint8Array): Uint8Array => { try { const d = (JSON.parse(new TextDecoder().decode(b)) as { format?: string; data?: string }); return d.format === 'crawl-slot' ? new Uint8Array(Buffer.from(d.data!, 'base64')) : b; } catch { return b; } };
  const t = Date.now(), seed = arg('seed', 1);
  const warp = text('warp')?.split(',').map(Number), gifts = text('give')?.split(',').map(Number);
  if (warp) console.log(`WARP RUN: the party is put on level ${warp[0]} by a debug command${gifts ? `, and given item ${gifts}` : ''}${arg('fill', -1) >= 0 ? `, and its packs filled with item ${arg('fill', -1)}` : ''}${arg('strong', 0) ? `; STRENGTHENED by ${arg('strong', 0)} hit points` : ''}${arg('xp', 0) ? `; STRENGTHENED by ${arg('xp', 0)} experience` : ''}`);
  const p = new (warp ? WarpPlayer : LongPlayer)(E, world, {
    ...(warp ? { warp: { level: warp[0]!, ...(warp.length > 2 ? { x: warp[1], y: warp[2] } : {}), ...(gifts ? { give: gifts } : {}), ...(arg('fill', -1) >= 0 ? { fill: arg('fill', -1) } : {}), brawl: process.argv.includes('--brawl') } } : {}),
    seed, steps: arg('steps', 20000), seconds: arg('seconds', 0), strong: arg('strong', 0), xp: arg('xp', 0), rogue: process.argv.includes('--rogue'), twin: arg('twin', 0), ...(from ? { from: savedBytes(new Uint8Array(readFileSync(from))) } : {}),
    ...(from && !warp && existsSync(from.replace(/end\.json$/, 'memory.json')) && /end\.json$/.test(from) ? { memory: JSON.parse(readFileSync(from.replace(/end\.json$/, 'memory.json'), 'utf8')) } : {}),
    ...(process.argv.includes('--log') ? { log: (l: string) => console.log(l) } : {}),
    ...(out ? { keep: (n: string, b: Uint8Array) => writeFileSync(`${out}/seed${seed}-${n}.json`, b) } : {}),
  });
  const r = p.run();
  if (out) { writeFileSync(`${out}/seed${seed}-end.json`, E.save(p.st)); writeFileSync(`${out}/seed${seed}-memory.json`, JSON.stringify(p.memory())); writeFileSync(`${out}/seed${seed}-result.json`, JSON.stringify(r, null, 1)); }
  console.log(JSON.stringify(r), `${((Date.now() - t) / 1000).toFixed(0)} s`);
}
