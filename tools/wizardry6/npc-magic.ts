/**
 * Wizardry 6 (Amiga): the NPC meeting's SPELL and USE options (game-rules section 25, pass 20). Original TypeScript derived from the
 * disassembly only, diffed against the game under Unicorn (oracle/npc_trade.py, __tests__/npc-trade.test.ts).
 *
 *  - `castSpell`: LAB_1975 (CODE+0x45cd6): the spell pick LAB_1908, the points (cost x power off the realm), the effect, the caster's
 *    stamina (-(Random(power) + spell level + power); below 0: 0 and the faint timer +292 = Random(6) + 6), the member's box;
 *  - `useItem`: LAB_1972 (CODE+0x45c68): an item (LAB_1957, prompt 0x5ec) with a spell word (section 1 +28: power x 256 + spell), its target
 *    (LAB_17D9, prompt 0x7f0) when the spell's target kind is 1, one charge used (LAB_180D), the effect;
 *  - `spellPickNpc`: LAB_1908 (CODE+0x44738) is the combat spell pick LAB_0B92 (combat-picks.ts `spellPick`, pass 14) instruction for
 *    instruction, with LAB_178E's key string A4-7886 and the member pick LAB_17D9 (prompt 0x7ee, into A4-9760) as its target step;
 *  - `spellEffect`: LAB_18BB(caster, spell, power, target) (CODE+0x43568): 18 spells (10, 15, 26, 30, 38, 41, 46, 50, 51, 53, 56, 57, 64,
 *    68, 70, 77, 80, 81); every other spell does nothing. Spell 50 charms (A4-8808 rises), 56 tells a rumour piece (LAB_1A51).
 */
import type { Effect } from './combat';
import type { W6Win } from './screen';
import { Run, MD, regionsOf, hitRegion, substitute, type PickNote, type MenuCtx, type MenuWait, type MenuInput } from './combat-menu';
import { spellPick, PD } from './combat-picks';
import { ND, memberPick, type NpcCtx, type NpcInput, type NpcWait } from './npc';
import { charges, useOne } from './npc-script';
import { rumourPiece } from './npc-talk';
import { itemPick, memberLine, box, boxMsg, load, delay, type T, type Gen } from './npc-trade';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const SPELLS = -31698;

/** LAB_178E as the combat pick's input wait: the meeting's key string A4-7886; a click outside the regions (or a frame) runs the blink */
class NpcPickRun extends Run {
  override *input(prompt: MenuWait['prompt'], pick?: PickNote): Generator<MenuWait, { v: number; click: boolean }, MenuInput> {
    const m = this.m;
    if (this.w(PD.blink) !== -1) this.blinkStep();
    m.w16(this.g(MD.clicked), 0);
    // LAB_1769 (the scene's step, when the meeting runs its scene), then the blink when the frame is back at its start (CODE+0x40666..0x40684)
    const idle = () => { (this.c as unknown as NpcCtx).scene?.step?.(); if (this.w(ND.scene) === -2 && this.w(PD.blink) !== -1) this.blinkStep(); };
    for (;;) {
      const inp = yield { kind: 'input', prompt, member: this.member, regions: regionsOf(m, this.c.a4), ...(pick ? { pick } : {}) };
      if ('key' in inp) {
        let k = inp.key & 0xff;
        if (k >= 0x61 && k < 0x80) k &= 0xdf;
        for (let j = 0; j < 256; j++) {
          const b = m.u8(this.g(ND.keys) + j);
          if (!b) break;
          if (b === k) return { v: j, click: false };
        }
        continue;
      }
      if ('click' in inp) {
        m.w16(this.g(MD.click), 0);
        if (this.mouse() === 1) {
          const k = hitRegion(m, this.c.a4, inp.click[0], inp.click[1]);
          if (k >= 0) { m.w16(this.g(MD.click), 1); m.w16(this.g(MD.clicked), 1); return { v: k, click: true }; }
        }
        idle();
        continue;
      }
      if ('tick' in inp) idle();
    }
  }
}
/** the combat pick's waits as the meeting's */
function* asNpc<R>(g: Generator<MenuWait | NpcWait, R, NpcInput>): Gen<R> {
  let r = g.next();
  while (!r.done) {
    const w = r.value;
    r = g.next(yield (w.kind === 'input' ? { kind: 'menu', regions: w.regions, prompt: w.prompt, member: (w as MenuWait).member, ...(w.pick ? { pick: w.pick } : {}) } : w as NpcWait));
  }
  return r.value;
}

