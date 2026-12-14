/**
 * The NPC meeting module, round 1 (game-rules section 22, pass 17): tools/wizardry6/npc.ts against the game under Unicorn (oracle/npc.py).
 *  - npc-setup-vectors.json: LAB_1811 / LAB_1A1F's first writes, LAB_1A13 and LAB_1A0D (stock roll, list, item cache) with synthetic
 *    section 5 / 7 / 1 records and a synthetic stackable-kind table (A4-31716, overwritten in the harness and stored in the vector).
 *  - npc-loop-vectors.json: the meeting loop LAB_19EB with the menu, the member pick and the script processor answered from a script.
 * Compared: every byte written, the logged calls in order, the generator. Null controls perturb the port.
 * Full sets: W6_NPC_SETUP=<file> / W6_NPC_LOOP=<file>.
 */
import { describe, expect, it } from 'vitest';
import type { Effect } from '../combat.ts';
import { npcSetup, npcMeeting, type NpcInput, type NpcWait, type MeetingIO } from '../npc.ts';
import { loadVectors, mismatches } from './vec-util.ts';

const S = loadVectors('W6_NPC_SETUP', 'npc-setup-vectors.json');
const L = loadVectors('W6_NPC_LOOP', 'npc-loop-vectors.json');
const same = (v: any, r: any) => JSON.stringify(r.fx) === JSON.stringify(v.effects);
const STACK = -31716;
/** a foot address in the initialised DATA hunk that is not the synthetic table the harness wrote */
const retailRead = (v: any) => Object.keys(v.foot).some((a) => {
  const d = Number(a) - v.a4;
  return d >= -32766 && d < -30374 && !(d >= STACK && d < STACK + 256);
});

function setupRun(v: any, m: any, rng: any, perturb = 0): Effect[] {
  const fx: Effect[] = [];
  const allocs = [...v.allocs];
  const sec = (s: number, i: number) => Uint8Array.from(Buffer.from(v.sections[`${s}:${i}`] ?? '', 'hex'));
  const c = { m, a4: v.a4, random: (n: number) => (perturb === 1 ? rng.random(n + 1) : rng.random(n)) };
  if (perturb === 2) m.w16(v.a4 - 15102, m.u16(v.a4 - 15102) ^ 1);
  npcSetup(c, { read: sec, alloc: () => allocs.shift() }, fx);
  return fx;
}

function loopRun(v: any, m: any, rng: any, perturb = 0): Effect[] {
  const fx: Effect[] = [];
  const menu = [...v.menu], picks = [...v.picks], scripts = [...v.scripts];
  /** Scripted (combat6.py): one per call, then the last */
  const next = (q: number[]) => (q.length > 1 ? q.shift()! : q[0]!);
  const io: MeetingIO = {
    // eslint-disable-next-line require-yield
    *menu(): Generator<NpcWait, number, NpcInput> { return next(menu); },
    // eslint-disable-next-line require-yield
    *pick(): Generator<NpcWait, number, NpcInput> { const p = next(picks); return perturb === 2 ? p ^ 1 : p; },
    script: () => next(scripts),
  };
  const c = { m, a4: v.a4, random: (n: number) => (perturb === 1 ? rng.random(n === 4 ? 3 : n) : rng.random(n)) };
  const g = npcMeeting(c, io, fx);
  for (let r = g.next(); !r.done; r = g.next({ tick: true })) { /* the footprint family never waits */ }
  return fx;
}

