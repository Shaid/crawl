/**
 * The party menu (game-rules section 35, pass 30): Bane's LAB_043B and LAB_036F under the Unicorn harness (oracle/partymenu.py) against
 * tools/wizardry6/party-menu.ts.
 *  - partymenu-vectors.json: synthetic fonts, portraits, text, cels, picture files, tables and roster (no retail bytes).
 *  - partymenu-retail.json: the user's fonts, portraits, text, mazedata, pictures and tables (hashes and numbers only; skipped without data/).
 * Each menu vector replays its script (idle passes, keys, clicks); compared: the display and the region table at every input wait, the display at the end,
 * the party memory, the roster flags and the state. Door vectors compare the display at every frame and at the end.
 * Null controls: an idle pass, a key, a click, a picture-position byte and a roster flag each change the result.
 * Full sets (oracle/generated/, gitignored): W6_PARTYMENU=<file> / W6_PARTYMENU_RETAIL=<file> npx vitest run tools/wizardry6/__tests__/partymenu.test.ts
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { W6Fonts, W6Screen, setupWindows, loadPortrait, statusTablesFrom } from '../screen.ts';
import { celsFromMazedata, type W6Cels } from '../msgwin.ts';
import { Mem } from '../combat.ts';
import { dataHunk } from '../remake/image.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { MD, type MenuInput } from '../combat-menu.ts';
import { PM, partyMenu, doorOpening, idleTick, pictureBank, pictureStart, type PmCtx, type PmPictures } from '../party-menu.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));

type Ev = { i: number; w?: { pic: string; regions: number[][] } } & ({ k: number } | { c: [number, number] });
interface Vec {
  party: number[]; pos: number[]; flags: number[]; records: Record<string, string>; mouse: number; slots: number;
  keys?: number[]; msgs?: Record<string, string>; cels?: { dirs: { w: number; h: number; data: string }[]; compose: Record<string, number[]> };
  pics?: Record<string, string>; section8?: Record<string, string>; doorStep?: number; icons?: number[];
  events: Ev[]; done: boolean; frames: [number, string][];
  out: { state: number; state2: number; member: number; count: number; list: number[]; pos: number[]; flags: number[]; party: string[]; log: (string | number)[][]; final?: string; tick?: number; toggle?: number; x?: number; y?: number };
}
interface File { retail: boolean; files?: Record<string, string>; menu: Vec[]; doors: Vec[] }

const path = (env: string, n: string) => (process.env[env] ? resolve(process.env[env]!) : resolve(ORACLE, n));

function userFiles(): Record<string, Uint8Array> {
  return Object.fromEntries(readdirSync(RETAIL_DIR, { withFileTypes: true }).filter(e => e.isFile()).map(e => [e.name.toLowerCase(), new Uint8Array(readFileSync(resolve(RETAIL_DIR, e.name)))]));
}

interface Env { fonts: () => W6Fonts; wport: Uint8Array[]; msgs: (v: Vec) => (id: number) => string | undefined; cels: (v: Vec) => W6Cels; bank: (v: Vec) => PmPictures; data?: Uint8Array }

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
  };
}

function setup(v: Vec, env: Env) {
  const msg = env.msgs(v), fonts = env.fonts();
  const s = new W6Screen(fonts), ws = setupWindows(s);
  const m = new Mem({}, true);
  env.data?.forEach((b, i) => m.w8(A4 - 0x7ffe + i, b));
  if (v.doorStep !== undefined) m.w16(A4 + PM.doorStep, v.doorStep & 0xffff);
  const icons = v.icons ?? Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k));
  v.flags.forEach((f, i) => m.w8(A4 + PM.flags + i, f));
  m.w16(A4 + PM.slots, v.slots); m.w16(A4 + PM.count, v.party.length);
  v.party.forEach((slot, i) => {
    const rec = unhex(v.records[String(slot)]!);
    m.w16(A4 + PM.list + 2 * i, slot); m.w16(A4 + PM.pos + 2 * i, v.pos[i]!);
    rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b));
    loadPortrait(fonts, env.wport, rec[412]!, v.pos[i]!);
  });
  m.w16(A4 + MD.mouse, v.mouse); m.w16(A4 + PM.state, 0xffff); m.w16(A4 + PM.state2, 0); m.w16(A4 + PM.member, 0x7777);
  const c: PmCtx = {
    s, ws, m, a4: A4, msg, tables: statusTablesFrom(icons), cels: env.cels(v), pics: env.bank(v),
    record: slot => (v.records[String(slot)] ? unhex(v.records[String(slot)]!) : new Uint8Array(432)),
    portrait: (id, pos) => loadPortrait(fonts, env.wport, id, pos),
  };
  return c;
}

function runMenu(v: Vec, env: Env) {
  const c = setup(v, env);
  c.s.flush();
  const gen = partyMenu(c);
  const next = (input?: MenuInput) => { let r = gen.next(input!); while (!r.done && r.value.kind === 'loop') r = gen.next(undefined as never); return r; };
  let r = next();
  const waits: { pic: string; regions: number[][] }[] = [];
  for (const ev of v.events) {
    if (r.done || r.value.kind !== 'input') break;
    waits.push({ pic: sha(c.s.indices()), regions: r.value.regions });
    for (let i = 0; i < ev.i; i++) idleTick(c);
    const inp: MenuInput = 'k' in ev ? { key: ev.k } : { click: ev.c };
    r = next(inp);
  }
  const log: (string | number)[][] = [];
  if (r.done && (r.value.item === 'start' || r.value.item === 'resume')) log.push(['enter', r.value.item === 'start' ? 0 : 1]);
  if (r.done) c.s.flush();
  const g = (d: number) => c.m.u16(A4 + d), n = g(PM.count);
  return {
    waits, done: !!r.done,
    out: {
      // the start and resume items hand over to LAB_03CD, which the harness stubs: it leaves the menu with state 6
      state: log.length ? 6 : g(PM.state), state2: g(PM.state2), member: g(PM.member), count: n,
      list: Array.from({ length: n }, (_, i) => g(PM.list + 2 * i)), pos: Array.from({ length: n }, (_, i) => g(PM.pos + 2 * i)),
      flags: Array.from({ length: 16 }, (_, i) => c.m.u8(A4 + PM.flags + i)),
      party: Array.from({ length: n }, (_, i) => sha(Uint8Array.from({ length: 432 }, (_, k) => c.m.u8(A4 - 17922 + 432 * i + k)))),
      log, ...(r.done ? { final: sha(c.s.indices()) } : {}),
    },
  };
}
const wantMenu = (v: Vec) => ({ waits: v.events.map(e => e.w!), done: v.done, out: v.out });

function runDoors(v: Vec, env: Env) {
  const c = setup(v, env);
  // LAB_036E on the screen as the harness leaves it: the menu's preamble up to its first wait draws the same picture
  pictureStart(c);
  c.s.flush();
  const frames: [number, string][] = [];
  for (const st of doorOpening(c)) if (st.kind === 'frame') frames.push([st.sound, sha(c.s.indices())]);
  return { frames, out: { final: sha(c.s.indices()), tick: c.m.u16(A4 + PM.tick), toggle: c.m.u16(A4 + PM.toggle), x: c.m.u16(A4 + PM.doorX), y: c.m.u16(A4 + PM.doorY) } };
}

function suite(name: string, file: string, env: (f: File) => Env, skip: boolean) {
  describe.skipIf(skip)(name, () => {
    const f = (skip ? { retail: false, menu: [], doors: [] } : JSON.parse(readFileSync(file, 'utf8'))) as File;
    const e = skip ? (undefined as never) : env(f);
    it(`menu: ${f.menu.length} vectors`, () => {
      for (const [k, v] of f.menu.entries()) {
        const got = runMenu(v, e);
        // the harness's log has the enter call only (sounds aside)
        const want = wantMenu(v);
        want.out = { ...want.out, log: want.out.log.filter(l => l[0] === 'enter') };
        expect({ k, ...got }).toEqual({ k, ...want });
      }
    }, 120_000);
    it('null controls: an idle pass, a key, a click, a picture place and a roster flag each change the result', () => {
      const clone = (v: Vec): Vec => structuredClone(v);
      const differs = (v: Vec, change: (v: Vec) => void, env2: Env = e) => { const x = clone(v); change(x); return JSON.stringify(runMenu(x, env2)) !== JSON.stringify(runMenu(v, e)); };
      const some = (name: string, pick: (v: Vec) => boolean, change: (v: Vec) => void, env2?: Env) =>
        expect({ name, seen: f.menu.filter(pick).slice(0, 20).some(v => differs(v, change, env2)) }).toEqual({ name, seen: true });
      some('idle', v => v.events.length > 1, v => { v.events[1]!.i += 10; });
      some('key', v => v.events.some(x => 'k' in x), v => { const at = v.events.findIndex(y => 'k' in y); v.events.splice(at, 1); });
      some('click', v => v.events.some(x => 'c' in x), v => { const x = v.events.find(y => 'c' in y) as Ev & { c: [number, number] }; x.c = [319, 0]; });
      some('flag', v => v.flags.includes(1), v => { v.flags = v.flags.map(x => (x === 1 ? 0 : x)); });
      const moved: Env = { ...e, bank: v => { const p = e.bank(v); const rec4 = Uint8Array.from(p.rec4); rec4[8] = rec4[8]! + 8; return { ...p, rec4 }; } };
      some('picture place', v => v.events.length > 0, () => {}, moved);
    }, 120_000);
    it(`doors: ${f.doors.length} vectors`, () => {
      for (const [k, v] of f.doors.entries()) expect({ k, ...runDoors(v, e) }).toEqual({ k, frames: v.frames, out: v.out });
    });
  });
}

const synth = path('W6_PARTYMENU', 'partymenu-vectors.json'), retail = path('W6_PARTYMENU_RETAIL', 'partymenu-retail.json');
suite('party menu vs the game (synthetic)', synth, synthEnv, !existsSync(synth));
suite('party menu vs the game (the user’s data, hashes)', retail, retailEnv, !existsSync(retail) || !existsSync(resolve(RETAIL_DIR, 'Bane')));