/** LAB_1908(win, member) (CODE+0x44738): (power << 8) + spell, or -1 */
export function* spellPickNpc(t: T, win: W6Win, who: number): Gen<number> {
  const { s, ws, msg } = t.io.ui;
  const ctx = { s, ws, cw: {} as MenuCtx['cw'], m: t.c.m, a4: t.c.a4, msg, random: t.c.random, scene: t.c.scene } as MenuCtx;
  const r = new NpcPickRun(ctx);
  r.member = who;
  const after = function* (spell: number): Generator<MenuWait, number, MenuInput> {
    if (t.c.m.u8(t.c.a4 + SPELLS + 6 * spell + 4) !== 1) return 0;
    s.flush();
    const v = yield* (memberPick(t.c, t.io.ui, 0x7ee, 1) as unknown as Generator<MenuWait, number, MenuInput>);
    t.c.m.w16(t.c.a4 - 9760, v);
    return v;
  };
  return yield* asNpc(spellPick(r, win, who, after) as Generator<MenuWait | NpcWait, number, NpcInput>);
}

// ---- the effects LAB_18BB ------------------------------------------------------------------------------------------------------------------
const P = (t: T, i: number) => t.c.a4 - 17922 + s16(i) * 0x1b0;
const G = (t: T, d: number) => t.c.a4 + d;
/** LAB_18B5(a, v, mode): mode 1: v > 0 drops by a, else v kept above -a; mode 0: v < 0 rises by a, else at least a */
function lean(a: number, v: number, mode: number): number {
  if (mode === 1) { if (v > 0) v = s16(v - a); else if (v > s16(-a)) v = s16(-a); }
  else if (mode === 0) { if (v < 0) v = s16(v + a); else if (v < a) v = a; }
  return s16(v);
}
/** a word of the party-effect block A4-18138..-18118 */
const effect = (t: T, d: number, add: number) => t.c.m.w16(G(t, d), t.c.m.u16(G(t, d)) + add);
/** `cur` += dice, at most `max` (record words) */
function raise(t: T, who: number, cur: number, max: number, v: number): void {
  const m = t.c.m, p = P(t, who);
  m.w16(p + cur, m.u16(p + cur) + v);
  if (s16(m.u16(p + cur)) > s16(m.u16(p + max))) m.w16(p + cur, m.u16(p + max));
}
/** a record byte less `v`, at least 0 */
function lower(t: T, who: number, off: number, v: number): number {
  const m = t.c.m, a = P(t, who) + off;
  let x = s16(m.u8(a) - v);
  if (x < 0) x = 0;
  m.w8(a, x & 0xff);
  return x;
}
export function* spellEffect(t: T, caster: number, spell: number, power: number, target: number): Gen<void> {
  const { m } = t.c, c = t.c, p = power, line = () => memberLine(t, target, s16(m.u16(G(t, -8802))));
  const dice = (count: number, sides: number, base: number) => charges(c, base, count, sides);
  switch (s16(spell)) {
    case 10: raise(t, target, 28, 30, dice(2 * p, 8, p)); line(); break;
    case 15: lower(t, target, 293, 25 * p); line(); break;
    case 26: {
      const tp = P(t, target);
      if (s16(m.u8(tp + 420) - p) <= 0) { m.w8(tp + 420, 0); m.w8(tp + 295, 0); } else m.w8(tp + 420, m.u8(tp + 420) - p);
      if (s16(m.u8(tp + 295) - 5 * p) <= 0) { m.w8(tp + 295, 0); m.w8(tp + 420, 0); } else m.w8(tp + 295, m.u8(tp + 295) - 5 * p);
      line(); break;
    }
    case 30: effect(t, -18118, 5 * p); break;
    case 38: effect(t, -18138, 100 * p); break;
    case 41: effect(t, -18134, 50 * p); m.w16(G(t, -18132), lean(trunc((p - 1) / 2) + 1, s16(m.u16(G(t, -18132))), 0)); break;
    case 46: {
      const tp = P(t, target);
      if (m.u8(tp + 417) === 2 && ((3 * p) & 0xffff) > ((21 - m.u8(tp + 303)) & 0xffff)) {
        m.w8(tp + 303, m.u8(tp + 303) - 1);
        if ((c.random(21) & 0xffff) > m.u8(tp + 303)) { m.w8(tp + 417, 3); m.w16(tp + 24, 0); m.w16(tp + 28, 0); } else m.w8(tp + 417, 0);
      }
      line(); break;
    }
    case 50: {
      const chance = (Math.imul((m.u16(P(t, caster) + 36) - m.u8(G(t, -8821))) & 0xffff, 5) + 10 * p + 25) & 0xffff;
      if ((m.u8(G(t, -8817)) & 4) || s16(c.random(100)) > s16(chance)) yield* boxMsg(t, 0x608, 0);
      else { yield* boxMsg(t, 0x607, 0); m.w16(G(t, -8808), m.u16(G(t, -8808)) + dice(2 * p, 6, 2 * p)); }
      break;
    }
    case 51: for (const k of [1, 2, 4, 8, 9]) lower(t, target, 290 + k, 2 * p); line(); break;
    case 53: effect(t, -18130, 50 * p); m.w16(G(t, -18128), lean(5 * p + 70, s16(m.u16(G(t, -18128))), 0)); break;
    case 56: {
      let text: Uint8Array, id = 0x609;
      const lvl = trunc(s16(m.u16(P(t, caster) + 36)) / 2);
      if (!(m.u8(G(t, -8817)) & 8) && (c.random(s16(lvl + 3 * p)) & 0xffff) >= m.u8(G(t, -8821))) {
        const out = new Uint8Array(256);
        rumourPiece(c, t.io.ui.msg, t.fx, out, 1);
        const z = out.indexOf(0);
        id = 0x60a;
        text = substitute(load(t, 0x60a), out.subarray(0, z < 0 ? out.length : z), 0x5e);
      } else text = load(t, 0x609);
      t.fx.push(['LAB_17B9', id.toString(16).padStart(4, '0')]);
      yield* box(t, text, 0);
      yield* delay(t, s16(m.u16(G(t, -18604))));
      break;
    }
    case 57: lower(t, target, 297, 25 * p); line(); break;
    case 64: raise(t, target, 24, 26, dice(p, 7, p)); line(); break;
    case 68: effect(t, -18126, 35 * p); m.w16(G(t, -18124), lean(trunc((p - 1) / 2) + 1, s16(m.u16(G(t, -18124))), 0)); break;
    case 70: effect(t, -18122, 50 * p); m.w16(G(t, -18120), lean(5 * p, s16(m.u16(G(t, -18120))), 0)); break;
    case 77: {
      const tp = P(t, target);
      if (m.u8(tp + 417) === 3 && ((3 * p) & 0xffff) > ((18 - m.u8(tp + 303)) & 0xffff)) {
        m.w8(tp + 303, m.u8(tp + 303) - 1);
        m.w8(tp + 417, 0); m.w16(tp + 24, 1); m.w16(tp + 28, trunc(s16(m.u16(tp + 30)) / 10)); m.w16(tp + 38, m.u16(tp + 38) + 1);
      }
      line(); break;
    }
    case 80:
      raise(t, caster, 28, 30, dice(p, 8, p)); raise(t, caster, 24, 26, dice(p, 2, 0));
      memberLine(t, caster, s16(m.u16(G(t, -8802)))); break;
    case 81:
      for (let r = 0; r < 6; r++) raise(t, caster, 40 + 4 * r, 42 + 4 * r, dice(p, 10, 0));
      memberLine(t, caster, s16(m.u16(G(t, -8802)))); break;
    default: break;
  }
}

