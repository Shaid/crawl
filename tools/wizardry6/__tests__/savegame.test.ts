/**
 * The game's save and load (game-rules section 38, pass 33): Bane's LAB_0870 and LAB_039E under the Unicorn harness (oracle/savegame.py) against
 * tools/wizardry6/savegame.ts.
 *  - savegame-vectors.json: synthetic fonts, portraits, text, cels, pictures, records, configuration and files (no retail bytes); the level records
 *    are generated from a seed on both sides.
 *  - savegame-retail.json: the user's level records, fonts, portraits, text, mazedata and pictures (hashes and numbers only; skipped without data/).
 * Compared: the file a save writes, every block either routine changes, the return value and the display after it.
 * Null controls: a level byte, a party word, a configuration byte, a record byte and a cut file each change the result.
 * Full sets (oracle/generated/, gitignored): W6_SAVEGAME=<file> / W6_SAVEGAME_RETAIL=<file> npx vitest run tools/wizardry6/__tests__/savegame.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { W6Fonts, W6Screen, setupWindows, loadPortrait, memberBox, statusTablesFrom } from '../screen.ts';
import { celsFromMazedata, type W6Cels } from '../msgwin.ts';
import { Mem } from '../combat.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { pictureBank, pictureStart, doorOpening, PM, type PmCtx, type PmPictures } from '../party-menu.ts';
import { saveGame, loadGame, SAVE, saveSize, PARTY_WORDS, type LoadCtx } from '../savegame.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (...b: Uint8Array[]) => { const h = createHash('sha256'); b.forEach(x => h.update(x)); return h.digest('hex').slice(0, 16); };
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));

interface State { words: number[]; longs: number[]; effects: number[] }
interface FileSpec extends State { seed: number; paths: string[]; config: number[]; count: number; records: string[]; cut: number | null }
interface Vec {
  party: number[]; pos: number[]; records: Record<string, string>; seed: number; paths: string[]; config: number[]; state: State; icons?: number[];
  msgs?: Record<string, string>; cels?: { dirs: { w: number; h: number; data: string }[]; compose: Record<string, number[]> };
  pics?: Record<string, string>; section8?: Record<string, string>; doorStep?: number;
  file?: FileSpec; flag?: number; missing?: boolean;
  out: {
    ret: number; pic: string; name: string | null; file?: string; size?: number; count: number; list: number[]; pos: number[]; party: string[];
    hdr: string; trans: string; levels: string; words: number[]; longs: number[]; effects: number[]; delay: number; log: string[][]; sounds: number[];
  };
}
interface File { retail: boolean; files?: Record<string, string>; save: Vec[]; load: Vec[] }

/** the oracle's `block` */
function block(seed: number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = Number((BigInt(seed) * 2654435761n + 12345n) & 0xffffffffn);
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; out[i] = (x >>> 16) & 0xff; }
  return out;
}
function header(seed: number, v: { paths: string[]; config: number[] }): Uint8Array {
  const b = block(seed, SAVE.header);
  v.paths.forEach((s, k) => { b.fill(0, 328 + 20 * k, 348 + 20 * k); b.set([...s].map(ch => ch.charCodeAt(0)), 328 + 20 * k); });
  b.set(v.config, 408);
  return b;
}
function fileImage(f: FileSpec): Uint8Array {
  const out = new Uint8Array(saveSize(f.count));
  out.set(header(f.seed, f), 0);
  let p = SAVE.header;
  for (let l = 0; l < SAVE.records; l++) {
    out.set(block(f.seed + 100 + 2 * l, SAVE.sec2), p); p += SAVE.sec2;
    out.set(block(f.seed + 101 + 2 * l, SAVE.sec3), p); p += SAVE.sec3;
  }
  const v = new DataView(out.buffer, p, SAVE.party);
  f.words.forEach((x, k) => v.setUint16(2 * k, x));
  f.longs.forEach((x, k) => v.setUint32(28 + 4 * k, x));
  f.effects.forEach((x, k) => v.setUint16(40 + 2 * k, x));
  v.setUint16(64, f.count);
  p += SAVE.party;
  for (const r of f.records) { out.set(unhex(r), p); p += SAVE.member; }
  return f.cut === null ? out : out.subarray(0, f.cut);
}

