/**
 * The combat screen (game-rules section 17, pass 12): Bane's combat windows, group list, allies' shrink, teardown, picture slots, formation,
 * scene frames, entry animation and cel drawer run under the Unicorn harness (oracle/screen3.py) against tools/wizardry6/combat-screen.ts.
 *  - screen3-{win,scene,cel}-vectors.json: synthetic fonts, portraits, text, pictures and section-8 records (no retail bytes).
 *  - screen3-{win,scene,cel}-retail.json: the user's fonts, text, monNN.pic and scenario.dbs (hashes and numbers only; skipped without data/).
 * win: the display after a flush at every stage; scene: memory state after the slot picks, after the formation and at the end, plus the
 * drawing BitMap and generator at every present; cel: the drawing BitMap after each call.
 * Null controls: a name byte, the able count, a picture byte, a record byte, a generator word, a clip and the flags each change the result.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderPlayScreen } from '../screen.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import {
  D, SEC8_SIZE, SLOT_OFFSETS, W6PicBank, allyRestore, allyShrink, combatClose, combatOpen, drawCels, entryAnimation, frame, pickSlot, placeGroups,
  roundClose, roundOpen, type W6SceneCtx,
} from '../combat-screen.ts';
import { inputOf, type ScreenVector } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const hex = (m: Mem, a: number, n: number) => Array.from({ length: n }, (_, i) => m.u8(a + i).toString(16).padStart(2, '0')).join('');

interface Member { state: number; b16: number; b17: number; hp: number }
interface Group { count: number; flag: number; names: string[]; pic?: number; snd?: number; members: Member[] }
interface V3 extends ScreenVector {
  groups: Group[]; allies?: Group;
  open?: string; round?: string; shrunk?: string; restored?: string; ended?: string; closed?: string; able?: number[]; ableAllies?: number;
  bg: number; rows: number; slots: number[]; slotFlags: number[]; anim: number[]; f10840: number; rng: [number, number, number];
  entry: number | null; frames: number; toggle0: number; pick?: State; placed?: State; end?: State; log?: unknown[];
  load: [number, number][]; calls: { slot: number; x: number; y: number; c0: number; c1: number; flags: number; cels: number[] }[]; shas: string[];
}
interface State { [k: string]: unknown }
interface F3 { retail: boolean; kind: string; files?: Record<string, string>; pics?: Record<string, string>; sec8?: Record<string, string>; vectors: V3[] }
/** W6_SCREEN3_<KIND>[_RETAIL] point at a full set in oracle/generated/ */
const load = (n: string): F3 => {
  const env = 'W6_SCREEN3_' + n.replace(/^screen3-|\.json$/g, '').replace(/-vectors$/, '').replace(/-/g, '_').toUpperCase();
  return JSON.parse(readFileSync(process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n), 'utf8')) as F3;
};
const msgOf = (v: { msgs?: Record<string, string> }) => (id: number) => v.msgs?.[String(id)];
const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));

/** the group structs as the harness writes them (screen3.py write_groups / alloc_groups) */
function groupMem(v: V3): Mem {
  const m = new Mem({}, true);
  for (let g = 0; g < 7; g++) { m.w32(A4 + D.members + 4 * g, 0x400000 + g * 0x400); m.w32(A4 + D.records + 4 * g, 0x420000 + g * 0x400); }
  m.w16(A4 + D.groups, v.groups.length);
  const put = (k: number, gr: Group) => {
    const G = 0x400000 + k * 0x400, R = 0x420000 + k * 0x400;
    gr.names.forEach((s, i) => { for (let j = 0; j < 16; j++) m.w8(R + 16 * i + j, j < Math.min(15, s.length) ? s.charCodeAt(j) & 0xff : 0); });
    m.w8(R + 210, gr.snd ?? 0);
    m.w8(G + 410, 1); m.w8(G + 412, gr.flag); m.w8(G + 413, gr.count);
    gr.members.forEach((x, i) => { const a = G + 44 * i; m.w16(a + 2, x.hp); m.w8(a + 34, x.state); m.w8(a + 16, x.b16); m.w8(a + 17, x.b17); m.w8(a + 42, 0xff); });
  };
  v.groups.forEach((g, i) => put(i + 1, g));
  if (v.allies) put(6, v.allies);
  return m;
}

