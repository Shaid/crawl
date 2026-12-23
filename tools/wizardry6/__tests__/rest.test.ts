/**
 * The rest screen (game-rules section 39, pass 33): Bane's LAB_0808 with its wait LAB_0784 under the Unicorn harness (oracle/rest.py) against
 * tools/wizardry6/rest-screen.ts over itemuse.ts `restMinutes`.
 *  - restscreen-vectors.json: synthetic fonts, portraits, party, text and tables (no retail bytes); restscreen-retail.json: the user's fonts, portraits, tables and
 *    message (hashes and numbers only; skipped without data/).
 * Compared: the display at every minute's wait and at the end, the result, the passes run, the generator, the log (view redraws, sounds), the party
 * records, the clock and the globals. Null controls: the generator, the ending pass and a party byte each change the result.
 * Full sets (oracle/generated/, gitignored): W6_REST=<file> / W6_REST_RETAIL=<file> npx vitest run tools/wizardry6/__tests__/rest.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { W6Fonts, W6Screen, setupWindows, loadPortrait, statusTablesFrom, memberBox, exploreScreen } from '../screen.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { restScreen } from '../rest-screen.ts';
import type { Ctx } from '../planner.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);

interface Vec {
  party: { name: string; portrait: number; class: number; cond: number; hp: number; hpMax: number; st: number; stMax: number; c292: number; c293: number; timers: number[]; hands: number[]; items: [number, number][]; menu: Record<string, number> }[];
  pos: number[]; msgs?: Record<string, string>; tables?: number[];
  rng: [number, number, number]; clock: number[]; effects: number[]; tick: number; torch: number; at: number | null; how: 'return' | 'click' | 'other';
  out: { ret: number; pic: string; minutes: string[]; passes: number; rng: number[]; log: (string | number)[][]; party: string[]; globals: number[]; longs: number[]; effects: number[] };
}
interface File { retail: boolean; files?: Record<string, string>; rest: Vec[] }

/** screen.py's member_bytes */
function record(m: Vec['party'][number]): Uint8Array {
  const b = new Uint8Array(432), d = new DataView(b.buffer);
  [...m.name].forEach((ch, k) => { b[k] = ch.charCodeAt(0); });
  [m.hp, m.hpMax, m.st, m.stMax].forEach((v, k) => d.setInt16(24 + 2 * k, v));
  m.items.forEach(([id, icon], s) => { d.setUint16(64 + 8 * s, id); b[69 + 8 * s] = icon; });
  b[272] = m.hands[0]!; b[273] = m.hands[1]!;
  m.timers.forEach((t, k) => { b[290 + k] = t; });
  b[292] = m.c292; b[293] = m.c293; b[412] = m.portrait; b[415] = m.class; b[417] = m.cond;
  for (const [off, v] of Object.entries(m.menu)) b[Number(off)] = v;
  return b;
}

const path = (env: string, n: string) => (process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n));
function userFiles(): Record<string, Uint8Array> {
  return Object.fromEntries(readdirSync(RETAIL_DIR, { withFileTypes: true }).filter(e => e.isFile()).map(e => [e.name.toLowerCase(), new Uint8Array(readFileSync(resolve(RETAIL_DIR, e.name)))]));
}

function env(f: File) {
  const files = f.retail ? userFiles() : Object.fromEntries(Object.entries(f.files!).map(([k, s]) => [k, new Uint8Array(Buffer.from(s, 'base64'))]));
  const msgs = f.retail ? (JSON.parse(readFileSync(resolve(RETAIL_DIR, '../../../public/assets/wizardry6/amiga/data/messages-full.json'), 'utf8')).messages as Record<string, string>) : null;
  return {
    wfont: [0, 1, 2, 3, 4].map(k => files[`wfont${k}.ega`]!), wport: [1, 2, 3].map(k => files[`wport${k}.ega`]!),
    msg: (v: Vec) => (id: number) => (msgs ?? v.msgs!)[String(id)],
    data: f.retail ? dataHunk(files['bane']!) : dataHunk(userFiles()['bane']!),
  };
}

