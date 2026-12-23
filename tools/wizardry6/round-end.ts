/**
 * Wizardry 6 (Amiga): what the game does between two combat rounds (game-rules section 42, pass 35). Original TypeScript derived from the
 * disassembly only, diffed against the game under Unicorn (oracle/roundend.py -> oracle/roundend-vectors.json, __tests__/roundend.test.ts).
 *
 *  - `roundEnd`: LAB_0AB0 (CODE+0x192c2), the state 0xe after EVERY round (earlier notes took it for the end of the fight): the party's upkeep,
 *    deaths, write-back and sort (LAB_0A03), the monsters' upkeep and the regrouping (LAB_09DC, with the picture slots LAB_09D7 and the
 *    identification rolls LAB_09D0), the allies' upkeep (LAB_09C8(6)), the fading of buffs and clouds (LAB_0AA2). The fight goes on in state 0xb,
 *    or ends (A4-15130 = 1): the boxes, the windows' removal LAB_0A99, and the state A4-18608: 8 everybody down, 0x17 fled, 0xf won.
 *  - `roundStart`: LAB_0A9E (CODE+0x190fe), the state 0xb before every round: the boxes, the formation LAB_0A69, the monsters sliding in LAB_0A89,
 *    and, except before a fight's first round, the group advance LAB_09E9.
 *  - `groupAdvance`: LAB_09E9 (CODE+0x17092). Every group gets a score: the hit points of its able members, less a quarter for each status counter
 *    running, divided by (spell chance / 10 + 1), raised by the percentages of record bytes 170 and 171; 0 for a picture that fills the view. From the last
 *    group up, a group whose Random(score) beats the Random(score) of the one before it changes places with it, with a line in the message
 *    window.
 *
 * `ui` draws (the windows, the frames). Without it nothing is drawn and the frames' own random numbers are not taken: the engine runs it so.
 */
import { compactGroup, decayBuffs, placeFormation, postCombatFull, renumberGroups, writeBack, type RegroupIO } from './endcombat.ts';
import { evade } from './encounter.ts';
import {
  D, SEC8_SIZE, combatClose, entryAnimation, frame, frameStep, initAnim, pickSlot, placeGroups, type W6CombatWindows, type W6SceneCtx,
} from './combat-screen.ts';
import { memberBoxAt, statusTablesFrom, type W6PlayWindows, type W6Screen } from './screen.ts';
import type { Ctx } from './planner.ts';
import type { Effect } from './combat.ts';

const s16 = (v: number) => (v << 16) >> 16;
const s8 = (v: number) => (v << 24) >> 24;
const trunc = Math.trunc;

/** message ids: "advances" for one and for several */
export const ADVANCE_MSG = { one: 0xdb6, many: 0xdb7 } as const;
/** A4 displacements */
export const RD = { state: -18610, after: -18608, over: -15130, first: -10838, sample: -15098 } as const;

export interface RoundUi { s: W6Screen; ws: W6PlayWindows; cw: W6CombatWindows; msg(id: number): string | undefined }
export interface RoundCtx {
  /** the rules' memory and generator (the scene's `io.random` draws on the same one) */
  c: Ctx;
  scene: W6SceneCtx;
  /** LAB_0979: the fight's sample (section 9 number) into sound slot 14 */
  loadSample(n: number): void;
  sound(n: number): void;
  fx: Effect[];
  ui?: RoundUi;
}

