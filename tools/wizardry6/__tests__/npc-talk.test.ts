/**
 * The NPC talk unit (game-rules section 24, pass 19): tools/wizardry6/npc-talk.ts against the game under Unicorn (oracle/npc_talk.py).
 *  - npc-talk-vectors.json: the meeting (LAB_1A1F with LAB_1B2C, LAB_17D9 and the talk unit LAB_1B35 for real) with synthetic fonts,
 *    portraits, word lists, topics and replies; TALK chosen, typed lines, the end verb; stopped at the next menu wait.
 *  - npc-reply-vectors.json: JT -32172 = LAB_1B2D (the script case-6 reply) with a synthetic keyword table.
 *  - npc-talk-retail.json / npc-reply-retail.json: the user's fonts, portraits and messages with made-up typed words (hashes only).
 * Compared: the picture and click regions at every wait, the final picture, the talk unit's globals A4-7872..-7792, a hash of its tables
 * A4-7790..-3246, the attitude bytes, the generator, the sound / delay / script / key-wait log, (reply) the return.
 */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Effect } from '../combat.ts';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { RETAIL_DIR } from '../remake/node-files.ts';
import { dataHunk } from '../remake/image.ts';
import { npcOpen, npcClose, npcMeeting, gameMenu, gamePick, type NpcInput, type NpcWait } from '../npc.ts';
import { talkInit, talk, talkReply, talkUi, openWindow, closeWindow, TALK_TABLES_END, type TalkIO } from '../npc-talk.ts';
import { inputOf } from './screen-vec.ts';

vi.setConfig({ testTimeout: 30_000 });   // whole-screen replays: 4 s alone, more on a busy machine

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
interface Env { files: Record<string, Uint8Array>; tables: (v: any) => number[]; msg: (v: any) => (id: number) => string | undefined }

const logOf = (fx: Effect[]) => fx.flatMap((f): unknown[][] => {
  const h = (s: string, k: number) => parseInt(s.slice(4 * k, 4 * k + 4), 16);
  if (f[0] === 'jt-32634') return [['sound', h(f[1], 0)]];
  if (f[0] === 'LAB_1796') return [['delay', h(f[1], 0)]];
  if (f[0] === 'LAB_1848') return [['script', h(f[1], 0), h(f[1], 1)]];
  if (f[0] === 'LAB_179C') return [['more']];
  return [];
});

/** the run: the meeting (meet) or the case-6 reply (reply), driven by the vector's events */
export function talkRun(v: any, env: Env, mode: 'meet' | 'reply') {
  const msg = env.msg(v);
  const inp = inputOf(v, env.files, env.tables(v), msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries<number>(v.party[i].menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true);
  const np = v.party.length;
  m.w16(A4 - 15306, np);
  inp.party.forEach((p, i) => p.rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b)));
  Buffer.from(v.record, 'hex').forEach((b, k) => m.w8(A4 - 8958 + k, b));
  m.w16(A4 - 8816, v.npc);
  m.w16(A4 - 18598, v.mouse);
  const rng = new W6Rng(v.rng);
  const c = { m, a4: A4, random: (n: number) => rng.random(n) };
  const u = { s, ws, msg };
  const ev: any[] = v.events;
  let e = 0;
  const fx: Effect[] = [];
  const take = (k: string) => { const x = ev[e++]; if (!x || !(k in x)) throw new Error(`${k} wanted at event ${e - 1}`); return x[k]; };
  const tio: TalkIO = { ui: talkUi(s, ws, msg), script: () => take('s') };
  const waits: { pic: string; regions: number[][] }[] = [];
  let ret: number | undefined;
  let g: Generator<NpcWait, unknown, NpcInput>;
  let name: ReturnType<typeof npcOpen> | null = null;
  if (mode === 'meet') {
    m.w16(A4 - 8808, v.bonus); m.w16(A4 - 8814, 0);
    const keys: number[] = v.keys ?? Array.from(msg(0x5dc) ?? '', (ch) => ch.charCodeAt(0));
    [...keys, 0].forEach((x: number, k: number) => m.w8(A4 - 7886 + k, x));
    m.w16(A4 - 10596, 0xffff); m.w16(A4 - 18610, 5); m.w16(A4 - 18608, 5);
    name = npcOpen(u, m, A4);
    talkInit(c, msg);
    g = npcMeeting(c, { menu: gameMenu(c, u), pick: gamePick(c, u), script: () => take('s'), talk: (who) => talk(c, tio, fx, who), ui: u }, fx);
  } else {
    m.w8(A4 - 18592, 0xff);
    talkInit(c, msg);
    openWindow(c, tio);
    g = (function* () { ret = yield* talkReply(c, tio, fx, v.who, v.op, v.arg); closeWindow(c, tio); })();
  }
  let stopped = false;
  for (let r = g.next(); !r.done;) {
    waits.push({ pic: sha(s.indices()), regions: r.value.regions });
    const x = ev[e];
    if (!x) { stopped = true; break; }
    e++;
    if (!('k' in x || 'c' in x)) throw new Error(`input wanted at event ${e - 1}`);
    r = g.next('k' in x ? { key: x.k } : { click: x.c });
  }
  if (!stopped && name) npcClose(u, name);
  const P = (i: number) => A4 - 17922 + 432 * i;
  const tab = new Uint8Array(TALK_TABLES_END + 7790);
  for (let k = 0; k < tab.length; k++) tab[k] = m.u8(A4 - 7790 + k);
  const out: any = {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s], log: logOf(fx),
    talk: Array.from({ length: 41 }, (_, k) => m.u16(A4 - 7872 + 2 * k)), tabsha: sha(tab),
    att: Array.from({ length: np }, (_, i) => m.u8(P(i) + 360 + v.npc)),
  };
  if (mode === 'reply') out.ret = ret;
  return out;
}
const ref = (v: any, mode: string) => {
  const o: any = { events: v.events.length, waits: v.waits, final: v.final, rng_out: v.rng_out, log: v.log, talk: v.talk, tabsha: v.tabsha, att: v.att };
  if (mode === 'reply') o.ret = v.ret;
  return o;
};
const keysOf = (o: any) => (o.ret === undefined ? Object.keys(o).filter((k) => k !== 'ret') : Object.keys(o));
export function talkDiff(v: any, env: Env, mode: 'meet' | 'reply'): string | null {
  try {
    const a = talkRun(v, env, mode), b = ref(v, mode);
    return keysOf(b).find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) ?? null;
  } catch (x) { return String(x); }
}
const same = (v: any, env: Env, mode: 'meet' | 'reply') => talkDiff(v, env, mode) === null;