// ---- win ----------------------------------------------------------------------------------------------------------------------------------
function runWin(v: V3, files: Record<string, Uint8Array>, tables: number[], msg: (id: number) => string | undefined) {
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, tables, msg));
  const m = groupMem(v), out: Record<string, unknown> = {};
  const snap = (k: string) => { s.flush(); out[k] = sha(s.indices()); };
  const cw = combatOpen(s, ws); snap('open');
  roundOpen(s, ws, cw, m, A4, msg); snap('round');
  if (v.allies) { allyShrink(s, ws, cw, m, A4, msg); snap('shrunk'); allyRestore(s, ws, cw); snap('restored'); }
  roundClose(s, ws, cw); snap('ended');
  combatClose(s, ws, cw, m, A4); snap('closed');
  out['able'] = v.groups.map((_, i) => m.u8(0x400000 + (i + 1) * 0x400 + 414));
  if (v.allies) out['ableAllies'] = m.u8(0x400000 + 6 * 0x400 + 414);
  return out;
}
const winRef = (v: V3) => {
  const o: Record<string, unknown> = { open: v.open, round: v.round };
  if (v.allies) { o['shrunk'] = v.shrunk; o['restored'] = v.restored; }
  o['ended'] = v.ended; o['closed'] = v.closed; o['able'] = v.able;
  if (v.allies) o['ableAllies'] = v.ableAllies;
  return o;
};

// ---- scene --------------------------------------------------------------------------------------------------------------------------------
function background(seed: number): Uint8Array {
  const out = new Uint8Array(4 * 8000);
  for (let p = 0; p < 4; p++) for (let i = 0; i < 8000; i++) out[p * 8000 + i] = (i * 7 + p * 13 + seed * 31 + Math.floor(i / 40) * 3) & 0xff;
  return out;
}
interface Pool { pics: Map<number, Uint8Array>; sec8: Map<number, Uint8Array>; key: number[]; slide: number[] }

function sceneState(m: Mem, rng: W6Rng, n: number) {
  const A = (d: number, k: number) => hex(m, A4 + d, k);
  const G = (g: number) => 0x400000 + g * 0x400;
  return {
    grid: A(D.grid, 20), jx: A(D.jx, 10), jy: A(D.jy, 10), placed: A(D.placed, 20), anim: A(D.anim, 200),
    slots: A(D.slotPic, 10), slotFlags: A(D.slotUsed, 10), count: m.u16(A4 + D.count), phase: m.u16(A4 + D.phase),
    toggle: m.u16(A4 + D.toggle), entries: Array.from({ length: 12 }, (_, k) => hex(m, m.u32(A4 + D.scene + 4 * k), 24)),
    cells: Array.from({ length: n }, (_, g) => Array.from({ length: m.u8(G(g + 1) + 413) }, (_, i) => m.u8(G(g + 1) + 44 * i + 42))),
    slotOf: Array.from({ length: n }, (_, g) => m.u8(G(g + 1) + 411)), rng: [...rng.s],
  };
}

function runScene(v: V3, pool: Pool) {
  const m = groupMem(v), rng = new W6Rng(v.rng), log: unknown[] = [], draw = new Uint8Array(4 * 8000);
  for (let k = 0; k < 12; k++) { m.w32(A4 + D.scene + 4 * k, 0x480000 + 32 * k); m.w8(0x480000 + 32 * k + 20, 0xff); }
  v.slots.forEach((x, i) => m.w8(A4 + D.slotPic + i, x));
  v.slotFlags.forEach((x, i) => m.w8(A4 + D.slotUsed + i, i >= 4 && i < 7 ? 0 : x));
  v.anim.forEach((x, i) => m.w8(A4 + D.anim + i, x));
  for (let i = 0; i < 20; i++) { m.w8(A4 + D.grid + i, 0); m.w8(A4 + D.placed + i, 0); }
  for (let i = 0; i < 10; i++) { m.w8(A4 + D.jx + i, 0); m.w8(A4 + D.jy + i, 0); }
  m.w16(A4 + D.front, v.f10840); m.w16(A4 + D.entryMsg, 0); m.w16(A4 + D.rows, v.rows);
  m.w16(A4 + D.toggle, v.toggle0); m.w16(A4 + D.phase, 0); m.w16(A4 + D.count, 0);
  const key = v.tables ? v.tables.slice(0, 10) : pool.key, slide = v.tables ? v.tables.slice(10, 26) : pool.slide;
  key.forEach((x, i) => m.w8(A4 + D.keyBase + i, x)); slide.forEach((x, i) => m.w8(A4 + D.slide + i, x));
  const c: W6SceneCtx = {
    m, a4: A4, bank: new W6PicBank(), draw, io: {
      random: n => rng.random(n),
      redraw: () => { draw.set(background(v.bg)); m.w16(A4 + D.rows, v.rows); log.push(['redraw']); },
      present: () => log.push(['present', sha(draw), [...rng.s]]),
      sound: n => log.push(['sound', n]),
      wait: () => {},
      section8: p => pool.sec8.get(p) ?? new Uint8Array(SEC8_SIZE),
      picFile: p => pool.pics.get(p),
    },
  };
  v.groups.forEach((g, i) => m.w8(0x400000 + (i + 1) * 0x400 + 411, pickSlot(c, g.pic!) & 0xff));
  const pick = sceneState(m, rng, v.groups.length);
  placeGroups(c);
  const placed = sceneState(m, rng, v.groups.length);
  if (v.entry !== null) entryAnimation(c, v.entry);
  for (let k = 0; k < v.frames; k++) frame(c);
  return { pick, placed, log, end: sceneState(m, rng, v.groups.length) };
}

