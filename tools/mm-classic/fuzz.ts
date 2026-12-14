/**
 * Stuck-state fuzz audit of the MM1 and MM2 remakes (docs/mm2/remake-audit-2026-12.md and docs/mm1/remake-audit-2026-12.md, "Fuzz audit"): each engine is driven
 * through its classic adapter's listed actions at random (seeded, deterministic), weighted towards explore moves, with the shell's debug openings (MM2: F6 an
 * encounter, F1-F5 a town service, service 126, a warp, the control room; MM1: F1 an encounter, F2 the inn, the starts of `newGame`). At every wait it looks for
 *   (a) stuck: the last moves changed nothing, and then no listed action changes the engine's state or the wait (a one-step probe of every action on a copy);
 *   (b) exceptions out of an action or a step;
 *   (c) save / load: `restore(save(s))` saves the same bytes, shows the same view and plays the next action to the same bytes;
 *   (d) the remaster's regions: every clickable region is an action listed now (the region contract of the remaster tests);
 *   (e) with `mouseEvery` (CLI `--mouse`): mouse-only reachability: at the wait, at least one clickable region of the remaster screen leads out (its actions,
 *       played on a copy, change the engine's state or picture; presentation-only regions do not count).
 * A finding carries a repro: the seed, the start and the action ids from the start (shrunk when `minimize` is set).
 *
 * Never types words: the fuzzer sends no letters at MM2's control room or an event's typed line (Enter alone answers it) and no letters on MM1's DEMON screen (its
 * gate is left with Esc / Enter / movement); MM2's copy protection is not run by the engine.
 *
 * Run by hand (one process; data/ needed):  npx tsx tools/mm-classic/fuzz.ts [mm1|mm2|both] [--seed N] [--steps N] [--episode N] [--minimize] [--mouse [--mouse-every N]]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mm2Engine, type Mm2World, type Mm2State, type Mm2Cmd, type Mm2View } from '../mm2/remake/engine';
import { retailFiles as mm2Files, haveRetail as haveMm2, RETAIL_DIR as MM2_DIR } from '../mm2/remake/node-files';
import { Mm1Engine, type Mm1World, type Mm1State, type Mm1Cmd } from '../mm1/remake/engine';
import { retailFiles as mm1Files, haveRetail as haveMm1 } from '../mm1/remake/node-files';
import { Mm2Classic } from './mm2/adapter';
import { Mm1Classic, commandRows } from './mm1/adapter';
import { VISIT_KEYS } from '../mm2/remake/keys';
import { actionById } from './dispatch';
import type { MmAction } from './model';
import { loadAssets, Mm2Presenter, type FetchData } from './mm2/presenter';
import { Mm2Remaster } from './mm2/remaster';
import { Mm2Exe } from './mm2/exe';
import { frontScreen, exeText } from './mm2/front-screen';
import { TextScreen } from './mm2/textscreen';
import { controlPicture } from '../mm2/remake/engine';
import type { BcTty } from '../mm2/rules11';
import { parsePlan } from './mm2/remaster-sheet';
import { sheetSite } from './mm2/sheet-wait';
import { Mm1Presenter } from './mm1/presenter';
import { Mm1Remaster } from './mm1/remaster';

export type FindingKind = 'stuck' | 'exception' | 'saveload' | 'region' | 'mouse';
export interface Finding { title: 'mm1' | 'mm2'; kind: FindingKind; seed: number; start: string; actions: string[]; mode: string; detail: string }
export interface FuzzOpts {
  seed: number;
  /** actions in all */
  steps: number;
  /** actions per episode (a new start after it, or after a finding / game over) */
  episode?: number;
  /** a save / load check every N actions (0 = never) */
  saveEvery?: number;
  /** a region-contract check every N actions (0 = never; needs the remaster) */
  regionEvery?: number;
  /** the number of moves without a change before the full probe */
  idle?: number;
  /** shrink each finding's action list (replays: costly) */
  minimize?: boolean;
  log?: (s: string) => void;
  /** called before each action with the episode so far (the CLI keeps it in a file: a hang leaves its repro behind) */
  trace?: (seed: number, start: string, trail: string[]) => void;
  /** an action slower than this (ms) is logged with its repro */
  slowMs?: number;
  /** a mouse-only reachability check every N actions (0 = never; needs the remaster) */
  mouseEvery?: number;
}
/** the mouse-only check's tally: waits checked, and per mode the waits checked / the waits with no region leading out */
export interface MouseTally { checked: number; dead: number; byMode: Record<string, [number, number]> }
export interface FuzzResult { steps: number; episodes: number; findings: Finding[]; modes: Record<string, number>; mouse?: MouseTally }