/** LAB_1975(win, member) (CODE+0x45cd6): SPELL */
export function* castSpell(t: T, win: W6Win, who: number): Gen<void> {
  const { m } = t.c, c = t.c, s = t.io.ui.s;
  s.fill(win, 0x20, 3, 0);
  const v = yield* spellPickNpc(t, win, who);
  m.w16(G(t, PD.blink), 0xffff);
  if (v === -1) return;
  const power = trunc(v / 256), spell = v % 256;
  const row = G(t, SPELLS) + 6 * spell, sp = P(t, who) + 40 + 4 * m.u8(row);
  m.w16(sp, m.u16(sp) - Math.imul(m.u8(row + 2), power & 0xffff));
  yield* spellEffect(t, who, spell, power, s16(m.u16(G(t, -9760))));
  const st = P(t, who) + 28;
  m.w16(st, m.u16(st) - ((c.random(power) + m.u8(row + 1) + power) & 0xffff));
  if (s16(m.u16(st)) < 0) { m.w16(st, 0); m.w8(P(t, who) + 292, c.random(6) + 6); }
  memberLine(t, who, s16(m.u16(G(t, -8802))));
}

/** LAB_1972(win, member) (CODE+0x45c68): USE */
export function* useItem(t: T, win: W6Win, who: number): Gen<void> {
  const { m } = t.c, fx: Effect[] = t.fx;
  const slot = yield* itemPick(t, win, who, 0x5ec, 0);
  if (slot === -1) return;
  const id = m.u16(P(t, who) + 64 + 8 * slot);
  fx.push(['read', '0001' + id.toString(16).padStart(4, '0')]);
  const rec = t.io.read(1, id);
  const sw = s16((rec[28]! << 8) | rec[29]!);
  if (sw === 0) return;
  const power = trunc(sw / 256);
  let spell = sw % 256;
  if (m.u8(G(t, SPELLS) + 6 * spell + 4) === 1) {
    t.io.ui.s.flush();
    const v = yield* memberPick(t.c, t.io.ui, 0x7f0, 1);
    m.w16(G(t, -9760), v);
    if (v === -1) spell = -1;
  }
  if (spell === -1) return;
  useOne(t.c, fx, who, slot);
  yield* spellEffect(t, who, spell, power, s16(m.u16(G(t, -9760))));
}
