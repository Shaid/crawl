/**
 * The roster maintenance screens (game-rules section 36, pass 31): Bane's LAB_1285 under the Unicorn harness (oracle/training.py) against
 * tools/wizardry6/training.ts.
 *  - training-vectors.json: synthetic fonts, portraits, text, pens and roster (no retail bytes).
 *  - training-retail.json: the user's fonts, portraits, text and pens with made-up characters (hashes and numbers only; skipped without data/).
 * Each vector replays its script of keys and clicks; compared: the display and the region table at every wait, the display at each timed pause and at
 * the end, the roster file, the slot flags, the record buffer and the log (sounds, pauses, the call of the creation screens).
 * Null controls: a key, a click, a character byte, a roster flag and a portrait file each change the result.
 * Full sets (oracle/generated/, gitignored): W6_TRAINING=<file> / W6_TRAINING_RETAIL=<file> npx vitest run tools/wizardry6/__tests__/training.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { W6Fonts, W6Screen, setupWindows, loadPortrait } from '../screen.ts';
import { Mem } from '../combat.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { MD, type MenuInput } from '../combat-menu.ts';
import { TR, trainingMenu, type TrCtx } from '../training.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));

type Ev = { w: { pic: string; regions: number[][] } } & ({ k: number } | { c: [number, number] });
interface Vec {
  flags: number[]; records: Record<string, string>; mouse: number; slots: number; keys?: number[]; msgs?: Record<string, string>; pens?: number[]; delay?: number;
  events: Ev[]; done: boolean;
  out: { flags: number[]; file: string; record: string; fixedPool: number; log: (string | number)[][]; writes: number[][]; final?: string };
}
interface File { retail: boolean; files?: Record<string, string>; vectors: Vec[] }

const path = (env: string, n: string) => (process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n));
const userFiles = (): Record<string, Uint8Array> => Object.fromEntries(readdirSync(RETAIL_DIR, { withFileTypes: true }).filter(e => e.isFile())
  .map(e => [e.name.toLowerCase(), new Uint8Array(readFileSync(resolve(RETAIL_DIR, e.name)))]));

interface Env { wfont: Uint8Array[]; wport: Uint8Array[]; msgs: (v: Vec) => (id: number) => string | undefined; data?: Uint8Array }

function synthEnv(f: File): Env {
  const files = Object.fromEntries(Object.entries(f.files!).map(([k, s]) => [k, new Uint8Array(Buffer.from(s, 'base64'))]));
  return { wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!), wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!), msgs: v => id => v.msgs![String(id)] };
}
function retailEnv(): Env {
  const files = userFiles();
  const msgs = JSON.parse(readFileSync(resolve(RETAIL_DIR, '../../../public/assets/wizardry6/amiga/data/messages-full.json'), 'utf8')).messages as Record<string, string>;
  return { wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!), wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!), msgs: () => id => msgs[String(id)], data: dataHunk(files['bane']!) };
}

function run(v: Vec, env: Env) {
  const fonts = new W6Fonts({ wfont: env.wfont });
  const s = new W6Screen(fonts);
  setupWindows(s);
  const m = new Mem({}, true);
  env.data?.forEach((b, i) => m.w8(A4 - 0x7ffe + i, b));
  v.pens?.forEach((p, i) => m.w16(A4 + TR.pens + 2 * i, p));
  if (v.delay !== undefined) m.w16(A4 + TR.delayWord, v.delay);
  v.flags.forEach((f, i) => m.w8(A4 + TR.flags + i, f));
  m.w16(A4 + TR.slots, v.slots); m.w16(A4 + MD.mouse, v.mouse); m.w16(A4 + TR.fixedPool, 1);
  // the roster file as the harness makes it
  const file = new Uint8Array(24 + 16 * 432);
  const dv = new DataView(file.buffer);
  dv.setUint16(0, 432); dv.setUint16(2, v.slots); dv.setUint32(4, 24);
  file.set(v.flags, 8);
  for (const [slot, h] of Object.entries(v.records)) file.set(unhex(h), 24 + 432 * Number(slot));
  const log: (string | number)[][] = [], writes: number[][] = [];
  const c: TrCtx = {
    s, m, a4: A4, msg: env.msgs(v), fx: [],
    record: slot => file.slice(24 + 432 * slot, 24 + 432 * (slot + 1)),
    write: (slot, rec) => { file.set(rec, 24 + 432 * slot); writes.push([24 + 432 * slot, rec.length]); },
    portrait: id => loadPortrait(fonts, env.wport, id, 0),
  };
  s.flush();
  const gen = trainingMenu(c);
  const sounds = () => { for (const [n, a] of c.fx.splice(0)) if (n === 'jt-32634') log.push(['sound', parseInt(a, 16)]); };
  const next = (input?: MenuInput) => {
    let r = gen.next(input!);
    while (!r.done) {
      sounds();
      const st = r.value;
      if (st.kind === 'delay') log.push(['delay', st.units, sha(s.indices())]);
      else if (st.kind === 'create') log.push(['create', st.name, st.slot]);
      else if (st.kind !== 'loop') break;
      r = gen.next(undefined as never);
    }
    sounds();
    return r;
  };
  let r = next();
  const waits: { pic: string; regions: number[][] }[] = [];
  for (const ev of v.events) {
    if (r.done) break;
    const w = r.value as { kind: string; regions: number[][] };
    waits.push({ pic: sha(s.indices()), regions: w.regions });
    r = next('k' in ev ? { key: ev.k } : { click: ev.c });
  }
  // the header as the game writes it back after a delete
  const flags = Array.from({ length: 16 }, (_, i) => m.u8(A4 + TR.flags + i));
  const deleted = flags.some((f, i) => f !== v.flags[i]);
  file.set(flags, 8);
  if (r.done) s.flush();
  return {
    waits, done: !!r.done, deleted,
    out: { flags, file: sha(file), record: sha(Uint8Array.from({ length: 432 }, (_, k) => m.u8(A4 + TR.record + k))), fixedPool: m.u16(A4 + TR.fixedPool), log, writes, ...(r.done ? { final: sha(s.indices()) } : {}) },
  };
}
/** the harness's log has the header writes of a delete (24 bytes at 0); the port's flags are in memory and the engine writes the header */
const want = (v: Vec) => ({ waits: v.events.map(e => e.w), done: v.done, deleted: v.out.writes.some(w => w[1] === 24), out: { ...v.out, writes: v.out.writes.filter(w => w[1] !== 24) } });