// ---- seeded RNG (mulberry32) ----------------------------------------------------------------------------------------------------------------------------------
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const fnv = (s: string | Uint8Array) => { let h = 0x811c9dc5; if (typeof s === 'string') for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; else for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s[i], 0x01000193) >>> 0; return h.toString(16); };
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** one title's driving: the game, its adapter's actions plus the debug openings, the progress signature, copies */
export interface Driver<S> {
  title: 'mm1' | 'mm2';
  /** the starts (labels) this driver offers; `start(seed, label)` builds one */
  starts: string[];
  /** `own`: a context of its own (replays), not sharing the remaster's adapter */
  start(seed: number, label: string, own?: boolean): Ctx<S>;
  actions(c: Ctx<S>): MmAction[];
  /** an action id -> the engine command (UI state updated), or null */
  apply(c: Ctx<S>, id: string): unknown | null;
  step(c: Ctx<S>, cmd: unknown): void;
  /** what counts as progress: the engine state at the wait and the adapter's UI state, without counters */
  sig(c: Ctx<S>): string;
  copy(c: Ctx<S>): Ctx<S>;
  save(c: Ctx<S>): Uint8Array;
  restore(c: Ctx<S>, b: Uint8Array): Ctx<S>;
  mode(c: Ctx<S>): string;
  /** a state with nothing left to do (MM1's 'over'): a new episode */
  terminal(c: Ctx<S>): boolean;
  weight(c: Ctx<S>, a: MmAction): number;
  /** region-contract violations of the remaster's screen now ([] when no remaster) */
  regions?(c: Ctx<S>): string[];
  /** the action-id sequences the remaster screen's clickable regions send now (null when no remaster drives this context) */
  clicks?(c: Ctx<S>): string[][] | null;
  /** the engine's part of `sig` (state and picture, without the adapter's UI state); default `sig` */
  engineSig?(c: Ctx<S>): string;
}
export interface Ctx<S> { st: S; ui: unknown; seed: number; label: string }

