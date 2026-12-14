/**
 * The play screen's text and status pieces (game-rules section 16, pass 11): Bane's message box, row-18 line and top strip run under the Unicorn
 * harness (oracle/screen2.py) against tools/wizardry6/msgwin.ts, the whole display hashed at every key wait, blink, pause and at the end.
 *  - screen2-{box,strip,top}-vectors.json: synthetic fonts, portraits, text and cels (no retail bytes).
 *  - screen2-{box,strip,top}-retail.json: the user's fonts, portraits, decoded text and mazedata.ega (hashes only; skipped without data/).
 * Null controls: a text byte, the delay setting, an effect word, a cel byte and the box's removal each change what is compared.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderPlayScreen } from '../screen.ts';
import { messageBox, PageWait, stripTimed, topStrip, celsFromMazedata, type W6Cels, type W6BoxStep } from '../msgwin.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { inputOf, type ScreenVector } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
type Log = [string, number | null, string | null][];
interface V2 extends ScreenVector {
  id: number; mode: number; polls: number[]; tick: number; delay: number; sndslot: number; sound: number; delayArg: number;
  eff: number[]; toggle: number; facing: number; k18308: number; draw?: string;
  cels?: { dirs: { w: number; h: number; data: string }[]; compose: Record<string, number[]> };
  base?: string; log?: Log; end: string; flushed?: string; tickOut?: number; sndslotOut?: number;
}
interface F2 { retail: boolean; kind: string; files?: Record<string, string>; vectors: V2[] }
const load = (n: string, env: string): F2 => JSON.parse(readFileSync(process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n), 'utf8')) as F2;
const msgOf = (v: { msgs?: Record<string, string> }) => (id: number) => v.msgs?.[String(id)];
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const filesOf = (F: F2) => Object.fromEntries(Object.entries(F.files!).map(([k, v]) => [k, new Uint8Array(Buffer.from(v, 'base64'))]));

/** drive messageBox as the harness's stubs answer it: each wait gets `polls[k]` passes without a key, then Return */
function runBox(v: V2, files: Record<string, Uint8Array>, tables: number[], msg: (id: number) => string | undefined) {
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, tables, msg));
  const log: Log = [], base = sha(s.indices()), ticker = { tick: v.tick }, sound = { slot: (v.sndslot << 16) >> 16 };
  let waits = 0;
  const pic = () => sha(s.indices());
  for (const st of messageBox(s, ws, v.id, v.mode, msg, { delaySetting: v.delay, sound }) as Generator<W6BoxStep>) {
    if (st.kind === 'wait') {
      log.push(['wait', null, pic()]);
      const pw = new PageWait(s, st.box, ticker), n = v.polls[waits++] ?? 3;
      for (let i = 0; i < n; i++) pw.tick(() => log.push(['blink', null, pic()]));
    } else if (st.kind === 'delay') log.push(['delay', st.n, pic()]);
    else log.push([st.kind, st.n, null]);
  }
  const end = pic();
  s.flush();
  return { base, log, end, flushed: pic(), tickOut: ticker.tick, sndslotOut: sound.slot & 0xffff };
}

function runStrip(v: V2, files: Record<string, Uint8Array>, tables: number[], msg: (id: number) => string | undefined) {
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, tables, msg));
  const log: Log = [];
  for (const st of stripTimed(s, ws, v.id, v.sound, v.delayArg, msg)) {
    if (st.kind === 'delay') log.push(['delay', st.n, sha(s.indices())]); else log.push([st.kind, (st as { n: number }).n, null]);
  }
  return { log, end: sha(s.indices()) };
}

function celsOf(c: NonNullable<V2['cels']>): W6Cels {
  const compose: W6Cels['compose'] = [];
  for (const [k, r] of Object.entries(c.compose)) compose[Number(k)] = { dir: r[0]!, x: (r[1]! << 24) >> 24, y: r[2]!, clip: r[3]!, width: r[4]! };
  return { dirs: c.dirs.map(d => ({ w: d.w, h: d.h, data: new Uint8Array(Buffer.from(d.data, 'hex')) })), compose };
}

function runTop(v: V2, files: Record<string, Uint8Array>, tables: number[], cels: W6Cels, msg: (id: number) => string | undefined = msgOf(v)): string {
  const { screen: s, windows: ws } = renderPlayScreen(inputOf(v, files, tables, msg));
  if (v.draw) { const d = Buffer.from(v.draw, 'hex'); s.draw.set(d.subarray(0, 960), 0); }
  topStrip(s, ws.top, cels, v.eff, v.toggle, v.facing, v.k18308);
  return sha(s.indices());
}

