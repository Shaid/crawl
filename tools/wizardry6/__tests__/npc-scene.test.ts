/**
 * The NPC meeting's picture, scene, greeting box and pauses (game-rules section 26, pass 21) under the Unicorn harness (oracle/npc_scene.py)
 * against tools/wizardry6/npc-scene.ts.
 *  - npc-scene-{scene,box,pause,closing}-vectors.json: synthetic fonts, portraits, text, pictures and section-8 records (no retail bytes).
 *  - npc-scene-{scene,box,closing}-retail.json: the user's fonts, monNN.pic, section-8 records and DATA tables with made-up NPC records and
 *    messages (hashes and numbers only; skipped without data/).
 * scene: the display after LAB_194A, the memory state after every operation, and the drawing BitMap, generator and timer waits at every
 * present; box: the display at every key wait and pause, the scene calls, the final display and words; pause: the steps and polls.
 * Null controls: the generator, a picture byte, a record byte, the forced sequence, a message byte, the mode and the key each change the result.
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
import { centred } from '../msgwin.ts';
import { D, SEC8_SIZE, W6PicBank, type W6SceneCtx } from '../combat-screen.ts';
import { SD, frame, frameStep, greetingBox, initAnim, loadPicture, pauseSteps, pictureSteps, slideSteps } from '../npc-scene.ts';
import { closingText, type ScriptIO } from '../npc-script.ts';
import { closingScreen, closeWindow, openWindow, talkUi, type TalkIO } from '../npc-talk.ts';
import { npcFree, type NpcCtx, type NpcInput, type NpcWait } from '../npc.ts';
import { inputOf, type ScreenVector } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const hex = (m: Mem, a: number, n: number) => Array.from({ length: n }, (_, i) => m.u8(a + i).toString(16).padStart(2, '0')).join('');
const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const jsha = (x: unknown) => sha(Buffer.from(JSON.stringify(x)));

type Op = ['frame'] | ['steps', number] | ['pic', number, number, number] | ['clear', number] | ['f8960', number] | ['force', number, number] | ['end'] | ['free'];
interface VS extends Omit<ScreenVector, 'pic'> {
  tables?: number[]; bg: number; slots: number[]; slotFlags: number[]; anim: number[]; rng: [number, number, number]; toggle0: number;
  pic: number; snd: number; snd0: number; sample0: number; ops: Op[];
  opened: unknown; states: unknown[]; log: unknown[];
}
interface VB extends ScreenVector { msg: number; mode: number; delay: number; grid0: number; colour: number | null; log: unknown[]; final: string; words: number[]; box: number }
interface VP { n: number; events: Record<string, ['mouse'] | ['key', number]>; steps: number; log: unknown[] }
interface F<V> { retail: boolean; files?: Record<string, string>; pics?: Record<string, string>; sec8?: Record<string, string>; vectors: V[] }
const load = <V>(n: string): F<V> => {
  const env = 'W6_' + n.replace(/\.json$/, '').replace(/-vectors$/, '').replace(/-/g, '_').toUpperCase();
  return JSON.parse(readFileSync(process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n), 'utf8')) as F<V>;
};
const msgOf = (v: { msgs?: Record<string, string> }) => (id: number) => v.msgs?.[String(id)];
const filesOf = (F: F<unknown>) => Object.fromEntries(Object.entries(F.files!).map(([k, x]) => [k, b64(x)]));
interface Pool { pics: Map<number, Uint8Array>; sec8: Map<number, Uint8Array>; key: number[]; slide: number[]; colour: number; tables: number[] }
const synthPool = (F: F<unknown>): Pool => ({
  pics: new Map(Object.entries(F.pics ?? {}).map(([k, x]) => [Number(k), b64(x)])),
  sec8: new Map(Object.entries(F.sec8 ?? {}).map(([k, x]) => [Number(k), new Uint8Array(Buffer.from(x, 'hex'))])), key: [], slide: [], colour: 0, tables: [],
});

function background(seed: number): Uint8Array {
  const out = new Uint8Array(4 * 8000);
  for (let p = 0; p < 4; p++) for (let i = 0; i < 8000; i++) out[p * 8000 + i] = (i * 7 + p * 13 + seed * 31 + Math.floor(i / 40) * 3) & 0xff;
  return out;
}

// ---- scene --------------------------------------------------------------------------------------------------------------------------------
function sceneState(m: Mem, rng: W6Rng) {
  const A = (d: number, k: number) => hex(m, A4 + d, k);
  return {
    grid: A(D.grid, 20), jx: A(D.jx, 10), jy: A(D.jy, 10), anim: A(D.anim, 200), slots: A(D.slotPic, 10), slotFlags: A(D.slotUsed, 10),
    count: m.u16(A4 + D.count), phase: m.u16(A4 + D.phase), toggle: m.u16(A4 + D.toggle),
    entries: Array.from({ length: 12 }, (_, k) => hex(m, m.u32(A4 + D.scene + 4 * k), 24)),
    snd: m.u16(A4 + SD.sound), sample: m.u16(A4 + SD.sample), rng: [...rng.s],
  };
}

function runScene(v: VS, files: Record<string, Uint8Array>, pool: Pool) {
  const msg = msgOf(v);
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v as unknown as ScreenVector, files, v.tables ?? pool.tables, msg));
  s.flush();
  const m = new Mem({}, true), rng = new W6Rng(v.rng), log: unknown[] = [];
  let waits = 0;
  const key = v.tables ? v.tables.slice(0, 10) : pool.key, slide = v.tables ? v.tables.slice(10, 26) : pool.slide;
  key.forEach((x, i) => m.w8(A4 + D.keyBase + i, x)); slide.forEach((x, i) => m.w8(A4 + D.slide + i, x));
  for (let k = 0; k < 12; k++) { m.w32(A4 + D.scene + 4 * k, 0x480000 + 32 * k); m.w8(0x480000 + 32 * k + 20, 0xff); }
  v.slots.forEach((x, i) => m.w8(A4 + D.slotPic + i, i >= 4 && i < 7 ? 0xff : x));
  v.slotFlags.forEach((x, i) => m.w8(A4 + D.slotUsed + i, x));
  v.anim.forEach((x, i) => m.w8(A4 + D.anim + i, x));
  m.w16(A4 + D.toggle, v.toggle0); m.w16(A4 + D.phase, 0xfffe);
  m.w8(A4 + SD.rec + 135, v.pic); m.w8(A4 + SD.rec + 140, v.snd);
  m.w16(A4 + SD.sample, v.sample0); m.w16(A4 + SD.sound, v.snd0);
  const c: W6SceneCtx & { sio: { sample(n: number): void } } = {
    m, a4: A4, bank: new W6PicBank(), draw: s.draw,
    io: {
      random: n => rng.random(n),
      redraw: () => { s.draw.set(background(v.bg)); log.push(['redraw']); },
      present: () => { s.present(ws.view); log.push(['present', sha(s.draw), [...rng.s], waits]); waits = 0; },
      sound: n => log.push(['sound', n]),
      wait: () => { waits++; },
      section8: p => { log.push(['sec8', p]); return pool.sec8.get(p) ?? new Uint8Array(SEC8_SIZE); },
      picFile: p => pool.pics.get(p),
      entryLine: id => { s.fillDivider(ws.row18, ws.row18, 1); centred(s, ws.row18, msg(id) ?? '', 0, 0x12); },
    },
    sio: { sample: n => log.push(['sample', n]) },
  };
  for (const _ of pictureSteps(c)) { /* run through */ }
  s.flush();
  const opened = { display: sha(s.indices()), state: sceneState(m, rng) };
  const states: unknown[] = [];
  for (const op of v.ops) {
    switch (op[0]) {
      case 'frame': frame(c); break;
      case 'steps': for (let k = 0; k < op[1]; k++) frameStep(c); break;
      case 'pic': loadPicture(c, op[1], op[2]); m.w16(A4 + D.grid + 2 * op[3], op[2]); initAnim(c, op[2], op[3]); frame(c); break;
      case 'clear': m.w16(A4 + D.grid + 2 * op[1], 0); frame(c); break;
      case 'f8960': m.w16(A4 + SD.flag, op[1]); break;
      case 'force': m.w16(A4 + SD.force + op[1], op[2]); break;
      case 'end': for (const _ of slideSteps(c, 1)) { /* run through */ } break;
      case 'free': npcFree({ m, a4: A4, random: n => rng.random(n) }); break;
    }
    states.push(sceneState(m, rng));
  }
  return { opened, states, log };
}