const load = (f: string, envName: string) => {
  const p = process.env[envName] ?? resolve(ORACLE, f);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};
const synthEnv = (F: any): Env => ({
  files: F ? Object.fromEntries(Object.entries<string>(F.files).map(([k, x]) => [k, new Uint8Array(Buffer.from(x, 'base64'))])) : {},
  tables: (v) => v.tables, msg: (v) => (id: number) => v.msgs?.[String(id)],
});

const MT = load('npc-talk-vectors.json', 'W6_NPC_TALK');
describe.skipIf(!MT)('NPC talk unit LAB_1B35 vs the game (synthetic)', () => {
  const env = synthEnv(MT);
  it('every vector: picture and regions at each wait, the talk state and tables, the log, generator', () => {
    const bad = MT.vectors.map((v: any, i: number) => (same(v, env, 'meet') ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${talkDiff(MT.vectors[i], env, 'meet')}`)).toEqual([]);
    expect(MT.vectors.length).toBeGreaterThanOrEqual(30);
  }, 300_000);
  it('coverage: both input modes, Backspace, a key wait, a script reply, the end verb, a scroll', () => {
    const V = MT.vectors;
    expect(V.some((v: any) => v.mouse === 1) && V.some((v: any) => v.mouse === 0)).toBe(true);
    expect(V.some((v: any) => v.events.some((x: any) => x.k === 8))).toBe(true);
    expect(V.some((v: any) => v.log.some((x: any) => x[0] === 'more'))).toBe(true);
    expect(V.some((v: any) => v.log.some((x: any) => x[0] === 'sound'))).toBe(true);
    expect(V.filter((v: any) => v.talk[(-7810 + 7872) / 2] === 1).length).toBeGreaterThan(5);
    expect(V.some((v: any) => v.events.filter((x: any) => x.k === 13).length > 6)).toBe(true);
  });
  it('coverage: the answers (messages 0x640..0x668) the vectors reach', () => {
    const ids = new Set<number>();
    for (const v of MT.vectors) {
      const e2: Env = { ...env, msg: (x) => (id: number) => { if (id >= 0x640 && id <= 0x668) ids.add(id); return x.msgs?.[String(id)]; } };
      talkRun(v, e2, 'meet');
    }
    // 0x647 is dead code (the branch before it takes every sentence with no verb and no subject); 0x65d has no caller
    expect(ids.size).toBeGreaterThanOrEqual(34);
  }, 120_000);
  it('null controls: the generator, a typed letter, a word list entry', () => {
    const V = MT.vectors;
    const v = V.find((x: any) => x.waits.length > 20)!;
    const t1 = structuredClone(v); t1.rng = [v.rng[0] ^ 1, v.rng[1], v.rng[2]];
    expect(same(t1, env, 'meet')).toBe(false);
    let changed = 0;
    for (const w of V) {
      const t = structuredClone(w);
      const ki = t.events.findIndex((x: any) => 'k' in x && x.k >= 0x41 && x.k <= 0x5a);
      if (ki < 0) continue;
      t.events[ki].k = t.events[ki].k === 0x51 ? 0x52 : 0x51;
      if (!same(t, env, 'meet')) changed++;
    }
    expect(changed).toBeGreaterThan(V.length / 2);
    const t3 = structuredClone(v); t3.msgs[String(0x1bd0 + 1)] = 'QQQQQQQ';
    expect(same(t3, env, 'meet')).toBe(false);
  });
});

const MR = load('npc-reply-vectors.json', 'W6_NPC_REPLY');
describe.skipIf(!MR)('NPC talk reply LAB_1B2D vs the game (synthetic)', () => {
  const env = synthEnv(MR);
  it('every vector: pictures, the return, the log', () => {
    const bad = MR.vectors.map((v: any, i: number) => (same(v, env, 'reply') ? -1 : i)).filter((i: number) => i >= 0);
    expect(bad.map((i: number) => `${i}:${talkDiff(MR.vectors[i], env, 'reply')}`)).toEqual([]);
    expect(MR.vectors.length).toBeGreaterThanOrEqual(20);
  }, 300_000);
  it('coverage: a keyword code, a miss with arg 1, a question asked again', () => {
    const V = MR.vectors;
    expect(V.some((v: any) => v.ret > 1)).toBe(true);
    expect(V.some((v: any) => v.arg === 1 && v.ret === 1)).toBe(true);
    expect(V.some((v: any) => v.arg === 0 && v.events.filter((x: any) => x.k === 13).length > 1)).toBe(true);
  });
  it('null control: the keyword table', () => {
    const v = MR.vectors.find((x: any) => x.ret > 1)!;
    const t = structuredClone(v); t.msgs[String(v.op)] = String.fromCharCode(2) + 'QXQXQX/';
    expect(same(t, env, 'reply')).toBe(false);
  });
});

// the user's files: fonts, portraits, Bane's tables, the messages; made-up typed words only (hashes in the vectors)
const msgPath = resolve('public/assets/wizardry6/amiga/data/messages-full.json');
const listing = existsSync(RETAIL_DIR) ? readdirSync(RETAIL_DIR) : [];
const find = (n: string) => { const f = listing.find((x) => x.toLowerCase() === n.toLowerCase()); return f ? resolve(RETAIL_DIR, f) : undefined; };
const RT = load('npc-talk-retail.json', 'W6_NPC_TALK_RETAIL'), RR = load('npc-reply-retail.json', 'W6_NPC_REPLY_RETAIL');
const haveRetail = ['Bane', 'WFONT0.EGA', 'WFONT1.EGA', 'WFONT2.EGA', 'WFONT3.EGA', 'WFONT4.EGA', 'WPORT1.EGA', 'WPORT2.EGA', 'WPORT3.EGA']
  .every((n) => find(n)) && existsSync(msgPath) && (RT || RR);
describe.skipIf(!haveRetail)('NPC talk unit vs the game (the user\'s files)', () => {
  it('every vector', () => {
    const rf: Record<string, Uint8Array> = {};
    for (const n of ['wfont0', 'wfont1', 'wfont2', 'wfont3', 'wfont4', 'wport1', 'wport2', 'wport3']) rf[`${n}.ega`] = new Uint8Array(readFileSync(find(`${n}.ega`)!));
    const data = dataHunk(new Uint8Array(readFileSync(find('Bane')!)));
    const tables = Array.from({ length: 16 }, (_, k) => (data[0x7ffe - 30602 + 2 * k]! << 8) | data[0x7ffe - 30602 + 2 * k + 1]!);
    const msgs = (JSON.parse(readFileSync(msgPath, 'utf8')) as { messages: Record<string, string> }).messages;
    const env: Env = { files: rf, tables: () => tables, msg: (v) => (id: number) => v.msgsExtra?.[String(id)] ?? msgs[String(id)] };
    for (const [R, mode] of [[RT, 'meet'], [RR, 'reply']] as const) {
      if (!R) continue;
      const bad = R.vectors.map((v: any, i: number) => (same(v, env, mode) ? -1 : i)).filter((i: number) => i >= 0);
      expect(bad.map((i: number) => `${mode} ${i}:${talkDiff(R.vectors[i], env, mode)}`)).toEqual([]);
    }
  }, 300_000);
});