describe('message box, row-18 line and top strip vs the game (synthetic)', () => {
  const B = load('screen2-box-vectors.json', 'W6_SCREEN2_BOX'), files = filesOf(B);
  it('message box: every page, blink, pause and sound, the end and the flush after it', () => {
    const bad: string[] = [];
    B.vectors.forEach((v, i) => {
      const r = runBox(v, files, v.tables!, msgOf(v));
      if (JSON.stringify(r) !== JSON.stringify({ base: v.base, log: v.log, end: v.end, flushed: v.flushed, tickOut: v.tickOut, sndslotOut: v.sndslotOut })) bad.push(`#${i}`);
    });
    expect(bad).toEqual([]);
    expect(B.vectors.length).toBeGreaterThanOrEqual(40);
    // coverage: both modes, several pages, blinks, pauses, sounds and loads
    const kinds = new Set(B.vectors.flatMap(v => v.log!.map(e => e[0])));
    expect([...kinds].sort()).toEqual(['blink', 'delay', 'load', 'sound', 'wait']);
    expect(B.vectors.some(v => v.log!.filter(e => e[0] === 'wait').length >= 3)).toBe(true);
    // after the box and a flush the screen is the one before it
    expect(B.vectors.every(v => v.flushed === v.base)).toBe(true);
  });

  it('message box null controls: a text byte, the delay setting and the removal', () => {
    const v = B.vectors.find(x => x.mode === 0 && x.log!.length > 3)!;
    const ref = runBox(v, files, v.tables!, msgOf(v));
    const t = structuredClone(v); const k = String(v.id); t.msgs![k] = (t.msgs![k] ?? '') + 'Q';
    expect(runBox(t, files, v.tables!, msgOf(t)).log).not.toEqual(ref.log);
    const d = B.vectors.find(x => x.log!.some(e => e[0] === 'delay'))!;
    const d2 = structuredClone(d); d2.delay = d.delay + 1;
    expect(runBox(d2, files, d.tables!, msgOf(d)).log).not.toEqual(d.log);
    // without the box's removal the flush would keep the box on the screen
    expect(ref.end).not.toBe(ref.base);
  });

  it('row-18 line: the line at the pause, the refilled divider after', () => {
    const T = load('screen2-strip-vectors.json', 'W6_SCREEN2_STRIP'), f = filesOf(T);
    const bad: number[] = [];
    T.vectors.forEach((v, i) => { const r = runStrip(v, f, v.tables!, msgOf(v)); if (JSON.stringify(r) !== JSON.stringify({ log: v.log, end: v.end })) bad.push(i); });
    expect(bad).toEqual([]);
    const v = T.vectors.find(x => { const n = (x.msgs![String(x.id)] ?? '').length; return n > 2 && n < 40; })!;   // a longer line wraps over its own first characters
    const t = structuredClone(v); const o = t.msgs![String(v.id)]!; t.msgs![String(v.id)] = (o[0] === 'Z' ? 'Y' : 'Z') + o.slice(1);
    expect(runStrip(t, f, v.tables!, msgOf(t)).log[1]![2]).not.toBe(v.log![1]![2]);
  });

  it('top strip: the six pieces drawn into the drawing BitMap and presented', () => {
    const T = load('screen2-top-vectors.json', 'W6_SCREEN2_TOP'), f = filesOf(T);
    const bad: number[] = [];
    T.vectors.forEach((v, i) => { if (runTop(v, f, v.tables!, celsOf(v.cels!)) !== v.end) bad.push(i); });
    expect(bad).toEqual([]);
    const v = T.vectors.find(x => x.eff.some(e => e > 0))!;
    const e2 = structuredClone(v); const k = v.eff.findIndex(e => e > 0); e2.eff[k] = 0;
    const c = celsOf(v.cels!), c2 = celsOf(v.cels!);
    expect(runTop(e2, f, v.tables!, c)).not.toBe(v.end);
    const cel = c2.compose[0x15a]!; c2.dirs[cel.dir]!.data[0] ^= 0xff; c2.compose[0x15a] = { ...cel, clip: 0, width: Math.max(1, cel.width) };
    expect(runTop({ ...v, eff: [0, 0, 0, 0, 0, 0] }, f, v.tables!, c2)).not.toBe(runTop({ ...v, eff: [0, 0, 0, 0, 0, 0] }, f, v.tables!, c));
  });
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const haveRetail = ['Bane', 'mazedata.ega', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every(n => existsSync(resolve(RETAIL_DIR, n))) && existsSync(msgPath);

describe.skipIf(!haveRetail)('message box, row-18 line and top strip vs the game (the user\'s files)', () => {
  const rf: Record<string, Uint8Array> = {};
  let tables: number[] = [], msgs: Record<string, string> = {};
  if (haveRetail) {
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(resolve(RETAIL_DIR, `${n.toUpperCase()}.EGA`)));
    const data = dataHunk(new Uint8Array(readFileSync(resolve(RETAIL_DIR, 'Bane'))));
    tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
  }
  const msg = (id: number) => msgs[String(id)];
  it('message box', () => {
    const R = load('screen2-box-retail.json', 'W6_SCREEN2_BOX_RETAIL');
    const bad = R.vectors.map((v, i) => { const r = runBox(v, rf, tables, msg); return JSON.stringify([r.log, r.end, r.flushed]) === JSON.stringify([v.log, v.end, v.flushed]) ? -1 : i; }).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
  it('row-18 line', () => {
    const R = load('screen2-strip-retail.json', 'W6_SCREEN2_STRIP_RETAIL');
    const bad = R.vectors.map((v, i) => (JSON.stringify(runStrip(v, rf, tables, msg)) === JSON.stringify({ log: v.log, end: v.end }) ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
  });
  it('top strip from the user\'s mazedata.ega', () => {
    const R = load('screen2-top-retail.json', 'W6_SCREEN2_TOP_RETAIL');
    const cels = celsFromMazedata(new Uint8Array(readFileSync(resolve(RETAIL_DIR, 'mazedata.ega'))));
    const bad = R.vectors.map((v, i) => (runTop(v, rf, tables, cels, msg) === v.end ? -1 : i)).filter(i => i >= 0);
    expect(bad).toEqual([]);
    const v = R.vectors.find(x => x.eff.some(e => e > 0))!;
    expect(runTop({ ...v, eff: [0, 0, 0, 0, 0, 0] }, rf, tables, cels, msg)).not.toBe(v.end);
  });
});