describe.skipIf(S.length === 0)('NPC set-up LAB_1A13 + LAB_1A0D', () => {
  it('matches the game: writes, section reads, generator', () => {
    expect(mismatches(S, (v, m, r) => setupRun(v, m, r), undefined, same)).toBe(0);
  }, 120_000);
  it('null controls: the generator, the NPC index', () => {
    expect(mismatches(S, (v, m, r) => setupRun(v, m, r, 1), undefined, same)).toBeGreaterThan(0);
    expect(mismatches(S, (v, m, r) => setupRun(v, m, r, 2), undefined, same)).toBeGreaterThan(0);
  }, 120_000);
  it('covers a stock roll, an empty stock, a stackable item price', () => {
    expect(S.some((v) => v.effects.some((e: any) => e[0] === 'read' && e[1].startsWith('0007')))).toBe(true);
    expect(S.some((v) => !v.effects.some((e: any) => e[0] === 'read' && e[1].startsWith('0007')))).toBe(true);
    expect(S.some((v) => v.effects.filter((e: any) => e[0] === 'read' && e[1].startsWith('0001')).length > 3)).toBe(true);
  });
  it('vectors hold no byte of the initialised DATA hunk (bar the synthetic table)', () => {
    expect(S.filter(retailRead).length).toBe(0);
    for (const v of S) for (const [a, b] of Object.entries<number>(v.foot)) {
      const d = Number(a) - v.a4;
      if (d >= STACK && d < STACK + 256) expect(b).toBe(parseInt(v.stackTable.slice(2 * (d - STACK), 2 * (d - STACK) + 2), 16));
    }
  });
});

describe.skipIf(L.length === 0)('NPC meeting loop LAB_19EB', () => {
  it('matches the game: writes, calls in order, generator', () => {
    expect(mismatches(L, (v, m, r) => loopRun(v, m, r), undefined, same)).toBe(0);
  }, 120_000);
  it('null controls: the reaction roll, the member pick', () => {
    expect(mismatches(L, (v, m, r) => loopRun(v, m, r, 1), undefined, same)).toBeGreaterThan(0);
    expect(mismatches(L, (v, m, r) => loopRun(v, m, r, 2), undefined, same)).toBeGreaterThan(0);
  }, 120_000);
  it('covers every action, both exits and a script exit', () => {
    const names = new Set(L.flatMap((v) => v.effects.map((e: any) => e[0])));
    for (const n of ['jt-32166', 'LAB_19C9', 'LAB_1975', 'LAB_1972', 'LAB_19D5', 'LAB_19A0', 'LAB_17B4', 'LAB_1776', 'LAB_18A5']) expect(names.has(n), n).toBe(true);
    expect(L.some((v) => v.diff[v.a4 - 18610 + 1] === 10)).toBe(true);                                  // fight
    expect(L.some((v) => v.effects.some((e: any) => e[0] === 'LAB_18A5' && e[1].slice(4, 8) === '0007'))).toBe(true);
    expect(L.some((v) => !v.effects.some((e: any) => e[0] === 'LAB_18A5'))).toBe(true);                   // a script ended it
    expect(L.some((v) => Object.keys(v.diff).some((a) => { const d = (Number(a) - v.a4 + 17922) % 432; return d >= 20 && d < 24; }))).toBe(true);   // pool
  });
  it('vectors hold no byte of the initialised DATA hunk', () => {
    expect(L.filter(retailRead).length).toBe(0);
  });
});

// ---- the meeting's screen (npc-menu-vectors.json: synthetic fonts, portraits, text, key string; npc-menu-retail.json: hashes only) ----------
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { npcOpen, npcClose, gameMenu, gamePick } from '../npc.ts';
import { inputOf } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
type Ev = { k: number } | { c: [number, number] } | { p: number } | { s: number };
interface Env { files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined }

/** the member pick's waits met by the last runs (coverage only, not compared) */
const pickSeen: { mouse: number; ev: any }[] = [];
function screenRun(v: any, env: Env) {
  const msg = env.msg(v);
  const inp = inputOf(v, env.files, env.tables(v), msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries<number>(v.party[i].menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true);
  const np = v.party.length;
  m.w16(A4 - 15306, np);
  inp.party.forEach((p, i) => p.rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b)));
  Buffer.from(v.record, 'hex').forEach((b, k) => m.w8(A4 - 8958 + k, b));
  m.w16(A4 - 8816, v.npc); m.w16(A4 - 8808, v.bonus); m.w16(A4 - 8814, 0);
  const keys: number[] = v.keys ?? Array.from(msg(0x5dc) ?? '', (ch) => ch.charCodeAt(0));
  [...keys, 0].forEach((x, k) => m.w8(A4 - 7886 + k, x));
  m.w16(A4 - 10596, 0xffff); m.w16(A4 - 18598, v.mouse); m.w16(A4 - 18610, 5); m.w16(A4 - 18608, 5);
  const rng = new W6Rng(v.rng);
  const c = { m, a4: A4, random: (n: number) => rng.random(n) };
  const u = { s, ws, msg };
  const ev: Ev[] = v.events;
  let e = 0;
  const take = (k: string) => { const x = ev[e++] as any; if (!x || !(k in x)) throw new Error(`${k} wanted at event ${e - 1}`); return x[k]; };
  const name = npcOpen(u, m, A4);
  const waits: { pic: string; regions: number[][] }[] = [];
  const stand = function* (msgId: number): Generator<NpcWait, number, NpcInput> { const x: NpcInput = yield { kind: 'pick', msg: msgId, regions: [] }; return 'pick' in x ? x.pick : -1; };
  const g = npcMeeting(c, { menu: gameMenu(c, u), pick: v.pickReal ? gamePick(c, u) : stand, script: () => take('s'), ui: u }, []);
  for (let r = g.next(); !r.done;) {
    if (r.value.kind === 'pick' && !v.pickReal) { r = g.next({ pick: take('p') }); continue; }
    if (r.value.kind === 'pick') pickSeen.push({ mouse: v.mouse, ev: ev[e] });
    waits.push({ pic: sha(s.indices()), regions: r.value.regions });
    const x = ev[e++] as any;
    if (!x || !('k' in x || 'c' in x)) throw new Error(`input wanted at event ${e - 1}`);
    r = g.next('k' in x ? { key: x.k } : { click: x.c });
  }
  npcClose(u, name);
  const P = (i: number) => A4 - 17922 + 432 * i;
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s],
    state: [-18610, -18608, -8806, -15102].map((d) => m.u16(A4 + d)),
    att: Array.from({ length: np }, (_, i) => m.u8(P(i) + 360 + v.npc)), gold: Array.from({ length: np }, (_, i) => m.u32(P(i) + 20)),
  };
}
const screenRef = (v: any) => ({ events: v.events.length, waits: v.waits, final: v.final, rng_out: v.rng_out, state: v.state, att: v.att, gold: v.gold });
const screenSame = (v: any, env: Env) => { try { return JSON.stringify(screenRun(v, env)) === JSON.stringify(screenRef(v)); } catch { return false; } };
const screenDiff = (v: any, env: Env) => {
  try {
    const a = screenRun(v, env) as any, b = screenRef(v) as any;
    return Object.keys(b).find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) ?? null;
  } catch (x) { return String(x); }
};