// ---- MM2 ------------------------------------------------------------------------------------------------------------------------------------------------------------
const DBG2: Record<string, Mm2Cmd> = {
  'dbg.encounter': { kind: 'encounter' },
  ...Object.fromEntries(VISIT_KEYS.map(s => [`dbg.visit.${s}`, { kind: 'visit', service: s } as Mm2Cmd])),
  'dbg.visit.tele': { kind: 'visit', service: 'tele' },
  'dbg.warp.17': { kind: 'warp', screen: 17 },
  'dbg.warp.1': { kind: 'warp', screen: 1 },
  'dbg.control': { kind: 'controlRoom' },
};
/** letters typed at these waits would be words: never sent */
function mm2Forbidden(v: Mm2View, a: MmAction): boolean {
  if (v.mode === 'control') return !/^ctl\.key\.(Enter|NumpadEnter|Escape|Backspace|Space)$/.test(a.id);
  if (v.mode === 'event' && v.event?.need === 'line') return /Key[A-Z]$|Digit\d$/.test(a.id);
  return false;
}
export class Mm2Driver implements Driver<Mm2State> {
  title = 'mm2' as const;
  starts = ['middlegate', 'front', 'screen17', 'screen1'];
  world: Mm2World;
  rem: Mm2Remaster | null;
  exe: Mm2Exe;
  constructor(world: Mm2World, rem: Mm2Remaster | null = null) { this.world = world; this.rem = rem; this.exe = new Mm2Exe(world.exe!); }
  adapter(c: Ctx<Mm2State>): Mm2Classic { const a = this.rem && c.ui === this.rem.pres.adapter.ui ? this.rem.pres.adapter : new Mm2Classic(); a.ui = c.ui as Mm2Classic['ui']; return a; }
  start(seed: number, label: string, own = false): Ctx<Mm2State> {
    const o = label === 'front' ? { front: true } : label.startsWith('screen') ? { screen: Number(label.slice(6)) } : {};
    const st = Mm2Engine.newGame(this.world, seed, o) as Mm2State;
    const shared = this.rem && !own;
    const ui = shared ? this.rem!.pres.adapter.ui : new Mm2Classic().ui;
    if (shared && this.rem) { const fresh = new Mm2Classic().ui; Object.assign(ui, fresh); this.rem.plan.clear(); }
    return { st, ui, seed, label };
  }
  actions(c: Ctx<Mm2State>): MmAction[] {
    const v = Mm2Engine.view(c.st);
    const out = this.adapter(c).actions(v).filter(a => !mm2Forbidden(v, a));
    if (v.mode === 'explore' && !v.gameOver) for (const id of Object.keys(DBG2)) out.push({ id, cmd: DBG2[id], keys: [], label: id });
    if (v.mode === 'control') out.push({ id: 'dbg.ctlwait', cmd: { kind: 'ctlWait', polls: 200 }, keys: [], label: 'clock' });
    return out;
  }
  apply(c: Ctx<Mm2State>, id: string) {
    if (id in DBG2) return Mm2Engine.view(c.st).mode === 'explore' ? DBG2[id] : null;
    if (id === 'dbg.ctlwait') return c.st.mode === 'control' ? { kind: 'ctlWait', polls: 200 } : null;
    return this.adapter(c).apply(Mm2Engine.view(c.st), id);
  }
  step(c: Ctx<Mm2State>, cmd: unknown) { Mm2Engine.step(c.st, [cmd as Mm2Cmd]); }
  sig(c: Ctx<Mm2State>): string {
    const v = Mm2Engine.view(c.st) as unknown as Record<string, unknown>;
    const o: Record<string, unknown> = { ...v, tick: 0, messages: null };
    const strip = (k: string, f: string[]) => { if (o[k]) { const x = { ...(o[k] as Record<string, unknown>) }; for (const q of f) delete x[q]; o[k] = x; } };
    strip('battle', ['keys', 'keyLog']); strip('command', ['keys']); strip('front', ['keys']); strip('control', ['keys', 'time']);
    // a front-end screen's view is only its name: its picture (the routine replayed onto the text screen) tells a key that did something from one it ignored
    const fe = c.st.mode === 'front' ? fnv(JSON.stringify(frontScreen(c.st, this.exe).scr.cells.map(r => r.map(q => (q ? q.ch : 0))))) : '';
    return fnv(JSON.stringify(o)) + fnv(JSON.stringify(c.ui)) + fe;
  }
  engineSig(c: Ctx<Mm2State>): string {
    const v = Mm2Engine.view(c.st) as unknown as Record<string, unknown>;
    const o: Record<string, unknown> = { ...v, tick: 0, messages: null };
    const strip = (k: string, f: string[]) => { if (o[k]) { const x = { ...(o[k] as Record<string, unknown>) }; for (const q of f) delete x[q]; o[k] = x; } };
    strip('battle', ['keys', 'keyLog']); strip('command', ['keys']); strip('front', ['keys']); strip('control', ['keys', 'time']);
    const fe = c.st.mode === 'front' ? fnv(JSON.stringify(frontScreen(c.st, this.exe).scr.cells.map(r => r.map(q => (q ? q.ch : 0))))) : '';
    // the control room's picture (its routine replayed: a typed character shows on its line)
    let cr = '';
    if (c.st.mode === 'control') { const scr = new TextScreen(); controlPicture(c.st, scr as unknown as BcTty, exeText(this.exe)); cr = fnv(JSON.stringify(scr.cells.map(r => r.map(q => (q ? q.ch : 0))))); }
    return fnv(JSON.stringify(o)) + fe + cr;
  }
  clicks(c: Ctx<Mm2State>): string[][] | null {
    const rem = this.rem;
    if (!rem || c.ui !== rem.pres.adapter.ui) return null;
    const out: string[][] = [];
    for (const r of rem.compose(c.st).regions) {
      if (r.id.startsWith('action:')) out.push([r.id.slice(7)]);
      else if (r.id.startsWith('seq:')) out.push(r.id.slice(4).split('|'));
      else if (r.id.startsWith('plan:')) { const p = parsePlan(r.id); if (p?.length) out.push([p[0].id]); }
    }
    return out;
  }
  copy(c: Ctx<Mm2State>): Ctx<Mm2State> { return { st: Mm2Engine.restore(this.world, Mm2Engine.save(c.st)), ui: structuredClone(c.ui), seed: c.seed, label: c.label }; }
  save(c: Ctx<Mm2State>) { return Mm2Engine.save(c.st); }
  restore(c: Ctx<Mm2State>, b: Uint8Array): Ctx<Mm2State> { return { st: Mm2Engine.restore(this.world, b), ui: structuredClone(c.ui), seed: c.seed, label: c.label }; }
  mode(c: Ctx<Mm2State>) {
    const v = Mm2Engine.view(c.st);
    return v.gameOver ? 'over' : v.mode === 'service' ? `service:${v.service?.name}:${v.service?.need ?? ''}` : v.mode === 'event' ? `event:${v.event?.need ?? ''}` : v.mode === 'command' ? `command:${v.command?.name}` : v.mode;
  }
  /** the control room's typed word (game-rules 22.1): only letters lead on, which the fuzzer never types: the episode ends there (after its mouse check) */
  terminal(c: Ctx<Mm2State>) { return c.st.mode === 'control' && c.st.ctl?.phase === 'word'; }
  weight(c: Ctx<Mm2State>, a: MmAction): number {
    if (/^(move|turn)\./.test(a.id)) return 6;
    if (a.id === 'dbg.encounter') return 0.7;
    if (a.id.startsWith('dbg.visit.')) return 0.25;
    if (a.id.startsWith('dbg.warp.')) return 0.1;
    if (a.id === 'dbg.control') return 0.05;
    if (a.id === 'dbg.ctlwait') return 3;
    if (/Escape$|\.esc$|back$/.test(a.id)) return c.st.mode === 'command' ? 10 : 2;
    if (c.st.mode === 'explore' && a.id.startsWith('cmd.')) return 0.5;
    return 1;
  }
  regions(c: Ctx<Mm2State>): string[] {
    const rem = this.rem;
    if (!rem || c.ui !== rem.pres.adapter.ui) return [];
    const bad: string[] = [];
    const s = rem.compose(c.st), acts = rem.actions(c.st);
    for (const r of s.regions) {
      if (r.id.startsWith('action:')) {
        const a = actionById(acts, r.id.slice(7));
        if (!a) { bad.push(`${r.id} not listed`); continue; }
        if (rem.regionOut(r.id, acts).send.join() !== r.id.slice(7)) bad.push(`${r.id} sends ${rem.regionOut(r.id, acts).send.join()}`);
        if (a.keys.length && JSON.stringify(rem.pres.keyAction(c.st, a.keys[0])?.cmd ?? null) !== JSON.stringify(a.cmd)) bad.push(`${r.id}: key ${a.keys[0]} sends another command`);
      } else if (r.id.startsWith('seq:')) {
        for (const id of r.id.slice(4).split('|')) if (!actionById(acts, id)) bad.push(`${r.id}: ${id} not listed`);
      } else if (r.id.startsWith('plan:')) {
        const steps = parsePlan(r.id);
        if (!steps) { bad.push(`${r.id} unparsed`); continue; }
        for (const q of steps) if (!actionById(acts, q.id)) bad.push(`${r.id}: ${q.id} not listed`);
        if (sheetSite(c.st) !== steps[0].site) bad.push(`${r.id}: the routine waits at ${sheetSite(c.st)}`);
      } else if (!/^(ui|drop):/.test(r.id)) bad.push(`${r.id}: unknown region kind`);
      else if (r.id !== 'ui:toggle' && r.id !== 'ui:frame' && rem.regionOut(r.id, acts).send.length) bad.push(`${r.id} sends`);
    }
    return bad;
  }
}