const path = (env: string, n: string) => (process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n));
function userFiles(): Record<string, Uint8Array> {
  return Object.fromEntries(readdirSync(RETAIL_DIR, { withFileTypes: true }).filter(e => e.isFile()).map(e => [e.name.toLowerCase(), new Uint8Array(readFileSync(resolve(RETAIL_DIR, e.name)))]));
}

interface Env {
  fonts: () => W6Fonts; wport: Uint8Array[]; msgs: (v: Vec) => (id: number) => string | undefined; cels: (v: Vec) => W6Cels;
  bank: (v: Vec) => PmPictures; data?: Uint8Array; levels: (v: Vec) => [Uint8Array, Uint8Array][];
}
const synthLevels = (v: Vec): [Uint8Array, Uint8Array][] => Array.from({ length: SAVE.levels }, (_, l) => [block(v.seed + 2 * l, SAVE.sec2), block(v.seed + 2 * l + 1, SAVE.sec3)]);

function synthEnv(f: File): Env {
  const files = Object.fromEntries(Object.entries(f.files!).map(([k, s]) => [k, new Uint8Array(Buffer.from(s, 'base64'))]));
  return {
    fonts: () => new W6Fonts({ wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!) }),
    wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!),
    msgs: v => id => v.msgs![String(id)],
    cels: v => ({
      dirs: v.cels!.dirs.map(d => ({ w: d.w, h: d.h, data: unhex(d.data) })),
      compose: Object.entries(v.cels!.compose).reduce((a, [i, r]) => { a[Number(i)] = { dir: r[0]!, x: r[1]!, y: r[2]!, clip: r[3]!, width: r[4]! }; return a; }, [] as W6Cels['compose']),
    }),
    bank: v => pictureBank(p => unhex(v.section8![String(p)]!), p => unhex(v.pics![String(p)]!))!,
    levels: synthLevels,
  };
}
function retailEnv(): Env {
  const files = userFiles();
  const msgs = JSON.parse(readFileSync(resolve(RETAIL_DIR, '../../../public/assets/wizardry6/amiga/data/messages-full.json'), 'utf8')).messages as Record<string, string>;
  const sc = files['scenario.dbs']!;
  return {
    fonts: () => new W6Fonts({ wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!) }),
    wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!),
    msgs: () => id => msgs[String(id)],
    cels: () => celsFromMazedata(files['mazedata.ega']!),
    bank: () => pictureBank(p => sc.subarray(0x290b4 + p * 314, 0x290b4 + (p + 1) * 314), p => files[`mon${String(p).padStart(2, '0')}.pic`])!,
    data: dataHunk(files['bane']!),
    levels: () => Array.from({ length: SAVE.levels }, (_, l) => [sc.subarray(0x9408 + SAVE.sec2 * l, 0x9408 + SAVE.sec2 * (l + 1)), sc.subarray(0xe828 + SAVE.sec3 * l, 0xe828 + SAVE.sec3 * (l + 1))]),
  };
}

const CACHE2 = 0x400000, CACHE3 = 0x480000, LIVE2 = 0x500000, LIVE3 = 0x501000;
const put = (m: Mem, a: number, b: Uint8Array) => b.forEach((x, k) => m.w8(a + k, x));
const get = (m: Mem, a: number, n: number) => Uint8Array.from({ length: n }, (_, k) => m.u8(a + k));