const MF = existsSync(resolve(ORACLE, 'npc-menu-vectors.json')) ? JSON.parse(readFileSync(process.env.W6_NPC_MENU ?? resolve(ORACLE, 'npc-menu-vectors.json'), 'utf8')) : null;
describe.skipIf(!MF)('NPC meeting screen vs the game (synthetic)', () => {
  const files = MF ? Object.fromEntries(Object.entries<string>(MF.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {};
  const env: Env = { files, tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)] };
  it('every vector: picture and regions at each wait, the end state, generator', () => {
    const bad = MF.vectors.map((v: any, i: number) => (screenSame(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${screenDiff(MF.vectors[i], env)}`)).toEqual([]);
    expect(MF.vectors.length).toBeGreaterThanOrEqual(40);
  }, 120_000);
  it('coverage: both input modes, leave, fight, a script exit, a pool', () => {
    const V = MF.vectors;
    expect(V.some((v: any) => v.mouse === 1) && V.some((v: any) => v.mouse === 0)).toBe(true);
    expect(V.some((v: any) => v.state[0] === 10)).toBe(true);
    expect(V.some((v: any) => v.state[2] === 1)).toBe(true);
    expect(V.some((v: any) => v.events.some((x: any) => x.s === 1))).toBe(true);
  });
  it('null controls: the generator, a key, a click', () => {
    const v = MF.vectors.find((x: any) => x.state[0] === 10 && x.mouse === 0)!;
    const t1 = structuredClone(v); t1.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]];
    expect(screenSame(t1, env)).toBe(false);
    const t2 = structuredClone(v); const ki = t2.events.findIndex((x: any) => 'k' in x && x.k === v.keys[3]); t2.events[ki].k = v.keys[1];
    expect(screenSame(t2, env)).toBe(false);
    const w = MF.vectors.find((x: any) => x.mouse === 1 && x.events.some((y: any) => 'c' in y))!;
    const t3 = structuredClone(w); const ci = t3.events.findIndex((x: any) => 'c' in x); t3.events[ci].c = [319, 0];
    expect(screenSame(t3, env)).toBe(false);
  });
});

// pass 18: the member pick LAB_17D9 run as the game's code (npc.py menu --pick), the port memberPick answering from the same keys and clicks
const PF = existsSync(resolve(ORACLE, 'npc-pick-vectors.json')) ? JSON.parse(readFileSync(process.env.W6_NPC_PICK ?? resolve(ORACLE, 'npc-pick-vectors.json'), 'utf8')) : null;
describe.skipIf(!PF)('NPC member pick LAB_17D9 vs the game (synthetic)', () => {
  const files = PF ? Object.fromEntries(Object.entries<string>(PF.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {};
  const env: Env = { files, tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)] };
  it('every vector: picture and regions at each wait (the pick\'s included), the end state, generator', () => {
    pickSeen.length = 0;
    const bad = PF.vectors.map((v: any, i: number) => (screenSame(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${screenDiff(PF.vectors[i], env)}`)).toEqual([]);
    const keys = new Set(pickSeen.filter((p) => p.ev && 'k' in p.ev).map((p) => p.ev.k));
    expect(pickSeen.some((p) => p.mouse === 1) && pickSeen.some((p) => p.mouse === 0)).toBe(true);
    expect(pickSeen.some((p) => p.ev && 'c' in p.ev)).toBe(true);
    expect(keys.size).toBeGreaterThanOrEqual(3);
  }, 120_000);
  it('null control: a key at a pick wait', () => {
    pickSeen.length = 0;
    let changed = 0;
    for (const v of PF.vectors) {
      const t = structuredClone(v);
      const ki = t.events.findIndex((x: any) => 'k' in x);
      if (ki < 0) continue;
      t.events[ki].k = t.events[ki].k === 13 ? 27 : 13;
      if (!screenSame(t, env)) changed++;
    }
    expect(changed).toBeGreaterThan(0);
  });
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && existsSync(resolve(ORACLE, 'npc-menu-retail.json'));
describe.skipIf(!haveRetail)('NPC meeting screen vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = { files: rf, tables: () => tables, msg: () => (id: number) => msgs[String(id)] };
    for (const f of [process.env.W6_NPC_MENU_RETAIL ?? resolve(ORACLE, 'npc-menu-retail.json'), resolve(ORACLE, 'npc-pick-retail.json')]) {
      if (!existsSync(f)) continue;
      const R = JSON.parse(readFileSync(f, 'utf8'));
      const bad = R.vectors.map((v: any, i: number) => (screenSame(v, env) ? -1 : i)).filter((i: number) => i >= 0);
      expect(bad.map((i: number) => `${f.slice(-24)} ${i}:${screenDiff(R.vectors[i], env)}`)).toEqual([]);
    }
  });
});