// ---- MM1 ------------------------------------------------------------------------------------------------------------------------------------------------------------
interface Mm1Ui { ui: Mm1Classic['ui']; commands: Mm1Classic['commands'] }
export class Mm1Driver implements Driver<Mm1State> {
  title = 'mm1' as const;
  starts = ['town1', 'town2', 'town3', 'town4', 'town5', 'menu', 'title', 'inn1', 'screen5', 'screen20', 'screen40'];
  world: Mm1World;
  rem: Mm1Remaster | null;
  constructor(world: Mm1World, rem: Mm1Remaster | null = null) { this.world = world; this.rem = rem; }
  private adapter(c: Ctx<Mm1State>): Mm1Classic {
    const u = c.ui as Mm1Ui;
    const a = this.rem && u.ui === this.rem.pres.adapter.ui ? this.rem.pres.adapter : new Mm1Classic();
    a.ui = u.ui;
    if (!u.commands.length) u.commands = commandRows(x => c.st.mem.r8(x), x => c.st.mem.r16(x), u.ui.selected);
    a.commands = u.commands;
    return a;
  }
  private demon(st: Mm1State) { return /^demon/i.test(this.world.files.slugs[st.screen] ?? ''); }
  start(seed: number, label: string, own = false): Ctx<Mm1State> {
    const o = label.startsWith('town') ? { town: Number(label.slice(4)) } : label === 'menu' ? { menu: true } : label === 'title' ? { menu: true, title: true } : label.startsWith('inn') ? { inn: true, town: Number(label.slice(3)) }
      : { screen: Number(label.slice(6)) };
    const st = Mm1Engine.newGame(this.world, seed, o);
    const shared = this.rem && !own;
    const ui: Mm1Ui = shared ? { ui: this.rem!.pres.adapter.ui, commands: [] } : { ui: { selected: 0 }, commands: [] };
    if (shared && this.rem) { ui.ui.selected = 0; this.rem.pres.adapter.commands = []; this.rem.pres.skip(); }
    return { st, ui, seed, label };
  }
  actions(c: Ctx<Mm1State>): MmAction[] {
    const v = Mm1Engine.view(c.st);
    const demon = this.demon(c.st) && v.mode === 'event';
    return this.adapter(c).actions(v).filter(a => !(demon && /^key\.[A-Z]$/.test(a.id)) && !(demon && /^cmd\./.test(a.id)));
  }
  apply(c: Ctx<Mm1State>, id: string) { return this.adapter(c).apply(Mm1Engine.view(c.st), id); }
  step(c: Ctx<Mm1State>, cmd: unknown) { Mm1Engine.step(c.st, [cmd as Mm1Cmd]); if (this.rem) this.rem.pres.skip(); }
  sig(c: Ctx<Mm1State>): string {
    return this.engineSig(c) + fnv(JSON.stringify((c.ui as Mm1Ui).ui));
  }
  engineSig(c: Ctx<Mm1State>): string {
    const v = Mm1Engine.view(c.st);
    const p = c.st.video.planes;
    return fnv(JSON.stringify({ ...v, lines: null, waitAt: c.st.event?.waitAt ?? c.st.waitAt ?? null, paused: c.st.event?.paused ?? null })) + fnv(p[0]) + fnv(p[1]) + fnv(p[2]) + fnv(p[3]);
  }
  clicks(c: Ctx<Mm1State>): string[][] | null {
    const rem = this.rem;
    if (!rem || (c.ui as Mm1Ui).ui !== rem.pres.adapter.ui) return null;
    const out: string[][] = [];
    for (const r of rem.compose(c.st).regions) {
      if (r.id.startsWith('action:')) out.push([r.id.slice(7)]);
      else if (r.id.startsWith('seq:')) out.push(r.id.slice(4).split('|'));
    }
    return out;
  }
  copy(c: Ctx<Mm1State>): Ctx<Mm1State> { const u = c.ui as Mm1Ui; return { st: Mm1Engine.restore(this.world, Mm1Engine.save(c.st)), ui: { ui: { ...u.ui }, commands: u.commands }, seed: c.seed, label: c.label }; }
  save(c: Ctx<Mm1State>) { return Mm1Engine.save(c.st); }
  restore(c: Ctx<Mm1State>, b: Uint8Array): Ctx<Mm1State> { const u = c.ui as Mm1Ui; return { st: Mm1Engine.restore(this.world, b), ui: { ui: { ...u.ui }, commands: u.commands }, seed: c.seed, label: c.label }; }
  mode(c: Ctx<Mm1State>) { const v = Mm1Engine.view(c.st); return v.mode === 'event' ? `event:${v.kind}` : v.mode === 'battle' ? `battle:${v.site ?? ''}` : v.mode; }
  terminal(c: Ctx<Mm1State>) { return c.st.mode === 'over'; }
  weight(c: Ctx<Mm1State>, a: MmAction): number {
    if (/^(move|turn)\./.test(a.id)) return c.st.mode === 'explore' ? 6 : 1;
    if (a.id === 'debug.encounter') return 0.6;
    if (a.id === 'debug.inn') return 0.15;
    if (a.id === 'key.Esc') return c.st.mode === 'event' ? 8 : 2;
    if (a.id === 'key.Enter') return 2;
    if (c.st.mode === 'explore' && /^key\./.test(a.id)) return 0.15;
    return 1;
  }
  regions(c: Ctx<Mm1State>): string[] {
    const rem = this.rem;
    if (!rem || (c.ui as Mm1Ui).ui !== rem.pres.adapter.ui) return [];
    const bad: string[] = [];
    const s = rem.compose(c.st), acts = rem.actions(c.st);
    for (const r of s.regions) {
      if (r.id.startsWith('action:')) {
        const a = actionById(acts, r.id.slice(7));
        if (!a) { bad.push(`${r.id} not listed`); continue; }
        if (rem.regionOut(r.id, acts).send.join() !== r.id.slice(7)) bad.push(`${r.id} sends ${rem.regionOut(r.id, acts).send.join()}`);
        if (a.keys.length && JSON.stringify(rem.pres.keyAction(c.st, a.keys[0])?.cmd ?? null) !== JSON.stringify(a.cmd)) bad.push(`${r.id}: key ${a.keys[0]} sends another command`);
      } else if (r.id.startsWith('seq:')) {
        for (const id of r.id.slice(4).split('|')) if (!actionById(acts, id)) bad.push(`${r.id}: ${id} not listed`);
      } else if (!/^(ui|drop):/.test(r.id)) bad.push(`${r.id}: unknown region kind`);
      else if (r.id !== 'ui:toggle' && r.id !== 'ui:skip' && rem.regionOut(r.id, acts).send.length) bad.push(`${r.id} sends`);
    }
    return bad;
  }
}