const cstr = (r: RoundCtx, a: number): Uint8Array => {
  const out: number[] = [];
  for (let i = 0; i < 256; i++) { const v = r.c.m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
};
const grp = (c: Ctx, g: number) => c.m.u32(c.a4 - 15266 + 4 * g);
const rec = (c: Ctx, g: number) => c.m.u32(c.a4 - 15294 + 4 * g);
const count = (c: Ctx) => s16(c.m.u16(c.a4 - 15140));
const party = (c: Ctx) => s16(c.m.u16(c.a4 - 15306));

/** LAB_0A1E(i) (CODE+0x17c1a): the member's combat struct into the record, then its box */
function memberSync(r: RoundCtx, i: number): void {
  const { c, ui } = r, { m, a4 } = c;
  writeBack(c, i);
  if (!ui) return;
  const b = new Uint8Array(0x1b0);
  for (let k = 0; k < 0x1b0; k++) b[k] = m.u8(a4 - 17922 + i * 0x1b0 + k);
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(a4 - 30602 + 2 * k)));
  memberBoxAt(ui.s, i % 2 === 0 ? ui.ws.left : ui.ws.right, 0, trunc(i / 2) * 4, b, m.u16(a4 - 15318 + 2 * i), tables);
}
/** LAB_0973(n) (CODE+0x15bb8): n x 10 steps of the frames; Return or a click ends it (not taken here) */
function hold(r: RoundCtx, n: number): void { if (r.ui) for (let k = 0; k < n * 10; k++) frameStep(r.scene); }
const drawFrame = (r: RoundCtx): void => { if (r.ui) frame(r.scene); };
const slide = (r: RoundCtx, flag: number): void => { if (r.ui) entryAnimation(r.scene, flag); };

/** LAB_09D7 (CODE+0x16e1a): the monster picture slots given out again in the groups' order, and group 1's sample */
export function rebuildSlots(r: RoundCtx): void {
  const { c, scene } = r, { m, a4 } = c;
  for (let k = 0; k < 3; k++) m.w8(a4 + D.slotUsed + 4 + k, 0);
  for (let g = 1; g <= count(c); g++) m.w8(grp(c, g) + 411, pickSlot(scene, m.u8(rec(c, g) + 209)));
  const n = m.u8(rec(c, 1) + 210);
  if (n > 0 && n !== m.u16(a4 + RD.sample)) { m.w16(a4 + RD.sample, n); r.loadSample(n); }
}
const regroup = (r: RoundCtx): RegroupIO => ({
  initAnim: (g, col) => initAnim(r.scene, g, col),
  frame: () => drawFrame(r),
  hold: (n) => hold(r, n),
  rebuild: () => rebuildSlots(r),
  identify: () => evade(r.c),
});

/** LAB_0AB0; true when the fight is over (its state word is then in A4-18610) */
export function roundEnd(r: RoundCtx): boolean {
  const { c, ui } = r, { m, a4 } = c;
  postCombatFull(c, r.fx, (i) => {
    memberSync(r, i);
    r.sound(m.u8(a4 - 17922 + i * 0x1b0 + 414) + 8);
    if (!ui) return;
    const win = i % 2 === 0 ? ui.ws.left : ui.ws.right;
    ui.s.gotoxy(win, 0, trunc(i / 2) * 4); ui.s.putsText(win, cstr(r, a4 - 17922 + i * 0x1b0), -4);
  });
  renumberGroups(c, r.fx, regroup(r));
  compactGroup(c, 6);
  decayBuffs(c);
  if (ui) { ui.s.fill(ui.cw.group, 0x20, 3, 0); ui.s.clear(ui.cw.cmd, 0); ui.s.clear(ui.ws.msg, 0); }
  if (m.u16(a4 + RD.over) === 1) {
    for (let i = 0; i < party(c); i++) memberSync(r, i);
    if (ui) combatClose(ui.s, ui.ws, ui.cw, m, a4); else for (let k = 0; k < 3; k++) m.w8(a4 + D.slotUsed + 4 + k, 0);
    m.w16(a4 + RD.state, m.u16(a4 + RD.after));
    return true;
  }
  m.w16(a4 + RD.state, 0xb);
  ui?.s.flush();
  return false;
}

