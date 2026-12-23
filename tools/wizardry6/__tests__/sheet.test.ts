/**
 * The character sheet (REVIEW; game-rules sections 32 to 34, passes 27 to 29): tools/wizardry6/sheet.ts, sheet-magic.ts, sheet-skill.ts,
 * sheet-edit.ts and levelup.ts against the game under Unicorn (oracle/sheet.py).
 *  - sheet-vectors.json: LAB_1294 whole with LAB_14FE and its commands running for real. Synthetic
 *    fonts, portraits, tables, messages, class tables, item and spell records, parties.
 *  - sheet-train-vectors.json: the same, aimed at SKILL and EDIT (`--train`); synthetic profession, race, class and skill-page strings.
 *  - levelup-vectors.json: state 0x16, LAB_1705 whole (`--levels`); synthetic XP thresholds.
 *  - sheet-train-retail.json, levelup-retail.json: the user's strings, fonts, portraits, tables and messages (hashes only).
 *  - sheet-magic-vectors.json: the same, aimed at SPELL and USE (`sheet.py --magic`).
 *  - sheet-retail.json, sheet-magic-retail.json: the user's fonts, portraits, tables, messages, class and spell tables (hashes only; items
 *    and parties made up).
 * Compared: the picture and click regions at every input wait, the final picture, the generator, the log, the party records, the globals, the
 * party effect words, the two flag tables.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { codeHunk, dataHunk } from '../remake/image.ts';
import { readEquipTables } from '../equip.ts';
import { readSheetClassTables } from '../sheet-edit.ts';
import { same, sheetDiff, type Env } from './sheet-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const synthEnv = (set: any): Env => ({
  files: set ? Object.fromEntries(Object.entries<string>(set.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
  tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
});
const MT = load('sheet-vectors.json', 'W6_SHEET');
describe.skipIf(!MT)('the character sheet vs the game (synthetic)', () => {
  const env = synthEnv(MT);
  it('every vector: pictures and regions, records, globals, generator, log', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(MT.vectors[i], env)}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(50);
  }, 600_000);
  it('coverage: keyboard and mouse, the restricted states, sounds, a merge', () => {
    const V: any[] = MT.vectors;
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
    for (const s of [4, 5, 13]) expect(V.some((v) => v.state2 === s), `state ${s}`).toBe(true);
    const logged = (t: string) => V.some((v) => v.log.some((x: any) => x[0] === t));
    for (const t of ['sound', 'delay']) expect(logged(t), t).toBe(true);
    for (const p of ['line', 'press']) expect(V.some((v) => v.events.some((e: any) => (p === 'line' ? e.k === 8 : e.c !== undefined))), p).toBe(true);
  });
  it('null controls: the member, the item records, the stack kinds, the input, a message', () => {
    const V: any[] = MT.vectors;
    const multi = V.find((v) => v.party.length > 2 && v.waits.length > 6)!;
    const t1 = structuredClone(multi); t1.member = (t1.member + 1) % t1.party.length;
    expect(same(t1, env)).toBe(false);
    const listed = V.find((v) => v.party[v.member].menu['428'] > 1)!;
    const t2 = structuredClone(listed); for (const k of Object.keys(t2.items)) t2.items[k] = `58${t2.items[k].slice(2)}`;
    expect(same(t2, env)).toBe(false);
    const t3 = structuredClone(listed); t3.stack = t3.stack.map((x: number) => 1 - x);
    expect(same(t3, env)).toBe(false);
    const t4 = structuredClone(multi); t4.events = t4.events.slice(0, -1);
    expect(same(t4, env)).toBe(false);
    const t5 = structuredClone(multi); t5.msgs['201'] = `${t5.msgs['201']}Q`;
    expect(same(t5, env)).toBe(false);
  }, 300_000);
});

const MG = load('sheet-magic-vectors.json', 'W6_SHEET_MAGIC');
describe.skipIf(!MG)('the sheet\'s SPELL and USE vs the game (synthetic)', () => {
  const env = synthEnv(MG);
  it('every vector: pictures and regions, records, effects, flags, globals, generator, log', () => {
    const bad = MG.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(MG.vectors[i], env)}`)).toEqual([]);
    expect(MG.vectors.length).toBeGreaterThanOrEqual(60);
  }, 600_000);
  it('coverage: casts that change points, effects, flags and targets, both input modes, the browse-only state, every use kind', () => {
    const V: any[] = MG.vectors;
    const cases = new Set<string>(V.flatMap((v) => v.cases));
    for (const k of ['cast0', 'cast1', 'identify', 'identifyfail', 'learned', 'page', 'effect54', 'effect73', ...[0, 1, 2, 3, 4, 5, 6, 7].map((n) => `usekind${n}`)]) expect(cases.has(k), k).toBe(true);
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
    expect(V.some((v) => v.state2 !== 5)).toBe(true);
    expect(V.some((v) => JSON.stringify(v.effects) !== JSON.stringify(v.effectsOut))).toBe(true);
    expect(V.some((v) => v.globals[8] !== v.target)).toBe(true);
    expect(V.some((v) => v.log.some((x: any) => x[0] === 'delay'))).toBe(true);
    expect(V.some((v) => v.rng.join() !== v.rng_out.join())).toBe(true);
  });
  it('null controls: the spell table, the generator, the item records, the input, a message', () => {
    const V: any[] = MG.vectors;
    const cast = V.find((v) => v.rng.join() !== v.rng_out.join() && JSON.stringify(v.effects) !== JSON.stringify(v.effectsOut))!;
    const t1 = structuredClone(cast); t1.spells = Buffer.from(Buffer.from(t1.spells, 'hex').map((b, k) => (k % 6 === 2 ? b + 1 : b))).toString('hex');
    expect(same(t1, env)).toBe(false);
    const t2 = structuredClone(cast); t2.rng = [t2.rng[0] + 1, t2.rng[1], t2.rng[2]];
    expect(same(t2, env)).toBe(false);
    const t3 = structuredClone(cast); t3.effects = t3.effects.map((x: number) => x ^ 1);
    expect(same(t3, env)).toBe(false);
    const t4 = structuredClone(cast); t4.events = t4.events.slice(0, -1);
    expect(same(t4, env)).toBe(false);
    const t5 = structuredClone(cast); t5.msgs['700'] = `${t5.msgs['700']}Q`;
    expect(same(t5, env)).toBe(false);
    // at least one vector whose outcome depends on the items' use byte (+69)
    const used = V.filter((v) => v.focus.includes(6));
    expect(used.some((v) => { const t = structuredClone(v); for (const k of Object.keys(t.items)) t.items[k] = `${t.items[k].slice(0, 138)}07${t.items[k].slice(140)}`; return !same(t, env); })).toBe(true);
  }, 300_000);
});

const FX = load('sheet-effect-vectors.json', 'W6_SHEET_EFFECT');
describe.skipIf(!FX)('the sheet\'s effects aimed (30, 53, 57, 80, 81) vs the game (synthetic)', () => {
  it('every vector', () => {
    const env = synthEnv(FX);
    const bad = FX.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(FX.vectors[i], env)}`)).toEqual([]);
    for (const k of [30, 53, 57, 80, 81]) expect(FX.vectors.some((v: any) => v.cases.includes(`effect${k}`)), `effect${k}`).toBe(true);
  }, 300_000);
});

const TR = load('sheet-train-vectors.json', 'W6_SHEET_TRAIN');
describe.skipIf(!TR)('the sheet\'s SKILL and EDIT vs the game (synthetic)', () => {
  const env = synthEnv(TR);
  it('every vector: pictures and regions, records, globals, generator, log', () => {
    const bad = TR.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(TR.vectors[i], env)}`)).toEqual([]);
    expect(TR.vectors.length).toBeGreaterThanOrEqual(24);
  }, 600_000);
  it('coverage: the skill pages, rename, portraits, a profession change with its EQUIP, both input modes', () => {
    const V: any[] = TR.vectors;
    const cases = new Set<string>(V.flatMap((v) => v.cases));
    for (const k of ['skills', 'rename', 'portrait', 'profession', 'changed']) expect(cases.has(k), k).toBe(true);
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
  });
  it('null controls: the profession strings, the skill page strings, the input', () => {
    const V: any[] = TR.vectors;
    const changed = V.filter((v) => v.cases.includes('changed'));
    const t1 = (v: any) => { const t = structuredClone(v); t.strings.prof = t.strings.prof.map(() => ['ZZZZZZZ']); return t; };
    expect(changed.some((v) => !same(t1(v), env))).toBe(true);
    const skills = V.find((v) => v.cases.includes('skills'))!;
    const t2 = structuredClone(skills); t2.strings.skillAvail = t2.strings.skillAvail.map((c: string[]) => c.map((x) => '0'.repeat(x.length)));
    expect(same(t2, env)).toBe(false);
    const t3 = structuredClone(skills); t3.events = t3.events.slice(0, -1);
    expect(same(t3, env)).toBe(false);
  }, 300_000);
});

const LV = load('levelup-vectors.json', 'W6_LEVELUP');
describe.skipIf(!LV)('the level-up screens vs the game (synthetic)', () => {
  const env = synthEnv(LV);
  it('every vector: pictures and regions, records, globals, generator, log', () => {
    const bad = LV.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(LV.vectors[i], env)}`)).toEqual([]);
    expect(LV.vectors.length).toBeGreaterThanOrEqual(30);
  }, 600_000);
  it('coverage: levels gained, points spent, spell picks, realm pools, both input modes', () => {
    const V: any[] = LV.vectors;
    const cases = new Set<string>(V.flatMap((v) => v.cases));
    for (const k of ['levelup', 'spend', 'levelspell', 'levelspellpick', 'realmgain']) expect(cases.has(k), k).toBe(true);
    expect(new Set(V.map((v) => v.mouse))).toEqual(new Set([0, 1]));
    expect(V.some((v) => !v.cases.includes('levelup'))).toBe(true);
  });
  it('null controls: the thresholds, the generator, the spell table, the input, a message', () => {
    const V: any[] = LV.vectors;
    const up = V.find((v) => v.cases.includes('levelspellpick') && v.cases.includes('spend'))!;
    const t1 = structuredClone(up); t1.xp = t1.xp.map((t: number[]) => t.map(() => 0x7fffffff));
    expect(same(t1, env)).toBe(false);
    const t2 = structuredClone(up); t2.rng = [t2.rng[0] + 1, t2.rng[1], t2.rng[2]];
    expect(same(t2, env)).toBe(false);
    const t3 = structuredClone(up); t3.spells = Buffer.from(Buffer.from(t3.spells, 'hex').map((b, k) => (k % 6 === 1 ? b + 1 : b))).toString('hex');
    expect(same(t3, env)).toBe(false);
    const t4 = structuredClone(up); t4.events = t4.events.slice(0, -1);
    expect(same(t4, env)).toBe(false);
    const t5 = structuredClone(up); t5.msgs['606'] = `Q${t5.msgs['606']}`;
    expect(same(t5, env)).toBe(false);
  }, 300_000);
});

const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('sheet-retail.json', 'W6_SHEET_RETAIL');
const RM = load('sheet-magic-retail.json', 'W6_SHEET_MAGIC_RETAIL');
const RTR = load('sheet-train-retail.json', 'W6_SHEET_TRAIN_RETAIL');
const RLV = load('levelup-retail.json', 'W6_LEVELUP_RETAIL');
const haveFiles = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath);
describe.skipIf(!haveFiles || !RT || !RM)('the character sheet vs the game (the user\'s files)', () => {
  it.each([['REVIEW', RT, 20], ['SPELL and USE', RM, 20], ['SKILL and EDIT', RTR, 15], ['level-up', RLV, 15]] as const)('every vector: %s', (_name, set: any, least) => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const bane = new Uint8Array(readFileSync(find('Bane')!));
    const data = dataHunk(bane), code = codeHunk(bane);
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const ac = code.subarray(0x393f2, 0x393f6);
    const equip = readEquipTables(code);
    const env: Env = { files: rf, tables: () => tables, data, msg: () => (id: number) => msgs[String(id)], equip: () => equip, classes: () => readSheetClassTables(code), ac: ac.slice(0, ac.indexOf(0) < 0 ? 4 : ac.indexOf(0)) };
    const bad = set.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${sheetDiff(set.vectors[i], env)}`)).toEqual([]);
    expect(set.vectors.length).toBeGreaterThanOrEqual(least);
  }, 600_000);
});