// ---- the loop ---------------------------------------------------------------------------------------------------------------------------------------------------------
function pick(r: () => number, acts: MmAction[], w: (a: MmAction) => number): MmAction {
  const ws = acts.map(w), tot = ws.reduce((s, x) => s + x, 0);
  let x = r() * tot;
  for (let i = 0; i < acts.length; i++) { x -= ws[i]; if (x <= 0) return acts[i]; }
  return acts[acts.length - 1];
}
/** run one action id: true when it was listed */
function act<S>(d: Driver<S>, c: Ctx<S>, id: string): boolean {
  if (!actionById(d.actions(c), id)) return false;
  const cmd = d.apply(c, id);
  if (cmd) d.step(c, cmd);
  return true;
}
/** the probe: does any listed action change the state or the wait? (each on a copy) */
export function stuckProbe<S>(d: Driver<S>, c: Ctx<S>, cap = 90): { stuck: boolean; tried: number } {
  const s0 = d.sig(c), acts = d.actions(c).slice(0, cap);
  if (!acts.length) return { stuck: true, tried: 0 };
  for (const a of acts) {
    const k = d.copy(c);
    try { const cmd = d.apply(k, a.id); if (cmd) d.step(k, cmd); } catch { return { stuck: false, tried: 0 }; }
    if (d.sig(k) !== s0) return { stuck: false, tried: acts.length };
  }
  return { stuck: true, tried: acts.length };
}
/** mouse-only reachability: does a clickable region of the remaster screen lead out of the wait (its actions on a copy change the engine's state or picture)?
 * null = no remaster drives this context. `regions` = the clickable regions with actions; `out` = the first one that leads out */