/** the scores of LAB_09E9 by group (index 0 unused) */
export function advanceScores(c: Ctx): number[] {
  const { m, a4 } = c, out = [0];
  for (let g = 1; g <= count(c); g++) {
    const G = grp(c, g), R = rec(c, g);
    let v = 0;
    for (let i = 0; i < m.u8(G + 413); i++) {
      const M = G + 44 * i;
      if (m.u8(M + 34) || m.u8(M + 16) || m.u8(M + 17)) continue;
      const hp = s16(m.u16(M + 2));
      let less = 0;
      for (let k = 0; k < 10; k++) if (m.u8(M + 14 + k)) less = s16(less + trunc(hp / 4));
      if (less < hp) v = s16(v + hp - less);
    }
    if (m.u8(R + 168)) v = s16(trunc(v / (trunc(m.u8(R + 168) / 10) + 1)));
    for (const o of [170, 171]) if (m.u8(R + o)) v = s16(v + trunc((v * m.u8(R + o)) / 100));
    if (m.u8(a4 + D.slotRec + m.u8(G + 411) * SEC8_SIZE + 309)) v = 0;
    out.push(v);
  }
  return out;
}
/** LAB_09E9; the advances made, in order: the group's number after the change and its line */
export function groupAdvance(r: RoundCtx): { group: number; name: string; count: number }[] {
  const { c, ui, scene } = r, { m, a4 } = c;
  const made: { group: number; name: string; count: number }[] = [];
  if (ui) { ui.s.begin(ui.ws.row18); ui.s.begin(ui.ws.row24); }
  const score = advanceScores(c);
  for (let g = count(c); g >= 2; g--) {
    const a = c.rng.random(score[g]!), b = c.rng.random(score[g - 1]!);
    if (!(s16(a) > s16(b))) continue;
    if (ui) { ui.s.clear(ui.ws.msg, 0); ui.s.flush(); }
    hold(r, 1);
    const G = grp(c, g), n = m.u8(G + 413), H = grp(c, g - 1);
    const name = cstr(r, rec(c, g) + (m.u8(G + 412) << 5) + (n === 1 ? 0 : 16));
    if (ui) {
      const line = Uint8Array.from(ui.msg(n === 1 ? ADVANCE_MSG.one : ADVANCE_MSG.many) ?? '', (ch) => ch.charCodeAt(0));
      ui.s.gotoxy(ui.ws.msg, 20 - trunc((line.length + name.length + 1) / 2), 0);
      ui.s.putsText(ui.ws.msg, name, 6); ui.s.putsText(ui.ws.msg, line, 14);
    }
    r.sound(0);
    const cells = Array.from({ length: m.u8(H + 413) }, (_, i) => H + 44 * i + 42).filter((x) => m.u8(x) !== 0xff);
    const at = (x: number) => { const v = s8(m.u8(x)); return trunc(v / 10) * 10 + (v % 10) * 2; };
    for (const x of cells) m.w16(a4 + D.placed + at(x), 1);
    if (ui) slide(r, 1); else for (let k = 0; k < 20; k++) m.w8(a4 + D.placed + k, 0);
    for (const x of cells) { m.w16(a4 + D.grid + at(x), 0); m.w8(x, 0xff); }
    drawFrame(r);
    [score[g], score[g - 1]] = [score[g - 1]!, score[g]!];
    const swap = (p: number, q: number, len: number) => { for (let k = 0; k < len; k++) { const v = m.u8(p + k); m.w8(p + k, m.u8(q + k)); m.w8(q + k, v); } };
    swap(G, H, 0x1a0); swap(rec(c, g), rec(c, g - 1), 0xde);
    rebuildSlots(r);
    placeFormation(c, g - 1, r.fx, regroup(r));
    placeGroups(scene);
    slide(r, 0);
    made.push({ group: g - 1, name: String.fromCharCode(...name), count: n });
  }
  return made;
}

/** LAB_0A9E */
export function roundStart(r: RoundCtx): ReturnType<typeof groupAdvance> {
  const { c, scene } = r, { m, a4 } = c;
  for (let i = 0; i < party(c); i++) memberSync(r, i);
  placeGroups(scene);
  slide(r, 0);
  const made = m.u16(a4 + RD.first) === 0 ? groupAdvance(r) : [];
  m.w16(a4 + RD.first, 0);
  m.w16(a4 + RD.state, 0xc);
  return made;
}