function setup(v: Vec, env: Env) {
  const msg = env.msgs(v), fonts = env.fonts();
  const s = new W6Screen(fonts), ws = setupWindows(s);
  const m = new Mem({}, true);
  env.data?.forEach((b, i) => m.w8(A4 - 0x7ffe + i, b));
  if (v.doorStep !== undefined) m.w16(A4 + PM.doorStep, v.doorStep & 0xffff);
  const icons = v.icons ?? Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k));
  const tables = statusTablesFrom(icons);
  m.w16(A4 + PM.count, v.party.length);
  v.party.forEach((slot, i) => {
    const rec = unhex(v.records[String(slot)]!);
    m.w16(A4 + PM.list + 2 * i, slot); m.w16(A4 + PM.pos + 2 * i, v.pos[i]!);
    put(m, A4 - 17922 + 432 * i, rec);
    loadPortrait(fonts, env.wport, rec[412]!, v.pos[i]!);
  });
  ws.cmd = s.create(0x14, 0x13, 0x14, 5, 8, -1, 0, 0);
  const pm: PmCtx = { s, ws, m, a4: A4, msg, tables, cels: env.cels(v), pics: env.bank(v), record: () => new Uint8Array(432), portrait: () => {} };
  pictureStart(pm);
  v.party.forEach((_, i) => memberBox(s, ws, i, get(m, A4 - 17922 + 432 * i, 432), v.pos[i]!, tables));
  s.flush();
  env.levels(v).forEach(([a, b], l) => { put(m, CACHE2 + 0x1000 * l, a); put(m, CACHE3 + 0x1000 * l, b); });
  put(m, LIVE2, block(v.seed + 900, SAVE.sec2)); put(m, LIVE3, block(v.seed + 901, SAVE.sec3));
  const w32 = (a: number, x: number) => { m.w16(a, x >>> 16); m.w16(a + 2, x & 0xffff); };
  w32(A4 - 18462, LIVE2); w32(A4 - 18458, LIVE3);
  put(m, A4 - 30310, header(v.seed + 500, v));
  put(m, A4 - 18290, block(v.seed + 902, 160));
  v.state.words.forEach((x, k) => m.w16(A4 + PARTY_WORDS[k]!, x));
  v.state.longs.forEach((x, k) => w32(A4 + [-18302, -18298, -18294][k]!, x));
  v.state.effects.forEach((x, k) => m.w16(A4 - 18138 + 2 * k, x));
  m.w16(A4 - 18602, 0x1234);
  const sounds: number[] = [];
  const c: LoadCtx = {
    s, ws, m, a4: A4, msg, tables,
    cache: { sec2: l => CACHE2 + 0x1000 * l, sec3: l => CACHE3 + 0x1000 * l },
    portrait: (id, pos) => loadPortrait(fonts, env.wport, id, pos),
    refused: () => { sounds.push(0); },
    doors: () => { for (const step of doorOpening(pm)) if (step.kind === 'frame') sounds.push(step.sound); },
  };
  return { c, sounds };
}

function outcome(c: LoadCtx, sounds: number[]) {
  const m = c.m as Mem, n = m.u16(A4 - 15306);
  c.s.flush();
  const levels = createHash('sha256');
  for (let l = 0; l < SAVE.levels; l++) levels.update(get(m, c.cache.sec2(l), SAVE.sec2)).update(get(m, c.cache.sec3(l), SAVE.sec3));
  return {
    pic: sha(c.s.indices()), count: n,
    list: Array.from({ length: n }, (_, i) => m.u16(A4 - 15330 + 2 * i)), pos: Array.from({ length: n }, (_, i) => m.u16(A4 - 15318 + 2 * i)),
    party: Array.from({ length: n }, (_, i) => sha(get(m, A4 - 17922 + 432 * i, 432))),
    hdr: sha(get(m, A4 - 30310, SAVE.header)), trans: sha(get(m, A4 - 18290, 160)), levels: levels.digest('hex').slice(0, 16),
    words: PARTY_WORDS.map(d => m.u16(A4 + d)), longs: [-18302, -18298, -18294].map(d => ((m.u16(A4 + d) << 16) | m.u16(A4 + d + 2)) >>> 0),
    effects: Array.from({ length: 12 }, (_, k) => m.u16(A4 - 18138 + 2 * k)), delay: m.u16(A4 - 18602), sounds,
  };
}
const expected = (v: Vec) => { const { ret: _r, name: _n, file: _f, size: _s, log: _l, ...rest } = v.out; return rest; };

