/**
 * The NPC meeting's TRADE, STEAL, SPELL and USE options (game-rules section 25, pass 20): tools/wizardry6/npc-trade.ts and npc-magic.ts
 * against the game under Unicorn (oracle/npc_trade.py).
 *  - npc-trade-vectors.json: the meeting LAB_1A1F with the options for real, synthetic fonts, portraits, tables, messages, items and stock;
 *    stopped at the meeting menu after one to three actions.
 *  - npc-trade-retail.json: the user's fonts, portraits, tables and messages (hashes only; items, stock and inventories made up).
 * Compared: the picture and click regions at every input wait, the final picture, the generator, the log (sounds, pauses, scripts, the
 * NPC's triggers with their arguments, item reads, hand resets), the party records, the NPC record, the stock words, the globals A4-8808,
 * -8804, -8802, -9760 and the party effects A4-18138..-18118. The harness's pause LAB_1796 is a 'delay' wait here, answered with a tick.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { same, tradeDiff, type Env } from './npc-trade-run.ts';

const ORACLE = resolve(__dirname, '../oracle');
const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const MT = load('npc-trade-vectors.json', 'W6_NPC_TRADE');
describe.skipIf(!MT)('NPC TRADE / STEAL / SPELL / USE vs the game (synthetic)', () => {
  const env: Env = {
    files: MT ? Object.fromEntries(Object.entries<string>(MT.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
    tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
  };
  it('every vector: pictures and regions at each wait, the records, stock, globals, generator, log', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${tradeDiff(MT.vectors[i], env)}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(40);
  }, 600_000);
  it('coverage: buy, sell, gift, refusals, steal outcomes, spells, use', () => {
    const V: any[] = MT.vectors;
    const ev = (n: number) => V.filter((v) => v.log.some((x: any) => x[0] === 'event' && x[2] === n)).length;
    for (const n of [1, 2, 3, 4, 10]) expect(ev(n), `event ${n}`).toBeGreaterThan(0);
    const stockChanged = V.filter((v) => JSON.stringify(v.stock.map((x: number) => x & 0xffff)) !== JSON.stringify(v.stockOut)).length;
    expect(stockChanged).toBeGreaterThan(2);
    expect(V.some((v) => v.mouse === 1) && V.some((v) => v.mouse === 0)).toBe(true);
    expect(V.filter((v) => v.log.some((x: any) => x[0] === 'delay')).length).toBeGreaterThan(5);
    expect(V.filter((v) => JSON.stringify(v.effects.map((x: number) => x & 0xffff)) !== JSON.stringify(v.effectsOut)).length).toBeGreaterThan(0);
  });
  it('null controls: the generator, a key, an item price, the sell percentage', () => {
    const V: any[] = MT.vectors;
    const big = V.filter((v) => v.waits.length > 8);
    let changed = 0;
    for (const v of big.slice(0, 10)) { const t = structuredClone(v); t.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]]; if (!same(t, env)) changed++; }
    expect(changed).toBeGreaterThan(5);
    const bought = V.find((v) => v.log.some((x: any) => x[0] === 'event' && x[2] === 4))!;
    const t2 = structuredClone(bought);
    for (const k of Object.keys(t2.items)) { const b = Buffer.from(t2.items[k], 'hex'); b[19] ^= 1; t2.items[k] = b.toString('hex'); }
    expect(same(t2, env)).toBe(false);
    const sold = V.find((v) => v.log.some((x: any) => x[0] === 'event' && x[2] === 3))!;
    const t3 = structuredClone(sold);
    const rec = Buffer.from(t3.record, 'hex'); rec[116 + 1] ^= 7; t3.record = rec.toString('hex');
    expect(same(t3, env)).toBe(false);
  }, 300_000);
});

// the user's fonts, portraits, Bane's tables and messages; items, stock, inventories made up (hashes only in the vectors)
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('npc-trade-retail.json', 'W6_NPC_TRADE_RETAIL');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && RT;
describe.skipIf(!haveRetail)('NPC TRADE / STEAL / SPELL / USE vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = { files: rf, tables: () => tables, data, msg: (v) => (id: number) => v.msgsExtra?.[String(id)] ?? msgs[String(id)] };
    const bad = RT.vectors.map((v: any, i: number) => (same(v, env) ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${tradeDiff(RT.vectors[i], env)}`)).toEqual([]);
  }, 600_000);
});