function runCel(v: V3, pool: Pool): string[] {
  const bank = new W6PicBank(), draw = background(v.bg);
  for (const [slot, p] of v.load) bank.buf.set(pool.pics.get(p)!.subarray(0, bank.buf.length - SLOT_OFFSETS[slot]!), SLOT_OFFSETS[slot]!);
  return v.calls.map(k => { drawCels(bank, k.slot, k.x, k.y, k.c0, k.c1, k.flags, k.cels, draw); return sha(draw); });
}

function synthPool(F: F3): Pool {
  return {
    pics: new Map(Object.entries(F.pics!).map(([k, x]) => [Number(k), b64(x)])),
    sec8: new Map(Object.entries(F.sec8!).map(([k, x]) => [Number(k), new Uint8Array(Buffer.from(x, 'hex'))])), key: [], slide: [],
  };
}
const filesOf = (F: F3) => Object.fromEntries(Object.entries(F.files!).map(([k, x]) => [k, b64(x)]));
const sceneRef = (v: V3) => ({ pick: v.pick, placed: v.placed, log: v.log, end: v.end });
/** retail sets keep the states as hashes of their JSON */
const hashed = (r: ReturnType<typeof runScene>) => ({ pick: sha(Buffer.from(JSON.stringify(r.pick))), placed: sha(Buffer.from(JSON.stringify(r.placed))), log: r.log, end: sha(Buffer.from(JSON.stringify(r.end))) });