export function mouseCheck<S>(d: Driver<S>, c: Ctx<S>): { regions: number; out: string | null } | null {
  const list = d.clicks?.(c);
  if (!list) return null;
  const es = (x: Ctx<S>) => (d.engineSig ? d.engineSig(x) : d.sig(x));
  const s0 = es(c), tried = new Set<string>();
  for (const ids of list) {
    const key = ids.join('|');
    if (tried.has(key)) continue;
    tried.add(key);
    const k = d.copy(c);
    // straight through the adapter (a region is a listed action; the fuzzer's own no-letters rule is for its random walk: one key on a copy types no word)
    try { for (const id of ids) { const cmd = d.apply(k, id); if (cmd) d.step(k, cmd); } } catch { return { regions: list.length, out: key }; }   // an exception is a way out too (reported by the main loop)
    if (es(k) !== s0) return { regions: list.length, out: key };
  }
  return { regions: list.length, out: null };
}

/** save / load: the same bytes, the same view, the same bytes after the next action */
export function saveLoadCheck<S>(d: Driver<S>, c: Ctx<S>, next: string | null): string | null {
  const b1 = d.save(c), k = d.restore(c, b1), b2 = d.save(k);
  if (!same(b1, b2)) return 'restore(save) saves other bytes';
  if (d.sig(k) !== d.sig(c)) return 'restore(save) shows another view';
  if (next) {
    const a = d.copy(c);   // the live context must not move: play the action on two copies, one made through save / load
    const k2 = d.restore(c, b1);
    act(d, a, next); act(d, k2, next);
    if (!same(d.save(a), d.save(k2))) return `after ${next}: the restored game saves other bytes`;
  }
  return null;
}