function run(v: Vec, e: ReturnType<typeof env>) {
  const fonts = new W6Fonts({ wfont: e.wfont }), s = new W6Screen(fonts), ws = setupWindows(s);
  const m = new Mem({}, true);
  e.data.forEach((b, i) => m.w8(A4 - 0x7ffe + i, b));
  if (v.tables) v.tables.forEach((w, k) => m.w16(A4 - 30602 + 2 * k, w));
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k)));
  m.w16(A4 - 15306, v.party.length);
  const recs = v.party.map(record);
  recs.forEach((rec, i) => {
    rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b));
    m.w16(A4 - 15318 + 2 * i, v.pos[i]!);
    loadPortrait(fonts, e.wport, rec[412]!, v.pos[i]!);
  });
  const msg = e.msg(v);
  exploreScreen(s, ws, msg);
  recs.forEach((rec, i) => memberBox(s, ws, i, rec, v.pos[i]!, tables));
  v.effects.forEach((x, k) => m.w16(A4 - 18138 + 2 * k, x));
  const w32 = (a: number, x: number) => { m.w16(a, x >>> 16); m.w16(a + 2, x & 0xffff); };
  v.clock.forEach((x, k) => w32(A4 + [-18302, -18298, -18294][k]!, x));
  m.w16(A4 - 11722, v.tick); m.w16(A4 - 11736, v.torch); m.w16(A4 - 18610, 5); m.w16(A4 - 10886, 0);
  s.flush();
  const rng = new W6Rng(v.rng), fx: [string, string][] = [];
  const g = restScreen({ ctx: { m, rng, a4: A4 } as unknown as Ctx, s, ws, tables, msg, fx });
  const minutes: string[] = [];
  let n = 0, inMinute = 0;
  let ret = -1;
  for (let r = g.next(); ;) {
    if (r.done) { ret = r.value; break; }
    if (r.value.kind === 'pass' && inMinute++ === 0) minutes.push(sha(s.indices()));
    if (r.value.kind === 'poll') inMinute = 0;
    const hit = v.at === n && (v.how === 'return' || (v.how === 'click' && r.value.kind === 'pass'));
    n++;
    r = g.next(hit);
  }
  s.flush();
  const log = fx.flatMap(([name, hex]) => (name === 'jt-32358' ? [['view']] : name === 'jt-32634' || name === 'LAB_072B' ? [['sound', parseInt(hex.slice(0, 4), 16)]] : []));
  return {
    ret, pic: sha(s.indices()), minutes, passes: n, rng: [...rng.s], log,
    party: recs.map((_, i) => sha(Uint8Array.from({ length: 432 }, (_, k) => m.u8(A4 - 17922 + 432 * i + k)))),
    globals: [-10886, -11736, -11722, -18610].map(d => m.u16(A4 + d)),
    longs: [-18302, -18298, -18294].map(d => ((m.u16(A4 + d) << 16) | m.u16(A4 + d + 2)) >>> 0),
    effects: Array.from({ length: 11 }, (_, k) => m.u16(A4 - 18138 + 2 * k)),
  };
}

const SETS: [string, string, boolean][] = [['synthetic', path('W6_REST', 'restscreen-vectors.json'), false], ['retail-input', path('W6_REST_RETAIL', 'restscreen-retail.json'), true]];

describe.each(SETS)('W6 rest screen: %s', (_name, file) => {
  // both sets read the class tables of the user's Bane
  const skip = !existsSync(file) || !existsSync(resolve(RETAIL_DIR, 'Bane'));
  const data = skip ? null : (JSON.parse(readFileSync(file, 'utf8')) as File);
  it.skipIf(skip)('the screens, the generator and the memory equal the game', () => {
    const e = env(data!);
    for (const [k, v] of data!.rest.entries()) expect({ k, ...run(v, e) }).toEqual({ k, ...v.out });
  });
  it.skipIf(skip)('null controls', () => {
    const e = env(data!), v = data!.rest.find(x => x.at === null)!;
    const base = run(v, e);
    expect(run({ ...v, rng: [v.rng[0] + 1, v.rng[1], v.rng[2]] }, e).rng).not.toEqual(base.rng);
    expect(run({ ...v, at: 3, how: 'return' }, e).passes).toBeLessThan(base.passes);
    expect(run({ ...v, party: v.party.map((p, i) => (i ? p : { ...p, menu: { ...p.menu, '306': p.menu['306']! + 1 } })) }, e).party).not.toEqual(base.party);
  });
});
