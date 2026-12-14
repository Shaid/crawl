/**
 * The NPC meeting with its scene live (game-rules 28.4, w6-npc-scene-rng): oracle/npc_scene.py meeting runs LAB_1A1F whole on the play screen with
 * LAB_194A (picture, LAB_1709, sound choice, slide-in), the frame machine LAB_1769 in the input waits and the slide-out LAB_1776(1) as the game's
 * code (synthetic fonts, pictures and records: oracle/npc-scene-meeting-vectors.json). The port runs the meeting (npc.ts) with the scene hooks of
 * remake/npc-run.ts `liveScene` on the meeting's generator, drawing on the same screen: the generator, picture and regions at every input wait, the
 * scene's memory and the generator at the end must be the game's.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mem } from '../combat.ts';
import { W6Rng } from '../rules.ts';
import { renderPlayScreen } from '../screen.ts';
import { centred } from '../msgwin.ts';
import { D, SEC8_SIZE, W6PicBank, type W6SceneCtx } from '../combat-screen.ts';
import { SD, npcSound } from '../npc-scene.ts';
import { npcOpen, npcClose, npcMeeting, gameMenu, type NpcInput, type NpcWait } from '../npc.ts';
import { liveScene } from '../remake/npc-run.ts';
import { inputOf } from './screen-vec.ts';

const ORACLE = resolve(__dirname, '../oracle');
const A4 = 0x167ffe;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
const hex = (m: Mem, a: number, n: number) => Array.from({ length: n }, (_, i) => m.u8(a + i).toString(16).padStart(2, '0')).join('');
const b64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const path = process.env.W6_NPC_SCENE_MEETING ?? resolve(ORACLE, 'npc-scene-meeting-vectors.json');
const F = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;

function background(seed: number): Uint8Array {
  const out = new Uint8Array(4 * 8000);
  for (let p = 0; p < 4; p++) for (let i = 0; i < 8000; i++) out[p * 8000 + i] = (i * 7 + p * 13 + seed * 31 + Math.floor(i / 40) * 3) & 0xff;
  return out;
}

function run(v: any, live = true) {
  const files = Object.fromEntries(Object.entries<string>(F.files).map(([k, x]) => [k, b64(x)]));
  const pics = new Map(Object.entries<string>(F.pics).map(([k, x]) => [Number(k), b64(x)]));
  const sec8 = new Map(Object.entries<string>(F.sec8).map(([k, x]) => [Number(k), new Uint8Array(Buffer.from(x, 'hex'))]));
  const msg = (id: number) => v.msgs?.[String(id)];
  const inp = inputOf(v, files, v.tables, msg);
  inp.party.forEach((p, i) => { for (const [o, x] of Object.entries<number>(v.party[i].menu)) p.rec[Number(o)] = x; });
  const { screen: s, windows: ws } = renderPlayScreen(inp);
  s.flush();
  const m = new Mem({}, true);
  const np = v.party.length;
  m.w16(A4 - 15306, np);
  inp.party.forEach((p, i) => p.rec.forEach((b, k) => m.w8(A4 - 17922 + 432 * i + k, b)));
  const rec = Buffer.from(v.record, 'hex'); rec[135] = v.pic; rec[140] = v.snd & 0xff;
  rec.forEach((b, k) => m.w8(A4 - 8958 + k, b));
  m.w16(A4 - 8816, v.npc); m.w16(A4 - 8808, v.bonus); m.w16(A4 - 8814, 0);
  [...v.keys, 0].forEach((x: number, k: number) => m.w8(A4 - 7886 + k, x));
  m.w16(A4 - 10596, 0xffff); m.w16(A4 - 18598, v.mouse); m.w16(A4 - 18610, 5); m.w16(A4 - 18608, 5);
  // LAB_1A13's scene part, as the harness writes it
  v.stables.slice(0, 10).forEach((x: number, i: number) => m.w8(A4 + D.keyBase + i, x));
  v.stables.slice(10, 26).forEach((x: number, i: number) => m.w8(A4 + D.slide + i, x));
  for (let k = 0; k < 12; k++) { m.w32(A4 + D.scene + 4 * k, 0x480000 + 32 * k); m.w8(0x480000 + 32 * k + 20, 0xff); }
  v.slots.forEach((x: number, i: number) => m.w8(A4 + D.slotPic + i, i >= 4 && i < 7 ? 0xff : x));
  v.slotFlags.forEach((x: number, i: number) => m.w8(A4 + D.slotUsed + i, x));
  v.anim.forEach((x: number, i: number) => m.w8(A4 + D.anim + i, x));
  m.w16(A4 + D.toggle, v.toggle0); m.w16(A4 + D.phase, 0xfffe); m.w16(A4 + SD.sample, v.sample0);
  const rng = new W6Rng(v.rng);
  // one stream in call order: the scene's sounds and the meeting's own sound calls (its effects JT -32634) and sample loads
  const fx: [string, string][] = [];
  const hx = (n: number) => (n & 0xffff).toString(16).padStart(4, '0');
  const sc: W6SceneCtx = {
    m, a4: A4, bank: new W6PicBank(), draw: s.draw,
    io: {
      random: (n) => rng.random(n),
      redraw: () => { s.draw.set(background(v.bg)); },
      present: () => { s.present(ws.view); },
      sound: (n) => fx.push(['jt-32634', hx(n)]),
      wait: () => {},
      section8: (p) => sec8.get(p) ?? new Uint8Array(SEC8_SIZE),
      picFile: (p) => pics.get(p),
      entryLine: (id) => { s.fillDivider(ws.row18, ws.row18, 1); centred(s, ws.row18, msg(id) ?? '', 0, 0x12); },
    },
  };
  const hooks = liveScene(sc);
  const scene = live ? hooks : {};
  const c = { m, a4: A4, random: (n: number) => rng.random(n), scene };
  const u = { s, ws, msg };
  const ev: any[] = v.events;
  let e = 0;
  const take = (k: string) => { const x = ev[e++]; if (!x || !(k in x)) throw new Error(`${k} wanted at event ${e - 1}`); return x[k]; };
  // LAB_194A (between LAB_1A13 and LAB_1A0D, both no-ops in the harness): the sound choice, then the picture and its slide-in
  npcSound(c, fx);
  if (live) hooks.open!(m);
  const name = npcOpen(u, m, A4);
  const waits: unknown[] = [];
  const stand = function* (msgId: number): Generator<NpcWait, number, NpcInput> { const x: NpcInput = yield { kind: 'pick', msg: msgId, regions: [] }; return 'pick' in x ? x.pick : -1; };
  const g = npcMeeting(c, { menu: gameMenu(c, u), pick: stand, script: () => take('s'), ui: u }, fx);
  for (let r = g.next(); !r.done;) {
    if (r.value.kind === 'pick') { r = g.next({ pick: take('p') }); continue; }
    waits.push({ pic: sha(s.indices()), regions: r.value.regions, rng: [...rng.s] });
    const x = ev[e++];
    if (!x || !('k' in x || 'c' in x)) throw new Error(`input wanted at event ${e - 1}`);
    r = g.next('k' in x ? { key: x.k } : { click: x.c });
  }
  npcClose(u, name);
  const A = (d: number, k: number) => hex(m, A4 + d, k);
  return {
    events: e, waits, final: sha(s.indices()), rng_out: [...rng.s],
    scene: {
      grid: A(D.grid, 20), jx: A(D.jx, 10), jy: A(D.jy, 10), anim: A(D.anim, 200), slots: A(D.slotPic, 10), slotFlags: A(D.slotUsed, 10),
      count: m.u16(A4 + D.count), phase: m.u16(A4 + D.phase), toggle: m.u16(A4 + D.toggle),
      entries: Array.from({ length: 12 }, (_, k) => hex(m, m.u32(A4 + D.scene + 4 * k), 24)), snd: m.u16(A4 + SD.sound), sample: m.u16(A4 + SD.sample),
    },
    state: [-18610, -18608, -8806, -15102].map((d) => m.u16(A4 + d)),
    log: fx.filter((x) => x[0] === 'jt-32634' || x[0] === 'LAB_1737').map((x) => [x[0] === 'LAB_1737' ? 'sample' : 'sound', parseInt(x[1].slice(0, 4), 16)]),
  };
}
const want = (v: any) => ({
  events: v.events.length, waits: v.waits.map((w: any) => ({ pic: w.pic, regions: w.regions, rng: w.rng })), final: v.final, rng_out: v.rng_out,
  scene: v.scene, state: v.state, log: v.log,
});
const diff = (v: any, live = true): string | null => {
  try {
    const a = run(v, live) as any, b = want(v) as any;
    return Object.keys(b).find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) ?? null;
  } catch (x) { return String(x); }
};

describe.skipIf(!F)('NPC meeting with the scene live vs the game (synthetic)', () => {
  it('every vector: the generator, picture and regions at each input wait, the scene memory, state and generator at the end', () => {
    const bad = F.vectors.map((v: any, i: number) => [i, diff(v)]).filter((x: any) => x[1] !== null);
    expect(bad).toEqual([]);
    expect(F.vectors.length).toBeGreaterThanOrEqual(40);
  }, 120_000);
  it('coverage: both input modes, idle steps from clicks not taken, a fight, a slide-out, the NPC\'s sound', () => {
    const V = F.vectors;
    expect(V.some((v: any) => v.mouse === 1) && V.some((v: any) => v.mouse === 0)).toBe(true);
    // a wait after another with scene steps between them (clicks the wait did not take), and a slide-out (steps after the last wait)
    expect(V.some((v: any) => v.waits.some((w: any, k: number) => k > 0 && w.steps > v.waits[k - 1].steps))).toBe(true);
    expect(V.some((v: any) => v.steps > v.waits[v.waits.length - 1].steps)).toBe(true);
    expect(V.some((v: any) => v.state[0] === 10)).toBe(true);
    expect(V.some((v: any) => v.log.some((x: any) => x[0] === 'sound'))).toBe(true);
  });
  it('null control: without the scene (the remake before pass 23) the generator disagrees', () => {
    const n = F.vectors.filter((v: any) => diff(v, false) !== null).length;
    expect(n).toBe(F.vectors.length);
  });
  it('null control: another generator seed disagrees', () => {
    const n = F.vectors.filter((v: any) => diff({ ...v, rng: [v.rng[0] ^ 1, v.rng[1], v.rng[2]] }) !== null).length;
    expect(n).toBeGreaterThan(F.vectors.length / 2);
  });
});