/** replay a repro: the start, then the action ids (unlisted ones skipped); returns the context, or the exception */
export function replay<S>(d: Driver<S>, seed: number, start: string, ids: string[]): { c: Ctx<S> | null; error: string | null } {
  const c = d.start(seed, start, true);
  try { for (const id of ids) act(d, c, id); } catch (e) { return { c: null, error: String(e).slice(0, 200) }; }
  return { c, error: null };
}
function holds<S>(d: Driver<S>, f: Finding, ids: string[]): boolean {
  const r = replay(d, f.seed, f.start, ids);
  if (f.kind === 'exception') return r.error !== null && r.error === f.detail;
  if (!r.c) return false;
  if (f.kind === 'stuck') return d.mode(r.c) === f.mode && stuckProbe(d, r.c).stuck;
  if (f.kind === 'saveload') return saveLoadCheck(d, r.c, null) !== null;
  if (f.kind === 'mouse') return false;   // needs the remaster's shared context: not shrunk
  return (d.regions?.(r.c) ?? []).join(';') === f.detail;
}
/** delta-debugging over the action list, bounded */
export function minimize<S>(d: Driver<S>, f: Finding, budget = 40): string[] {
  let ids = f.actions, n = 2, used = 0;
  while (ids.length >= 2 && used < budget) {
    const size = Math.ceil(ids.length / n);
    let cut = false;
    for (let i = 0; i < ids.length && used < budget; i += size) {
      const cand = [...ids.slice(0, i), ...ids.slice(i + size)];
      used++;
      if (holds(d, f, cand)) { ids = cand; n = Math.max(n - 1, 2); cut = true; break; }
    }
    if (!cut) { if (n >= ids.length) break; n = Math.min(ids.length, n * 2); }
  }
  return ids;
}

export function fuzz<S>(d: Driver<S>, o: FuzzOpts): FuzzResult {
  const r = rng(o.seed), episode = o.episode ?? 300, saveEvery = o.saveEvery ?? 23, regionEvery = o.regionEvery ?? 17, idle = o.idle ?? 10, mouseEvery = o.mouseEvery ?? 0;
  const mouse: MouseTally = { checked: 0, dead: 0, byMode: {} };
  const findings: Finding[] = [], keys = new Set<string>(), modes: Record<string, number> = {};
  let steps = 0, episodes = 0;
  const report = (c: Ctx<S>, kind: FindingKind, trail: string[], detail: string) => {
    const f: Finding = { title: d.title, kind, seed: c.seed, start: c.label, actions: [...trail], mode: d.mode(c), detail };
    const key = `${kind}|${f.mode}|${detail.replace(/\d+/g, '#').slice(0, 80)}`;
    if (keys.has(key)) return;
    keys.add(key);
    if (o.minimize && kind !== 'mouse') f.actions = minimize(d, f);
    findings.push(f);
    o.log?.(`[${d.title}] ${kind} at ${f.mode}: ${detail} (seed ${f.seed}, ${f.start}, ${f.actions.length} actions)`);
  };
  while (steps < o.steps) {
    const seed = Math.floor(r() * 0x7fffffff) || 1, label = d.starts[Math.floor(r() * d.starts.length)];
    let c: Ctx<S>;
    try { c = d.start(seed, label); } catch (e) { findings.push({ title: d.title, kind: 'exception', seed, start: label, actions: [], mode: 'start', detail: String(e).slice(0, 200) }); steps++; continue; }
    episodes++;
    const trail: string[] = [];
    let quiet = 0, last = d.sig(c);
    for (let i = 0; i < episode && steps < o.steps; i++, steps++) {
      const m = d.mode(c);
      const mouseNow = mouseEvery > 0 && (steps % mouseEvery === 0 || d.terminal(c));
      if (mouseNow) {
        try {
          const q = mouseCheck(d, c);
          if (q) {
            const t = (mouse.byMode[m] ??= [0, 0]);
            mouse.checked++; t[0]++;
            if (!q.out) { mouse.dead++; t[1]++; report(c, 'mouse', trail, `no clickable region of ${q.regions} leads out`); }
          }
        } catch (e) { report(c, 'exception', trail, `mouse check: ${String(e).slice(0, 160)}`); }
      }
      if (d.terminal(c)) break;
      modes[m] = (modes[m] ?? 0) + 1;
      const acts = d.actions(c);
      if (!acts.length) { report(c, 'stuck', trail, 'no listed action'); break; }
      const a = pick(r, acts, x => d.weight(c, x));
      if (saveEvery && steps % saveEvery === 0) {
        try { const bad = saveLoadCheck(d, c, a.id); if (bad) report(c, 'saveload', trail, bad); } catch (e) { report(c, 'exception', trail, `save/load: ${String(e).slice(0, 160)}`); }
      }
      if (regionEvery && steps % regionEvery === 0 && d.regions) {
        try { const bad = d.regions(c); if (bad.length) report(c, 'region', trail, bad.join(';')); } catch (e) { report(c, 'exception', trail, `remaster: ${String(e).slice(0, 160)}`); }
      }
      trail.push(a.id);
      o.trace?.(c.seed, c.label, trail);
      const t0 = Date.now();
      try { const cmd = d.apply(c, a.id); if (cmd) d.step(c, cmd); }
      catch (e) { report(c, 'exception', trail, String(e).slice(0, 200)); break; }
      const dt = Date.now() - t0;
      if (o.slowMs && dt > o.slowMs) o.log?.(`[${d.title}] slow action ${a.id} ${dt} ms at ${d.mode(c)} (seed ${c.seed}, ${c.label}, ${trail.length} actions)`);
      if (steps % 250 === 0) o.log?.(`[${d.title}] step ${steps} ${d.mode(c)}`);
      const s = d.sig(c);
      if (s === last) quiet++; else { quiet = 0; last = s; }
      if (quiet >= idle) {
        quiet = 0;
        const p = stuckProbe(d, c);
        if (p.stuck) { report(c, 'stuck', trail, `no action of ${p.tried} changes the state`); break; }
      }
    }
  }
  return { steps, episodes, findings, modes, ...(mouseEvery ? { mouse } : {}) };
}