// ---- box ----------------------------------------------------------------------------------------------------------------------------------
function runBox(v: VB, files: Record<string, Uint8Array>, pool: Pool) {
  const msg = msgOf(v);
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, v.tables ?? pool.tables, msg));
  s.flush();
  const m = new Mem({}, true), log: unknown[] = [];
  m.w16(A4 + SD.colour, v.colour ?? pool.colour); m.w16(A4 + SD.delay, v.delay);
  m.w16(A4 + SD.boxX, 0x55); m.w16(A4 + SD.boxLine, 0x33); m.w16(A4 + D.grid, v.grid0);
  const c: NpcCtx = {
    m, a4: A4, random: () => 0,
    scene: { load: (p, slot) => log.push(['LAB_1764', p, slot]), init: (slot, col) => log.push(['LAB_1709', slot, col]), frame: mm => log.push(['LAB_1774', mm.u16(A4 + D.grid)]) },
  };
  const g = greetingBox(c, { s, ws, msg }, [], v.msg, v.mode);
  let r = g.next();
  while (!r.done) {
    const wt: NpcWait = r.value;
    if (wt.kind === 'delay') { log.push(['LAB_1796', m.u16(A4 + SD.delay), sha(s.indices())]); r = g.next({ tick: true }); continue; }
    log.push(['LAB_179C', null, sha(s.indices())]);
    r = g.next({ key: 0x0d } as NpcInput);
  }
  s.flush();
  return { log, final: sha(s.indices()), words: [SD.boxX, SD.boxLine, SD.boxLines, D.grid, SD.missing].map(d => m.u16(A4 + d)), box: m.u32(A4 + SD.box) };
}
// ---- the closing text LAB_1835 --------------------------------------------------------------------------------------------------------------
interface VC extends ScreenVector { msg: number; arg: number; open: boolean; bits: number[]; events: Record<string, ['mouse'] | ['key', number]>; colour: number | null; log: [number, string][]; passes: number; after: string; final: string; words: number[]; out: number[]; open2: number; ret: number }
const CLOSE_WORDS = [-10900, -10898, -8800, -18338, -18336, -18334, -18332, -18330, -18340, -18328, -18610, -18608];
function runClosing(v: VC, files: Record<string, Uint8Array>, pool: Pool) {
  const msg = msgOf(v);
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, v.tables ?? pool.tables, msg));
  s.flush();
  const m = new Mem({}, true), log: [number, string][] = [];
  m.w16(A4 + SD.colour, v.colour ?? pool.colour);
  for (const d of CLOSE_WORDS.slice(3)) m.w16(A4 + d, 0x1111);
  m.w16(A4 - 15306, v.party.length);
  v.bits.forEach((b, i) => m.w8(A4 - 17514 + 0x1b0 * i, b));
  const c: NpcCtx = { m, a4: A4, random: () => 0 }, tio = { ui: talkUi(s, ws, msg) } as TalkIO;
  m.w16(A4 - 10900, 0x55); m.w16(A4 - 10898, 0x33);
  if (v.open) openWindow(c, tio);
  // the game's wait passes: the mark every eleventh, then the polls (the engine's own wait lights the mark once and waits)
  const scr = closingScreen(c, tio);
  let pass = -1, last = '';
  const wait = function* (): Generator<NpcWait, void, NpcInput> {
    for (let cnt = 0, ph = 3; ;) {
      if (cnt === 10) { cnt = 0; scr.mark(ph); ph = (ph + 1) % 4; } else cnt++;
      pass++;
      const p = sha(s.indices());
      if (p !== last) { last = p; log.push([pass, p]); }
      const x = v.events[String(pass)];
      if (x && (x[0] === 'mouse' || x[1] === 0x0d)) return;
      if (pass > 400) throw new Error('no end');
    }
  };
  const io: ScriptIO = { read: () => new Uint8Array(0), talk: () => 0, found: id => msg(id) !== undefined, poll: () => 1, ui: { open: () => openWindow(c, tio), close: () => closeWindow(c, tio), print: function* () { /* not used */ }, printAt: function* () { /* not used */ }, closing: { ...scr, wait } } };
  const g = closingText(c, io, [], v.msg, v.arg);
  let r = g.next();
  while (!r.done) r = g.next({ key: 13 });
  const after = sha(s.indices());
  s.flush();
  return { log, passes: pass, after, final: sha(s.indices()), words: CLOSE_WORDS.map(d => m.u16(A4 + d)), out: v.bits.map((_, i) => m.u8(A4 - 17514 + 0x1b0 * i)), open2: m.u32(A4 - 7876) ? 1 : 0, ret: r.value & 0xffff };
}
const closingRef = (v: VC) => ({ log: v.log, passes: v.passes, after: v.after, final: v.final, words: v.words, out: v.out, open2: v.open2, ret: v.ret });
const boxRef = (v: VB) => ({ log: v.log, final: v.final, words: v.words, box: v.box });