function runSave(v: Vec, env: Env) {
  const { c, sounds } = setup(v, env);
  const file = saveGame(c);
  return { out: outcome(c, sounds), file: sha(file), size: file.length };
}
function runLoad(v: Vec, env: Env, file: Uint8Array | null = v.missing ? null : fileImage(v.file!)) {
  const { c, sounds } = setup(v, env);
  const ok = loadGame(c, file, v.flag ? 'resume' : 'new');
  return { out: outcome(c, sounds), ret: ok ? 0 : 0xffff };
}

const SETS: [string, string, boolean][] = [['synthetic', path('W6_SAVEGAME', 'savegame-vectors.json'), false], ['retail-input', path('W6_SAVEGAME_RETAIL', 'savegame-retail.json'), true]];

describe.each(SETS)('W6 save and load: %s', (_name, file, retail) => {
  const skip = !existsSync(file) || (retail && !existsSync(resolve(RETAIL_DIR, 'Bane')));
  const data = skip ? null : (JSON.parse(readFileSync(file, 'utf8')) as File);
  const env = () => (retail ? retailEnv() : synthEnv(data!));
  it.skipIf(skip)('save: the file and the memory equal the game', () => {
    const e = env();
    for (const [k, v] of data!.save.entries()) {
      const r = runSave(v, e);
      expect({ k, file: r.file, size: r.size, ...r.out }).toEqual({ k, file: v.out.file, size: v.out.size, ...expected(v) });
    }
  }, 120_000);
  it.skipIf(skip)('load: a saved or new game, short and missing files', () => {
    const e = env();
    for (const [k, v] of data!.load.entries()) {
      const r = runLoad(v, e);
      expect({ k, ret: r.ret, ...r.out }).toEqual({ k, ret: v.out.ret, ...expected(v) });
    }
  }, 120_000);
  it.skipIf(skip)('a save read back is the state that was saved', () => {
    const e = env(), v = data!.save.find(x => x.party.length > 1)!;
    const a = setup(v, e), bytes = saveGame(a.c), saved = outcome(a.c, []);
    const b = setup({ ...v, state: { words: v.state.words.map(() => 0), longs: [0, 0, 0], effects: v.state.effects.map(() => 0) }, party: [], pos: [] }, e);
    expect(loadGame(b.c, bytes, 'resume')).toBe(true);
    const got = outcome(b.c, []);
    expect([got.party, got.words, got.longs, got.effects, got.levels]).toEqual([saved.party, saved.words, saved.longs, saved.effects, saved.levels]);
    // positions are handed out again in record order (the game does not save the ORDER arrays)
    expect(got.pos).toEqual(v.party.map((_, i) => i));
  });
  it.skipIf(skip)('null controls', () => {
    const e = env(), v = data!.save.find(x => x.party.length > 0)!;
    const base = runSave(v, e).file;
    expect(runSave({ ...v, seed: v.seed + 1 }, e).file).not.toBe(base);
    expect(runSave({ ...v, config: v.config.map((x, i) => (i === 0 ? x ^ 1 : x)) }, e).file).not.toBe(base);
    expect(runSave({ ...v, state: { ...v.state, words: v.state.words.map((x, i) => (i === 3 ? x ^ 1 : x)) } }, e).file).not.toBe(base);
    const l = data!.load.find(x => x.flag === 1 && !x.missing && x.file!.cut === null)!;
    const good = runLoad(l, e);
    expect(good.ret).toBe(0);
    expect(runLoad(l, e, fileImage({ ...l.file!, cut: saveSize(l.file!.count) - SAVE.member })).ret).toBe(0xffff);
    const changed = fileImage(l.file!).slice(); changed[changed.length - 1]! ^= 1;
    expect(runLoad(l, e, changed).out.party).not.toEqual(good.out.party);
  });
});