// ---- set-up --------------------------------------------------------------------------------------------------------------------------------------------------------
export const haveData = { mm2: () => haveMm2(), mm1: () => haveMm1() };
export async function mm2Driver(remaster = true): Promise<Mm2Driver> {
  const world = Mm2Engine.load(mm2Files(), 'amiga') as Mm2World;
  if (!remaster || !existsSync(resolve(MM2_DIR, 'fonts/mm2/8'))) return new Mm2Driver(world);
  const fetchDisk: FetchData = async n => { const p = resolve(MM2_DIR, n); return existsSync(p) ? new Uint8Array(readFileSync(p)) : null; };
  return new Mm2Driver(world, new Mm2Remaster(new Mm2Presenter(await loadAssets(fetchDisk))));
}
export function mm1Driver(remaster = true): Mm1Driver {
  const world = Mm1Engine.load(mm1Files(), 'dosega') as Mm1World;
  if (!remaster) return new Mm1Driver(world);
  const pres = new Mm1Presenter(); pres.msPerUnit = 0;
  return new Mm1Driver(world, new Mm1Remaster(pres));
}

async function main() {
  const a = process.argv.slice(2);
  const arg = (k: string, dflt: number) => { const i = a.indexOf(k); return i >= 0 ? Number(a[i + 1]) : dflt; };
  const which = a.find(x => /^(mm1|mm2|both)$/.test(x)) ?? 'both';
  const ti = a.indexOf('--trace'), tf = ti >= 0 ? a[ti + 1] : null;
  const o: FuzzOpts = { seed: arg('--seed', 1), steps: arg('--steps', 2000), episode: arg('--episode', 300), minimize: a.includes('--minimize'), log: s => console.log(s), slowMs: 3000,
    mouseEvery: a.includes('--mouse') ? arg('--mouse-every', 3) : 0,
    ...(tf ? { trace: (seed: number, start: string, trail: string[]) => writeFileSync(tf, JSON.stringify({ seed, start, trail })) } : {}) };
  const out: FuzzResult[] = [];
  if ((which === 'mm2' || which === 'both') && haveData.mm2()) { const t = Date.now(); const r = fuzz(await mm2Driver(), o); out.push(r); console.log(`mm2: ${r.steps} steps, ${r.episodes} episodes, ${r.findings.length} findings, ${((Date.now() - t) / 1000).toFixed(1)} s`, r.modes); }
  if ((which === 'mm1' || which === 'both') && haveData.mm1()) { const t = Date.now(); const r = fuzz(mm1Driver(), o); out.push(r); console.log(`mm1: ${r.steps} steps, ${r.episodes} episodes, ${r.findings.length} findings, ${((Date.now() - t) / 1000).toFixed(1)} s`, r.modes); }
  for (const r of out) if (r.mouse) console.log(`mouse-only: ${r.mouse.checked} waits checked, ${r.mouse.dead} with no way out`, JSON.stringify(r.mouse.byMode));
  for (const r of out) for (const f of r.findings) console.log(JSON.stringify(f));
}
if (process.argv[1] && /fuzz\.ts$/.test(process.argv[1])) void main();