// ---- pause --------------------------------------------------------------------------------------------------------------------------------
/** LAB_1796's loop: per step the mouse test, the key test (a key is read: Return ends, another is dropped), then a scene step */
function runPause(v: VP) {
  const ev = new Map(Object.entries(v.events).map(([k, x]) => [Number(k), x]));
  const log: unknown[] = [['flush']];
  let steps = 0;
  for (let left = pauseSteps(v.n); left > 0; left--) {
    const x = ev.get(steps);
    log.push(['mouse', steps]);
    if (x && x[0] === 'mouse') break;
    log.push(['avail', 1]);
    if (x && x[0] === 'key') {
      log.push(['getkey', 1]); ev.delete(steps);
      if (x[1] === 0x0d) break;
    }
    steps++;
  }
  return { steps, log };
}

describe('NPC scene vs the game (synthetic)', () => {
  it('scene: picture, slide-in, frames, a second picture, forced sequences, slide-out, release', () => {
    const Fv = load<VS>('npc-scene-scene-vectors.json'), files = filesOf(Fv), pool = synthPool(Fv);
    const bad = Fv.vectors.map((v, i) => (JSON.stringify(runScene(v, files, pool)) === JSON.stringify({ opened: v.opened, states: v.states, log: v.log }) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    expect(Fv.vectors.length).toBeGreaterThanOrEqual(40);
    const kinds = new Set(Fv.vectors.flatMap(v => (v.log as [string][]).map(e => e[0])));
    for (const k of ['present', 'redraw', 'sound', 'sec8', 'sample']) expect(kinds.has(k)).toBe(true);
    for (const k of ['pic', 'clear', 'force', 'f8960', 'end', 'free']) expect(Fv.vectors.some(v => v.ops.some(o => o[0] === k))).toBe(true);
    // null controls: the generator, a picture byte, a record byte, the forced sequence word
    const v = Fv.vectors.find(x => x.ops.some(o => o[0] === 'frame') && (x.log as [string, ...unknown[]][]).filter(e => e[0] === 'present').length >= 4)!;
    const ref = JSON.stringify({ opened: v.opened, states: v.states, log: v.log });
    const r2 = structuredClone(v); r2.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]];
    expect(JSON.stringify(runScene(r2, files, pool))).not.toBe(ref);
    const p2: Pool = { ...pool, pics: new Map([...pool.pics].map(([k, f]) => [k, f.map((b, i) => (i >= 16 ? b ^ 0x5a : b))])) };
    expect(JSON.stringify(runScene(v, files, p2).log)).not.toBe(JSON.stringify(v.log));
    const s2: Pool = { ...pool, sec8: new Map([...pool.sec8].map(([k, r]) => [k, r.map((b, i) => (i >= 84 && i < 124 ? b ^ 0x03 : b))])) };
    expect(JSON.stringify(runScene(v, files, s2))).not.toBe(ref);
  });

  it('closing text: its window, lines, blinking mark, end, place and marks on the members', () => {
    const Fv = load<VC>('npc-scene-closing-vectors.json'), files = filesOf(Fv), pool = synthPool(Fv);
    const bad = Fv.vectors.map((v, i) => (JSON.stringify(runClosing(v, files, pool)) === JSON.stringify(closingRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    expect(new Set(Fv.vectors.map(v => v.arg)).size).toBeGreaterThan(4);
    const v = Fv.vectors.find(x => /^[A-Za-z]/.test(x.msgs?.[String(x.msg)] ?? '') && x.msgs?.[String(x.msg + 8)] === undefined)!, text = v.msgs![String(v.msg)]!;
    const t = { ...v, msgs: { ...v.msgs, [String(v.msg)]: String.fromCharCode(text.charCodeAt(0) ^ 1) + text.slice(1) } };   // null control: one letter
    expect(JSON.stringify(runClosing(t, files, pool))).not.toBe(JSON.stringify(closingRef(v)));
  }, 60_000);
  it('greeting box: lines, controls, columns, pages, the end by mode', () => {
    const Fv = load<VB>('npc-scene-box-vectors.json'), files = filesOf(Fv), pool = synthPool(Fv);
    const bad = Fv.vectors.map((v, i) => (JSON.stringify(runBox(v, files, pool)) === JSON.stringify(boxRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    const kinds = new Set(Fv.vectors.flatMap(v => (v.log as [string][]).map(e => e[0])));
    expect([...kinds].sort()).toEqual(['LAB_1709', 'LAB_1764', 'LAB_1774', 'LAB_1796', 'LAB_179C']);
    // null controls: a message byte, the mode
    const v = Fv.vectors.find(x => Object.keys(x.msgs ?? {}).some(k => Number(k) === x.msg && (x.msgs![k] ?? '').length > 3))!;
    const t = structuredClone(v); const k0 = String(v.msg); t.msgs![k0] = 'Q' + t.msgs![k0]!.slice(1).replace(/^./, 'Z');
    expect(JSON.stringify(runBox(t, files, pool))).not.toBe(JSON.stringify(boxRef(v)));
    const u = structuredClone(v); u.mode = v.mode === 1 ? 0 : 1;
    expect(JSON.stringify(runBox(u, files, pool).log)).not.toBe(JSON.stringify(v.log));
  });

  it('pause: n x 10 steps, a click or Return ends it, another key is dropped', () => {
    const Fv = load<VP>('npc-scene-pause-vectors.json');
    const bad = Fv.vectors.map((v, i) => (JSON.stringify(runPause(v)) === JSON.stringify({ steps: v.steps, log: v.log }) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    expect(Fv.vectors.some(v => Object.values(v.events).some(e => e[0] === 'key' && e[1] !== 0x0d))).toBe(true);
    const v = Fv.vectors.find(x => Object.values(x.events).some(e => e[0] === 'key' && e[1] === 0x0d) && x.steps > 0)!;
    const t = structuredClone(v); for (const e of Object.values(t.events)) if (e[0] === 'key') e[1] = 0x20;
    expect(runPause(t).steps).not.toBe(v.steps);
  });
});

// ---- the user's files ---------------------------------------------------------------------------------------------------------------------
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find(x => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const haveRetail = ['Bane', 'scenario.dbs', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA', 'mon00.pic']
  .every(n => find(n)) && existsSync(resolve(ORACLE, 'npc-scene-scene-retail.json'));

describe.skipIf(!haveRetail)('NPC scene vs the game (the user\'s files)', () => {
  const rf: Record<string, Uint8Array> = {};
  const pool: Pool = { pics: new Map(), sec8: new Map(), key: [], slide: [], colour: 0, tables: [] };
  if (haveRetail) {
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const word = (d: number) => (data[0x7ffe + d]! << 8) | data[0x7ffe + d + 1]!;
    pool.tables = Array.from({ length: 16 }, (_, k) => word(-30602 + 2 * k));
    pool.key = Array.from(data.subarray(0x7ffe + D.keyBase, 0x7ffe + D.keyBase + 10));
    pool.slide = Array.from(data.subarray(0x7ffe + D.slide, 0x7ffe + D.slide + 16));
    pool.colour = word(SD.colour);
    const sc = new Uint8Array(readFileSync(find('scenario.dbs')!));
    for (let p = 0; p < 59; p++) {
      const f = find(`mon${String(p).padStart(2, '0')}.pic`);
      if (!f) continue;
      pool.pics.set(p, new Uint8Array(readFileSync(f)));
      pool.sec8.set(p, sc.slice(0x290b4 + p * SEC8_SIZE, 0x290b4 + (p + 1) * SEC8_SIZE));
    }
  }
  it('scene on the user\'s monNN.pic, section-8 records and slide table', () => {
    const R = load<VS>('npc-scene-scene-retail.json');
    const bad = R.vectors.map((v, i) => {
      const r = runScene(v, rf, pool);
      return JSON.stringify({ opened: jsha(r.opened), states: r.states.map(jsha), log: r.log }) === JSON.stringify({ opened: v.opened, states: v.states, log: v.log }) ? -1 : i;
    }).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
  it('closing text on the user\'s fonts and colour word', () => {
    const R = load<VC>('npc-scene-closing-retail.json');
    expect(R.vectors.filter(v => JSON.stringify(runClosing(v, rf, pool)) !== JSON.stringify(closingRef(v))).length).toBe(0);
  });
  it('greeting box on the user\'s fonts and colour word', () => {
    const R = load<VB>('npc-scene-box-retail.json');
    const bad = R.vectors.map((v, i) => (JSON.stringify(runBox(v, rf, pool)) === JSON.stringify(boxRef(v)) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
});
