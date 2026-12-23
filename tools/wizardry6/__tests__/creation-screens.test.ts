/**
 * The character creation screens (game-rules section 37, pass 32): Bane's LAB_1285 -> LAB_123C under the Unicorn harness (oracle/creation.py)
 * against tools/wizardry6/training.ts with creation-screens.ts.
 *  - creation-vectors.json: synthetic fonts, portraits, text, pens, roster, creation tables and item records (no retail bytes).
 *  - creation-retail.json: the user's fonts, portraits, text, pens, tables and items with made-up characters (hashes and numbers only; skipped
 *    without data/).
 * Each vector replays its script of keys and clicks (a karma input with the passes the roll ran before it); compared: the display and the region
 * table at every wait, the display at each timed pause and at the end, the roster file, the slot flags, the record buffer, the generator state
 * and the log.
 * Null controls: a key, a click, a seed, a table, a karma pass count and a character record each change the result.
 * Full sets (oracle/generated/, gitignored): W6_CREATION=<file> / W6_CREATION_RETAIL=<file> npx vitest run tools/wizardry6/__tests__/creation-screens.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { W6Fonts, W6Screen, setupWindows, loadPortrait } from '../screen.ts';
import { Mem } from '../combat.ts';
import { codeHunk, dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { MD, type MenuInput } from '../combat-menu.ts';
import { TR, trainingMenu, type TrCtx } from '../training.ts';
import { creationScreens } from '../creation-screens.ts';
import { readChargenTables, type ChargenTables } from '../chargen.ts';
import { W6Rng } from '../rules.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));

type Ev = { w: { pic: string; regions: number[][] }; ctx: string; polls?: number } & ({ k: number } | { c: [number, number] });
interface Vec {
  flags: number[]; records: Record<string, string>; mouse: number; slots: number; keys?: number[]; msgs?: Record<string, string>; pens?: number[]; delay?: number;
  seed: [number, number, number]; tables?: ChargenTables; items?: Record<string, string>;
  events: Ev[]; done: boolean;
  out: { flags: number[]; file: string; record: string; rng: number[]; log: (string | number)[][]; writes: number[][]; final?: string };
}
interface File { retail: boolean; files?: Record<string, string>; vectors: Vec[] }

const path = (env: string, n: string) => (process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n));
const userFiles = (): Record<string, Uint8Array> => Object.fromEntries(readdirSync(RETAIL_DIR, { withFileTypes: true }).filter(e => e.isFile())
  .map(e => [e.name.toLowerCase(), new Uint8Array(readFileSync(resolve(RETAIL_DIR, e.name)))]));

interface Env {
  wfont: Uint8Array[]; wport: Uint8Array[]; msgs: (v: Vec) => (id: number) => string | undefined; data?: Uint8Array;
  tables: (v: Vec) => ChargenTables; item: (v: Vec) => (id: number) => Uint8Array;
}

function synthEnv(f: File): Env {
  const files = Object.fromEntries(Object.entries(f.files!).map(([k, s]) => [k, new Uint8Array(Buffer.from(s, 'base64'))]));
  return { wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!), wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!), msgs: v => id => v.msgs![String(id)],
    tables: v => v.tables!, item: v => id => unhex(v.items![String(id)]!) };
}
function retailEnv(): Env {
  const files = userFiles();
  const msgs = JSON.parse(readFileSync(resolve(RETAIL_DIR, '../../../public/assets/wizardry6/amiga/data/messages-full.json'), 'utf8')).messages as Record<string, string>;
  return { wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!), wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!), msgs: () => id => msgs[String(id)], data: dataHunk(files['bane']!),
    tables: () => readChargenTables(codeHunk(files['bane']!), dataHunk(files['bane']!)), item: () => id => files['scenario.dbs']!.subarray(0x380 + id * 74, 0x380 + (id + 1) * 74) };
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
  const tables = env.tables(v), rng = new W6Rng(v.seed);
  // the harness writes the synthetic spell table where the game keeps it
  if (v.tables) tables.spells.forEach((b, i) => m.w8(A4 - 31698 + i, b));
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
    createScreens: creationScreens({ tables, item: env.item(v), rng }),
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
    r = next({ ...('k' in ev ? { key: ev.k } : { click: ev.c }), ...(ev.polls ? { polls: ev.polls } : {}) } as MenuInput);
  }
  // the header as the game writes it back after a save
  const flags = Array.from({ length: 16 }, (_, i) => m.u8(A4 + TR.flags + i));
  const saved = flags.some((f, i) => f !== v.flags[i]);
  file.set(flags, 8);
  if (r.done) s.flush();
  return {
    waits, done: !!r.done, saved,
    out: { flags, file: sha(file), record: sha(Uint8Array.from({ length: 432 }, (_, k) => m.u8(A4 + TR.record + k))), rng: [...rng.s], log, writes, ...(r.done ? { final: sha(s.indices()) } : {}) },
  };
}
/** the harness's log has the header write of a save (24 bytes); the port's flags are in memory and the engine writes the header */
const want = (v: Vec) => ({ waits: v.events.map(e => e.w), done: v.done, saved: v.out.writes.some(w => w[1] === 24), out: { ...v.out, writes: v.out.writes.filter(w => w[1] !== 24) } });