describe('combat screen vs the game (synthetic)', () => {
  it('windows: open, group list, allies\' shrink and restore, round end, teardown', () => {
    const F = load('screen3-win-vectors.json'), files = filesOf(F);
    const bad = F.vectors.map((v, i) => (JSON.stringify(runWin(v, files, v.tables!, msgOf(v))) === JSON.stringify(winRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    expect(F.vectors.length).toBeGreaterThanOrEqual(40);
    expect(F.vectors.filter(v => v.allies).length).toBeGreaterThan(5);
    // null controls: a name byte and a member's state
    const v = F.vectors.find(x => x.groups[0]!.names.every(s => s.length > 1))!;
    const t = structuredClone(v); t.groups[0]!.names = t.groups[0]!.names.map(s => (s[0] === 'Q' ? 'R' : 'Q') + s.slice(1));
    expect(runWin(t, files, v.tables!, msgOf(t))['round']).not.toBe(v.round);
    const u = F.vectors.find(x => x.groups.some(g => g.members.some(mm => mm.state === 0 && !mm.b16 && !mm.b17)))!;
    const u2 = structuredClone(u); for (const g of u2.groups) for (const mm of g.members) mm.state = 3;
    expect(runWin(u2, files, u.tables!, msgOf(u))['round']).not.toBe(u.round);
  });

  it('scene: slot picks, formation, entry animation and frames', () => {
    const F = load('screen3-scene-vectors.json'), pool = synthPool(F);
    const bad = F.vectors.map((v, i) => (JSON.stringify(runScene(v, pool)) === JSON.stringify(sceneRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    expect(F.vectors.length).toBeGreaterThanOrEqual(40);
    // coverage: presents, sounds, the entry animation, both rows
    const kinds = new Set(F.vectors.flatMap(v => (v.log as [string][]).map(e => e[0])));
    expect([...kinds].sort()).toEqual(['present', 'redraw', 'sound']);
    expect(F.vectors.some(v => (v.placed!['grid'] as string).slice(20) !== '0'.repeat(20))).toBe(true);
    // null controls: the generator, a picture byte, a record byte
    const v = F.vectors.find(x => (x.log as [string][]).some(e => e[0] === 'present') && (x.end!['count'] as number) > 0)!;
    const r2 = structuredClone(v); r2.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]];
    expect(JSON.stringify(runScene(r2, pool))).not.toBe(JSON.stringify(sceneRef(v)));
    const p2: Pool = { ...pool, pics: new Map([...pool.pics].map(([k, f]) => [k, f.map((b, i) => (i >= 650 ? b ^ 0x5a : b))])) };
    expect(JSON.stringify(runScene(v, p2).log)).not.toBe(JSON.stringify(v.log));
    const s2: Pool = { ...pool, sec8: new Map([...pool.sec8].map(([k, r]) => [k, r.map((b, i) => (i >= 8 && i < 84 ? b ^ 0x07 : b))])) };
    expect(JSON.stringify(runScene(v, s2).log)).not.toBe(JSON.stringify(v.log));
  });

  it('cel drawer: compose, mirror, flip, clips, transparency, bottom clip', () => {
    const F = load('screen3-cel-vectors.json'), pool = synthPool(F);
    const bad = F.vectors.map((v, i) => (JSON.stringify(runCel(v, pool)) === JSON.stringify(v.shas) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    for (const fl of [0, 1, 2, 3]) expect(F.vectors.some(v => v.calls.some(k => k.flags === fl))).toBe(true);
    // null controls: the flags and the clip change the picture
    const v = F.vectors.find(x => x.calls[0]!.x > 40 && x.calls[0]!.y < 100)!;
    const t = structuredClone(v); t.calls[0]!.flags ^= 1;
    const t2 = structuredClone(v); t2.calls[0]!.c0 = t2.calls[0]!.x + 8; t2.calls[0]!.c1 = 320;
    const ref = runCel(v, pool)[0];
    expect(runCel(t, pool)[0] !== ref || runCel(t2, pool)[0] !== ref).toBe(true);
  });
});

// ---- the user's files ---------------------------------------------------------------------------------------------------------------------
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find(x => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const haveRetail = ['Bane', 'scenario.dbs', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA', 'mon00.pic']
  .every(n => find(n)) && existsSync(msgPath) && existsSync(resolve(ORACLE, 'screen3-win-retail.json'));

describe.skipIf(!haveRetail)('combat screen vs the game (the user\'s files)', () => {
  const rf: Record<string, Uint8Array> = {};
  let tables: number[] = [], msgs: Record<string, string> = {};
  const pool: Pool = { pics: new Map(), sec8: new Map(), key: [], slide: [] };
  if (haveRetail) {
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    pool.key = Array.from(data.subarray(0x7ffe + D.keyBase, 0x7ffe + D.keyBase + 10));
    pool.slide = Array.from(data.subarray(0x7ffe + D.slide, 0x7ffe + D.slide + 16));
    msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const sc = new Uint8Array(readFileSync(find('scenario.dbs')!));
    for (let p = 0; p < 59; p++) {
      const f = find(`mon${String(p).padStart(2, '0')}.pic`);
      if (!f) continue;
      pool.pics.set(p, new Uint8Array(readFileSync(f)));
      pool.sec8.set(p, sc.slice(0x290b4 + p * SEC8_SIZE, 0x290b4 + (p + 1) * SEC8_SIZE));
    }
  }
  const msg = (id: number) => msgs[String(id)];
  it('windows', () => {
    const R = load('screen3-win-retail.json');
    const bad = R.vectors.map((v, i) => (JSON.stringify(runWin(v, rf, tables, msg)) === JSON.stringify(winRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
  it('scene from the user\'s monNN.pic and section-8 records', () => {
    const R = load('screen3-scene-retail.json');
    const bad = R.vectors.map((v, i) => (JSON.stringify(hashed(runScene(v, pool))) === JSON.stringify(sceneRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
  it('cel drawer on the user\'s pictures', () => {
    const R = load('screen3-cel-retail.json');
    const bad = R.vectors.map((v, i) => (JSON.stringify(runCel(v, pool)) === JSON.stringify(v.shas) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
});