function suite(name: string, file: string, env: (f: File) => Env, skip: boolean) {
  describe.skipIf(skip)(name, () => {
    const f = (skip ? { retail: false, vectors: [] } : JSON.parse(readFileSync(file, 'utf8'))) as File;
    const e = skip ? (undefined as never) : env(f);
    it(`${f.vectors.length} vectors`, () => {
      for (const [k, v] of f.vectors.entries()) expect({ k, ...run(v, e) }).toEqual({ k, ...want(v) });
    }, 240_000);
    it('null controls: a key, a click, a character byte, a roster flag and a portrait each change the result', () => {
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const some = (name: string, pick: (v: Vec) => boolean, change: (v: Vec) => void, env2: Env = e) => {
        const seen = f.vectors.filter(pick).slice(0, 20).some(v => { const x = structuredClone(v); change(x); return !same(run(x, env2), run(v, e)); });
        expect({ name, seen }).toEqual({ name, seen: true });
      };
      some('key', v => v.events.some(x => 'k' in x), v => { v.events.splice(v.events.findIndex(y => 'k' in y), 1); });
      some('click', v => v.events.some(x => 'c' in x), v => { (v.events.find(y => 'c' in y) as Ev & { c: [number, number] }).c = [319, 0]; });
      some('name', v => Object.keys(v.records).length > 0 && v.events.length > 2, v => { for (const k of Object.keys(v.records)) v.records[k] = '51' + v.records[k]!.slice(2); });
      some('flag', v => v.flags.includes(1), v => { v.flags = v.flags.map(x => (x === 1 ? 0 : x)); });
      some('portrait', v => v.events.length > 2, () => {}, { ...e, wport: e.wport.map(b => b.map(x => x ^ 0x5a)) });
    }, 240_000);
  });
}

const synth = path('W6_TRAINING', 'training-vectors.json'), retail = path('W6_TRAINING_RETAIL', 'training-retail.json');
suite('roster maintenance vs the game (synthetic)', synth, synthEnv, !existsSync(synth));
suite('roster maintenance vs the game (the user’s data, hashes)', retail, retailEnv, !existsSync(retail) || !existsSync(resolve(RETAIL_DIR, 'Bane')));