function suite(name: string, file: string, env: (f: File) => Env, skip: boolean) {
  describe.skipIf(skip)(name, () => {
    const f = (skip ? { retail: false, vectors: [] } : JSON.parse(readFileSync(file, 'utf8'))) as File;
    const e = skip ? (undefined as never) : env(f);
    it(`${f.vectors.length} vectors`, () => {
      for (const [k, v] of f.vectors.entries()) expect({ k, ...run(v, e) }).toEqual({ k, ...want(v) });
    }, 240_000);
    it('null controls: a key, a click, the seed, a table, a karma pass count, an item record and a character byte each change the result', () => {
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const some = (name: string, pick: (v: Vec) => boolean, change: (v: Vec) => void, env2: Env = e) => {
        const seen = f.vectors.filter(pick).slice(0, 12).some(v => { const x = structuredClone(v); change(x); try { return !same(run(x, env2), run(v, e)); } catch { return true; } });
        expect({ name, seen }).toEqual({ name, seen: true });
      };
      some('key', v => v.events.some(x => 'k' in x), v => { v.events.splice(v.events.findIndex(y => 'k' in y), 1); });
      some('click', v => v.events.some(x => 'c' in x), v => { (v.events.find(y => 'c' in y) as Ev & { c: [number, number] }).c = [319, 0]; });
      some('seed', () => true, v => { v.seed = [v.seed[0] + 1, v.seed[1] + 1, v.seed[2] + 1]; });
      some('table', () => true, () => {}, { ...e, tables: v => { const t = structuredClone(e.tables(v)); t.race = t.race.map(s => 'T' + s.slice(1)); return t; } });
      some('polls', v => v.events.some(x => x.ctx === 'karma'), v => { const k = v.events.find(y => y.ctx === 'karma')!; k.polls = (k.polls ?? 0) + 1; });
      some('item', () => true, () => {}, { ...e, item: v => id => e.item(v)(id).map(b => b ^ 0x11) });
      some('character', v => Object.keys(v.records).length > 0 && v.events.length > 2, v => { for (const k of Object.keys(v.records)) v.records[k] = '51' + v.records[k]!.slice(2); });
    }, 240_000);
  });
}

const synth = path('W6_CREATION', 'creation-vectors.json'), retail = path('W6_CREATION_RETAIL', 'creation-retail.json');
suite('creation screens vs the game (synthetic)', synth, synthEnv, !existsSync(synth));
suite('creation screens vs the game (the user’s data, hashes)', retail, retailEnv, !existsSync(retail) || !existsSync(resolve(RETAIL_DIR, 'Bane')));
