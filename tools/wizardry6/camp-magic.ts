/**
 * Wizardry 6 (Amiga): casting a spell and using an item outside combat (game-rules section 29, pass 24). Original TypeScript derived from
 * the disassembly only, diffed against the game under Unicorn (oracle/camp.py -> oracle/camp-vectors.json, __tests__/camp.test.ts): the
 * picture and the click regions at every input wait, the party records, the party effects, the globals the routines write, the level's
 * flag bytes, the door words, the entity block, the generator, the logged calls.
 *
 * The options menu LAB_0898 (CODE+0x138ce) takes the member (LAB_0768) and sets the state A4-18610 to 0x13 (SPELL) or 0x14 (USE); the main
 * loop's state dispatcher LAB_1DA6 (CODE+0x504f8) runs:
 *  - `campCast`: LAB_1F67 (CODE+0x54b08): the spell pick LAB_1EF7 (combat-picks.ts `spellPick` with the key string A4-3088 and the member
 *    pick LAB_1DC8 for a target-kind-1 spell), the points (cost x power off the realm), the effect LAB_1EA4, the caster's stamina
 *    (-(Random(power) + spell level + power); below 0: 0 and the faint timer +292 = Random(6) + 6). No fizzle roll.
 *  - `campUse`: LAB_1F42 (CODE+0x5430a): an item from the worn rows then the pack (list LAB_1F39), the key-item check LAB_1ECB (an entity of
 *    kind 0x13 or a locked door of kind 7 on the party's cell that wants this item), the item's spell (section 1 +28: power x 256 + spell)
 *    with its target, a level key (+69 = 4: two flag bits set on its level), kind 5 (levitation on level 8), else a "nothing happens" line.
 *  - `campEffect`: LAB_1EA4(caster, spell, power, target) (CODE+0x524ca): the NPC module's LAB_18BB (npc-magic.ts) without its member
 *    lines and spells 50 / 56, plus 39 KNOCK-KNOCK (`knock`, LAB_1E0A), 60 (LAB_1E58, the map: wizard-eye.ts when the caller gives `eye`,
 *    else one 'eye' wait) and 62 (does nothing).
 *  - `resultLine`: LAB_1E02, the row-18 line of A4-3078 (sound 0 when A4-3076 is set) and the pause LAB_1DBE.
 *  - the input wait LAB_1DB4: keys through A4-3088; a click outside the regions (or in keyboard mode) runs the idle step: every tenth
 *    pass the torch frame A4-11736 flips and the view is redrawn (JT -32358, logged), else the ambient LAB_1DAE (Random(40) = 0: sound
 *    Random(3) + 10).
 */
import type { Effect } from './combat';
import type { W6Bytes } from './combat-screen';
import type { W6Screen, W6Win, W6PlayWindows } from './screen';
import { printMessage } from './screen';
import { centred } from './msgwin';
import { Run, MD, regionsOf, hitRegion, substitute, type MenuCtx, type MenuWait, type MenuInput, type PickNote } from './combat-menu';
import { spellPick, PD } from './combat-picks';
import { charges, useOne } from './npc-script';
import { findEntity } from './entities';
import { setBit } from './scripted';
import type { Ctx } from './planner';
import { eyeMap, type EyeCtx } from './wizard-eye';

const s16 = (v: number) => (v << 16) >> 16;
const trunc = Math.trunc;
const hex16 = (v: number): string => (v & 0xffff).toString(16).padStart(4, '0');
const SPELLS = -31698;

/** A4 displacements the camp routines use */
export const CD = {
  keys: -3088, line: -3078, sound: -3076, target: -9760, tick: -11722, torch: -11736, listN: -7888, list: -7932, names: -9758, counts: -8674,
  block: -18458, region: -18330, x: -18334, y: -18332, facing: -18328, level: -18340, doors: -18146, cursor: -18148, sndFile: -15098,
  levitate: -18136, delay: -18604, trans: -18290, pers: -30310, state: -18610, member: -15304, missing: -22718,
} as const;
/** message ids (the key string, the prompts, the result lines) */
export const CAMP_MSG = { keys: 0x7d1, castOn: 0x7ee, useOn: 0x7f0, useTitle: 0x7f1, usePrompt: 0x7f2, useCancel: 0x7f3, tile: 0x7eb, text: 0x7ec, knock: 0x841, nothing: 0x7fe, kind5: 0x807 } as const;

/** a wait: an input wait of a pick (by routine) or of a pass of the WIZARD EYE map LAB_1E58 (prompt 'eye'), the pause LAB_1DBE ('delay'), or, without `CampCtx.eye`, that map as one wait (kind 'eye') */
export interface CampWait {
  kind: 'input' | 'delay' | 'eye';
  /** 'menu' and 'disarm' are the chest screen's (chest-screen.ts), 'loot' and 'page' the hand-out screen's and its message box's (victory.ts) */
  prompt: 'realm' | 'list' | 'power' | 'item' | 'pick' | 'delay' | 'eye' | 'menu' | 'disarm' | 'loot' | 'page';
  member: number;
  regions: [number, number, number, number][];
  /** 'delay': LAB_1DBE's argument (n x 5 frames); 'eye': the power */
  n?: number;
  pick?: PickNote;
}
export type CampInput = MenuInput;
export type CampGen<T> = Generator<CampWait, T, CampInput>;

export interface CampCtx {
  s: W6Screen; ws: W6PlayWindows; m: W6Bytes; a4: number;
  msg(id: number): string | undefined;
  random(n: number): number;
  /** LoadRecord section 1: item record `id` (74 bytes) */
  item(id: number): Uint8Array;
  fx: Effect[];
  /** WIZARD EYE's map: the picture's bank and files, the 3D view behind it (wizard-eye.ts); absent = the map is one 'eye' wait */
  eye?: Pick<EyeCtx, 'bank' | 'section8' | 'picFile' | 'view'>;
}

const G = (c: CampCtx, d: number) => c.a4 + d;
const W = (c: CampCtx, d: number) => s16(c.m.u16(G(c, d)));
const P = (c: CampCtx, i: number) => c.a4 - 17922 + s16(i) * 0x1b0;
const bytes = (s: string | undefined) => { const b = Uint8Array.from(s ?? '', (ch) => ch.charCodeAt(0) & 0xff); const z = b.indexOf(0); return z < 0 ? b : b.subarray(0, z); };
function cstr(m: W6Bytes, a: number, max = 256): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < max; i++) { const v = m.u8(a + i); if (!v) break; out.push(v); }
  return Uint8Array.from(out);
}
/** LoadMessage (CODE+0x872): the text (79 characters at most); a missing id sets A4-22718 */
function load(c: CampCtx, id: number): Uint8Array {
  const t = c.msg(id & 0xffff);
  if (t === undefined) { c.m.w16(G(c, CD.missing), 1); return new Uint8Array(0); }
  c.m.w16(G(c, CD.missing), 0);
  return bytes(t).subarray(0, 79);
}
function poke(c: CampCtx, d: number, b: Uint8Array): void { for (let k = 0; k < b.length; k++) c.m.w8(G(c, d) + k, b[k]!); c.m.w8(G(c, d) + b.length, 0); }
const sound = (c: CampCtx, n: number) => c.fx.push(['jt-32634', hex16(n)]);
const region = (c: CampCtx, k: number, x0: number, y0: number, x1: number, y1: number) => {
  const a = G(c, MD.regions) + 4 * k;
  c.m.w8(a, x0); c.m.w8(a + 1, y0); c.m.w8(a + 2, x1); c.m.w8(a + 3, y1);
};
const ctxOf = (c: CampCtx): Ctx => ({ m: c.m, a4: c.a4 }) as unknown as Ctx;

/** LAB_1DBE(n): the pause (n x 5 frames; a key or click ends it) */
function* pause(c: CampCtx, n: number): CampGen<void> {
  c.fx.push(['LAB_1DBE', hex16(n)]);
  yield { kind: 'delay', prompt: 'delay', member: -1, regions: [], n: s16(n) };
}

/** the idle step of LAB_1DB4 (CODE+0x50746..0x5078c) */
function idle(c: CampCtx, run: Run | null, saved: number): void {
  const { m } = c;
  if (W(c, CD.tick) === 0) {
    m.w16(G(c, CD.torch), (W(c, CD.torch) + 1) % 2);
    c.fx.push(['jt-32358', '']);
    if (run && W(c, PD.blink) !== -1 && W(c, CD.torch) === saved) run.blinkStep();
  } else if (s16(c.random(40)) <= 0) sound(c, s16(c.random(3)) + 10);
  m.w16(G(c, CD.tick), (W(c, CD.tick) + 1) % 10);
}

/** LAB_1DB4 (CODE+0x506f8) as the pick's input wait: a mapped key (its index in A4-3088) or, in mouse mode, a click in a region */
function* campInput(c: CampCtx, run: Run | null, prompt: CampWait['prompt'], member: number, pick?: PickNote): CampGen<{ v: number; click: boolean }> {
  const { m } = c;
  const saved = W(c, CD.torch);
  if (W(c, PD.blink) !== -1) run?.blinkStep();
  m.w16(G(c, MD.clicked), 0);
  for (;;) {
    const inp = yield { kind: 'input', prompt, member, regions: regionsOf(m, c.a4), ...(pick ? { pick } : {}) };
    if ('key' in inp) {
      let k = inp.key & 0xff;
      if (k >= 0x61 && k < 0x80) k &= 0xdf;
      for (let j = 0; j < 256; j++) {
        const b = m.u8(G(c, CD.keys) + j);
        if (!b) break;
        if (b === k) return { v: j, click: false };
      }
      continue;
    }
    if ('click' in inp) {
      m.w16(G(c, MD.click), 0);
      if (W(c, MD.mouse) === 1) {
        const k = hitRegion(m, c.a4, inp.click[0], inp.click[1]);
        if (k >= 0) { m.w16(G(c, MD.click), 1); m.w16(G(c, MD.clicked), 1); return { v: k, click: true }; }
      }
      idle(c, run, saved);
      continue;
    }
    if ('tick' in inp) idle(c, run, saved);
  }
}

/** the combat pick's Run with LAB_1DB4 as its input wait */
class CampRun extends Run {
  cc: CampCtx;
  constructor(cc: CampCtx) {
    super({ s: cc.s, ws: cc.ws, cw: {} as MenuCtx['cw'], m: cc.m, a4: cc.a4, msg: cc.msg, random: cc.random } as MenuCtx);
    this.cc = cc;
  }
  override *input(prompt: MenuWait['prompt'], pick?: PickNote): Generator<MenuWait, { v: number; click: boolean }, MenuInput> {
    return yield* (campInput(this.cc, this, prompt as CampWait['prompt'], this.member, pick) as unknown as Generator<MenuWait, { v: number; click: boolean }, MenuInput>);
  }
}

// ---- the row-18 lines and the member pick ------------------------------------------------------------------------------------------------
/** LAB_1DC6(text, col) (CODE+0x50842): row 18 refilled, `text` in tiles at column `col`, the cursor one cell on */
function row18Text(c: CampCtx, text: Uint8Array, col: number): void {
  const { s, ws } = c, r18 = ws.row18;
  s.fillDivider(r18, r18, 0); s.dividerMark(r18, r18, 0);
  s.begin(r18); s.gotoxy(r18, col, 0); s.putsTile(r18, text, 3);
  r18.cx = (r18.cx + 1) & 0xff;
  s.end(r18);
}

/** what differs between the two copies of the member pick: LAB_1DC8 (here) and the chest's LAB_1BCD (chest-screen.ts) */
export interface MemberPickCopy<C extends CampCtx> {
  /** put the prompt (message `msgId`) on row 18 and draw row 18 and `win`; the cursor stays at the cancel cell */
  prompt(c: C, msgId: number, win: W6Win): void;
  input(c: C): Generator<CampWait, { v: number; click: boolean }, CampInput>;
}
const CAMP_PICK: MemberPickCopy<CampCtx> = {
  prompt(c, msgId, win) {
    const { s, ws } = c, r18 = ws.row18;
    const prompt = load(c, msgId);
    row18Text(c, prompt, 10 - trunc((prompt.length + 6) / 2));
    const cx = r18.cx, cy = r18.cy;
    s.redraw(r18); s.redraw(win);
    s.gotoxy(r18, cx, cy);
  },
  input: (c) => campInput(c, null, 'pick', -1),
};

/** LAB_1DC8(prompt) (CODE+0x508f6): a party member (cancel cell on row 18 = -1); 0 at once for a party of one */
export function* memberPickCamp<C extends CampCtx = CampCtx>(c: C, msgId: number, copy: MemberPickCopy<C> = CAMP_PICK as MemberPickCopy<C>): CampGen<number> {
  const { m, s, ws } = c, r18 = ws.row18;
  const np = W(c, MD.party);
  if (np < 2) return 0;
  const win = s.create(0, 0x13, 0x13, 5, 0x19, -4, 0, 0);
  s.fill(win, 0x20, 3, 0);
  const tile = load(c, CAMP_MSG.tile), text = load(c, CAMP_MSG.text);
  copy.prompt(c, msgId, win);
  const cx = r18.cx, cy = r18.cy;
  if (W(c, MD.mouse) === 1) s.putsTile(r18, tile, 3); else s.putsText(r18, text, -5);
  const name = (i: number) => cstr(m, P(c, i), 432);
  const pos = (i: number) => ({ x: (i % 2) * 9 + 2, y: trunc(i / 2) + 1 });
  const normal = (i: number) => { const { x, y } = pos(i); s.gotoxy(win, x, y); s.putsTile(win, name(i), 3); };
  for (let i = 0; i < np; i++) {
    const { x, y } = pos(i);
    s.gotoxy(win, x, y); s.putsTile(win, name(i), 3);
    region(c, i, win.x + x, win.y + y, name(i).length + win.x + x - 1, win.y + y);
  }
  region(c, np, r18.x + cx, r18.y + cy, text.length + r18.x + cx - 1, r18.y + cy);
  region(c, np + 1, 0xff, 0, 0, 0);
  let sel = -1, k = 0;
  do {
    if (W(c, MD.mouse) === 0) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsText(r18, text, -5); }
      else { const { x, y } = pos(sel); s.gotoxy(win, x, y); s.putsText(win, name(sel), -5); }
    }
    const r = yield* copy.input(c);
    k = r.v;
    if (W(c, MD.clicked) === 1) { sel = k < np ? k : -1; k = 5; continue; }
    if (k === 1) { if (sel !== -1 && sel % 2 > 0) { normal(sel); sel--; } }
    else if (k === 2) { if (sel !== -1) { normal(sel); sel = sel - 2 >= 0 ? sel - 2 : -1; } }
    else if (k === 3) { if (sel !== -1 && sel % 2 < 1 && sel + 1 < np) { normal(sel); sel++; } }
    else if (k === 4) {
      if (sel === -1) { s.gotoxy(r18, cx, cy); s.putsTile(r18, tile, 3); sel = 0; }
      else if (sel + 2 < np) { normal(sel); sel += 2; }
    }
  } while (k !== 5);
  s.destroy(win, 0);
  return sel;
}

/** LAB_1EF7(win, member) (CODE+0x5343a): (power << 8) + spell, or -1 */
export function* spellPickCamp(c: CampCtx, win: W6Win, who: number): CampGen<number> {
  const r = new CampRun(c);
  const after = function* (spell: number): Generator<MenuWait, number, MenuInput> {
    if (c.m.u8(G(c, SPELLS) + 6 * spell + 4) !== 1) return 0;
    c.s.flush();
    const v = yield* (memberPickCamp(c, CAMP_MSG.castOn) as unknown as Generator<MenuWait, number, MenuInput>);
    c.m.w16(G(c, CD.target), v);
    return v;
  };
  return yield* (spellPick(r, win, who, after) as unknown as CampGen<number>);
}

// ---- the effects LAB_1EA4 ---------------------------------------------------------------------------------------------------------------
/** LAB_1E9E(a, v, mode) = LAB_18B5 */
function lean(a: number, v: number, mode: number): number {
  if (mode === 1) { if (v > 0) v = s16(v - a); else if (v > s16(-a)) v = s16(-a); }
  else if (mode === 0) { if (v < 0) v = s16(v + a); else if (v < a) v = a; }
  return s16(v);
}
const effect = (c: CampCtx, d: number, add: number) => c.m.w16(G(c, d), c.m.u16(G(c, d)) + add);
function raise(c: CampCtx, who: number, cur: number, max: number, v: number): void {
  const m = c.m, p = P(c, who);
  m.w16(p + cur, m.u16(p + cur) + v);
  if (s16(m.u16(p + cur)) > s16(m.u16(p + max))) m.w16(p + cur, m.u16(p + max));
}
function lower(c: CampCtx, who: number, off: number, v: number): void {
  const a = P(c, who) + off;
  let x = s16(c.m.u8(a) - v);
  if (x < 0) x = 0;
  c.m.w8(a, x & 0xff);
}

/** LAB_1E04 (CODE+0x50f..): the first kind-7 entity on the party's cell whose facing-side field (E, facing x 2, 2 bits) is 1 or 2, or -1 */
function lockedDoor(c: CampCtx, kind7Only = true): number {
  const { m } = c, B = m.u32(G(c, CD.block));
  let i = m.u8(B + W(c, CD.region) + 1728);
  for (;;) {
    i = findEntity(ctxOf(c), W(c, CD.x), W(c, CD.y), W(c, CD.region), i);
    if (i === -1) return -1;
    if (!kind7Only || m.u8(B + i + 864) === 7) {
      const f = (m.u16(B + 576 + 2 * i) >> (2 * W(c, CD.facing))) & 3;
      if (f === 1 || f === 2) return i;
    }
    i++;
  }
}
/** LAB_1E01(slot) (CODE+0x...): the door open: the door word A4-18146[facing] cleared, the slot's facing-side bits cleared, sound 4 */
function unlock(c: CampCtx, i: number): void {
  const { m } = c, fac = W(c, CD.facing);
  m.w16(G(c, CD.doors) + 2 * fac, 0);
  const ptr = m.u32(G(c, CD.block)) + 576 + 2 * i;
  for (let b = 2 * fac; b < 2 * fac + 2; b++) { const a = ptr + 1 - trunc(b / 8); m.w8(a, m.u8(a) & ~(1 << (b % 8))); }
  sound(c, 4);
}
/** LAB_1E0A(power) (CODE+0x5...): KNOCK-KNOCK on the locked door ahead: A4-3078 = 0x841 + result (0 opened, 1 failed, 2 too strong), A4-3076 = result */
export function knock(c: CampCtx, power: number): number {
  const { m } = c, B = m.u32(G(c, CD.block));
  const i = lockedDoor(c);
  if (i === -1) return -1;
  const diff = m.u8(B + 1584 + i) & 0x1f;
  const hard = ((m.u16(B + 576 + 2 * i) >> (2 * W(c, CD.facing))) & 3) === 2 && diff === 0 ? 1 : 0;
  const p2 = (2 * power) & 0xffff;
  const a = s16(c.random(p2)), b = s16(c.random(p2)), d = s16(c.random(p2));
  const roll = trunc(s16(a + b + d + 3) / 2);
  let res = roll < diff ? 1 : 0;
  if (hard) res = 2;
  if (res === 0) unlock(c, i);
  m.w16(G(c, CD.line), 0x841 + res); m.w16(G(c, CD.sound), res);
  return 0;
}

export function* campEffect(c: CampCtx, caster: number, spell: number, power: number, target: number): CampGen<void> {
  const { m } = c, p = power;
  const dice = (count: number, sides: number, base: number) => charges({ m: c.m, a4: c.a4, random: c.random } as never, base, count, sides);
  switch (s16(spell)) {
    case 10: raise(c, target, 28, 30, dice(2 * p, 8, p)); break;
    case 15: lower(c, target, 293, 25 * p); break;
    case 26: {
      const tp = P(c, target);
      if (s16(m.u8(tp + 420) - p) <= 0) { m.w8(tp + 420, 0); m.w8(tp + 295, 0); } else m.w8(tp + 420, m.u8(tp + 420) - p);
      if (s16(m.u8(tp + 295) - 5 * p) <= 0) { m.w8(tp + 295, 0); m.w8(tp + 420, 0); } else m.w8(tp + 295, m.u8(tp + 295) - 5 * p);
      break;
    }
    case 30: effect(c, -18118, 5 * p); break;
    case 38: effect(c, -18138, 100 * p); break;
    case 39: knock(c, p); break;
    case 41: effect(c, -18134, 50 * p); m.w16(G(c, -18132), lean(trunc((p - 1) / 2) + 1, W(c, -18132), 0)); break;
    case 46: {
      const tp = P(c, target);
      if (m.u8(tp + 417) === 2 && ((3 * p) & 0xffff) > ((21 - m.u8(tp + 303)) & 0xffff)) {
        m.w8(tp + 303, m.u8(tp + 303) - 1);
        if ((c.random(21) & 0xffff) > m.u8(tp + 303)) { m.w8(tp + 417, 3); m.w16(tp + 24, 0); m.w16(tp + 28, 0); } else m.w8(tp + 417, 0);
      }
      break;
    }
    case 51: for (const k of [1, 2, 4, 8, 9]) lower(c, target, 290 + k, 2 * p); break;
    case 53: effect(c, -18130, 50 * p); m.w16(G(c, -18128), lean(5 * p + 70, W(c, -18128), 0)); break;
    case 57: lower(c, target, 297, 25 * p); break;
    case 60:
      c.fx.push(['LAB_1E58', hex16(p)]);
      if (c.eye) yield* (eyeMap({ s: c.s, ws: c.ws, m: c.m, a4: c.a4, fx: c.fx, ...c.eye }, s16(p)) as unknown as CampGen<void>);
      else yield { kind: 'eye', prompt: 'eye', member: -1, regions: [], n: p };
      break;
    case 64: raise(c, target, 24, 26, dice(p, 7, p)); break;
    case 68: effect(c, -18126, 35 * p); m.w16(G(c, -18124), lean(trunc((p - 1) / 2) + 1, W(c, -18124), 0)); break;
    case 70: effect(c, -18122, 50 * p); m.w16(G(c, -18120), lean(5 * p, W(c, -18120), 0)); break;
    case 77: {
      const tp = P(c, target);
      if (m.u8(tp + 417) === 3 && ((3 * p) & 0xffff) > ((18 - m.u8(tp + 303)) & 0xffff)) {
        m.w8(tp + 303, m.u8(tp + 303) - 1);
        m.w8(tp + 417, 0); m.w16(tp + 24, 1); m.w16(tp + 28, trunc(s16(m.u16(tp + 30)) / 10)); m.w16(tp + 38, m.u16(tp + 38) + 1);
      }
      break;
    }
    case 80: raise(c, caster, 28, 30, dice(p, 8, p)); raise(c, caster, 24, 26, dice(p, 2, 0)); break;
    case 81: for (let r = 0; r < 6; r++) raise(c, caster, 40 + 4 * r, 42 + 4 * r, dice(p, 10, 0)); break;
    default: break;   // 62 LOCATE OBJECT and every other spell: nothing
  }
}

/** LAB_1E02(id) (CODE+0x...): the row-18 result line, sound 0 when A4-3076 is set, the pause, the line cleared */
function* resultLine(c: CampCtx, id: number): CampGen<void> {
  const { s, ws } = c;
  s.fillDivider(ws.row18, ws.row18, 0);
  s.flush();
  c.fx.push(['LAB_1E02', hex16(id)]);
  const t = load(c, id);
  poke(c, -10836, t);
  centred(s, ws.row18, t, 0, 0x12);
  if (W(c, CD.sound) !== 0) sound(c, 0);
  yield* pause(c, trunc(W(c, CD.delay) / 2));
  s.fillDivider(ws.row18, ws.row18, 0);
}

/** LAB_1DE6(member, hand) (CODE+0x50da8): the hand's weapon block back to bare hands (the copy of LAB_17F8) */
export function bareHand(c: Pick<CampCtx, 'm' | 'a4'>, who: number, k: number): void {
  const { m } = c, p = c.a4 - 17922 + s16(who) * 0x1b0, h = p + 16 * k;
  m.w8(h + 253, 0); m.w8(h + 252, 0);
  for (let j = 0; j < 8; j++) m.w8(h + 244 + j, 0);
  m.w8(h + 254, 0); m.w8(h + 242, 2); m.w8(h + 243, 2); m.w16(h + 240, 0); m.w8(h + 255, 0x20);
  const a = trunc(m.u8(p + 317) / 5), b = trunc(m.u8(p + 337) / 5);
  const cls = m.u8(p + 415);
  if (cls === 13 || cls === 12) { m.w8(h + 243, trunc(a / 3) + 2); m.w8(h + 255, m.u8(h + 255) | 0x40); m.w8(h + 250, b + 5); }
  else {
    if (a > 0) { m.w8(h + 243, trunc(a / 4) + 1); m.w8(h + 255, m.u8(h + 255) | 0x40); }
    if (b > 0) m.w8(h + 250, b);
  }
}
/** LAB_1DFB(member, slot): one charge used (npc-script.ts `useOne`, the same code), the hand reset run for real */
function useCharge(c: CampCtx, who: number, slot: number): void {
  const fx: Effect[] = [];
  useOne({ m: c.m, a4: c.a4, random: c.random } as never, fx, who, slot);
  for (const [n, a] of fx) if (n === 'LAB_17F8') bareHand(c, parseInt(a.slice(0, 4), 16), parseInt(a.slice(4, 8), 16));
}
const trans = (c: CampCtx, lv: number) => G(c, CD.trans) + s16(lv) * 10;
const pers = (c: CampCtx, lv: number) => G(c, CD.pers) + s16(lv) * 10;

/** LAB_1ECB(member, slot) (CODE+0x...): an entity on the party's cell that takes this item: kind 0x13 (W0 = the item id: flag bits, a
 *  sound, the cursor A4-18148 past it) or a kind-7 door (W1 = the key's id: unlocked, line 0x841). 1 when one did, else 0. */
function keyItem(c: CampCtx, who: number, slot: number): number {
  const { m } = c, B = m.u32(G(c, CD.block)), X = ctxOf(c);
  const id = m.u16(P(c, who) + 64 + 8 * s16(slot));
  let i = m.u8(B + W(c, CD.region) + 1728);
  for (;;) {
    i = findEntity(X, W(c, CD.x), W(c, CD.y), W(c, CD.region), i);
    if (i === -1) return 0;
    if (m.u8(B + 864 + i) === 0x13 && id === m.u16(B + 2 * i)) {
      const e = m.u16(B + 576 + 2 * i), lv = W(c, CD.level);
      setBit(X, trans(c, lv), e & 0xff, 0);
      const hi = (m.u16(B + 576 + 2 * i) >> 8) & 0xff;
      if (hi) setBit(X, trans(c, lv), hi, 1);
      const op = m.u8(B + 1584 + i);
      if (op > 0) {
        if (op >= 14) {
          if (op !== W(c, CD.sndFile)) { m.w16(G(c, CD.sndFile), op); c.fx.push(['LAB_1DA9', hex16(op)]); }
          sound(c, 14);
        } else sound(c, op);
      }
      m.w16(G(c, CD.cursor), i + 1);
      return 1;
    }
    if (m.u8(B + 864 + i) === 7) {
      const f = (m.u16(B + 576 + 2 * i) >> (2 * W(c, CD.facing))) & 3;
      if ((f === 1 || f === 2) && id === m.u16(B + 288 + 2 * i)) {
        unlock(c, i);
        m.w16(G(c, CD.line), 0x841); m.w16(G(c, CD.sound), 0);
        return 1;
      }
    }
    i++;
  }
}

/** LAB_0B76-style list frame (LAB_1EDB): blank, the scroll column of font 2 */
function listFrame(c: CampCtx, win: W6Win, show: number): void {
  const { s } = c;
  s.fill(win, 0x20, 3, 0); s.begin(win);
  const tile = (y: number, ch: number) => { s.gotoxy(win, 1, y); s.putTile(win, ch, 2); };
  tile(0, 0x45);
  for (let y = 1; y < 4; y++) tile(y, 0x47);
  tile(4, 0x46);
  s.end(win);
  if (show) s.redraw(win);
}
/** LAB_0038's number printer (signed, right-aligned) */
export function putNumber(c: CampCtx, win: W6Win, n: number, width: number, pen: number): void {
  const s = c.s, v = s16(n), p = s16(pen);
  const str = Uint8Array.from(`${v < 0 ? '-' : ''}${Math.abs(v)}`, (ch) => ch.charCodeAt(0));
  let w = s16(width);
  while (str.length - w < 0) { if (p >= 16) s.putTile(win, 0x20, p - 15); else s.putText(win, 0x20, p); w--; }
  const tail = str.subarray(str.length - w);
  if (p >= 16) s.putsTile(win, tail, p - 15); else s.putsText(win, tail, p);
}
/** LAB_1F39(win, member, sel, hi) (CODE+0x5...): five rows of the list A4-7932 around `sel` (names A4-9758, counts A4-8674, the slot's mark) */
function itemRows(c: CampCtx, win: W6Win, who: number, sel: number, hi: number): void {
  const { s, m } = c, R = P(c, who), n = W(c, CD.listN);
  listFrame(c, win, 0); s.begin(win);
  for (let d = -2; d <= 2; d++) {
    const i = sel + d;
    if (i < 0 || i >= n) continue;
    const slot = W(c, CD.list + 2 * i);
    const name = cstr(m, G(c, CD.names) + 16 * slot), cnt = W(c, CD.counts + 2 * slot);
    s.gotoxy(win, 2, d + 2);
    if (hi === 1 && d === 0) {
      s.putsText(win, name, 3);
      if (cnt > 0) { while (win.cx < 0xf) s.putText(win, 0x20, 3); putNumber(c, win, cnt, 3, 1); }
      else while (win.cx < 0x12) s.putText(win, 0x20, 3);
    } else {
      s.putsTile(win, name, 3);
      if (cnt > 0) { s.gotoxy(win, 0xf, d + 2); putNumber(c, win, cnt, 3, 0x12); }
    }
    s.gotoxy(win, 0x12, d + 2); s.putTile(win, (m.u8(R + 69 + 8 * slot) + 1) & 0xff, 4);
  }
  s.end(win); s.redraw(win);
}

/** the end shared by LAB_1F67 / LAB_1F42: the command window back, row 18 refilled, the row-24 mark, the result line */
function* campClose(c: CampCtx): CampGen<void> {
  const { s, ws } = c;
  if (ws.cmd) s.end(ws.cmd);
  s.fillDivider(ws.row18, ws.row18, 0);
  s.dividerMark(ws.row24, ws.row18, 0);
  if (W(c, CD.line) > 0) yield* resultLine(c, W(c, CD.line));
}
function campOpen(c: CampCtx): void {
  poke(c, CD.keys, load(c, CAMP_MSG.keys));
  c.m.w16(G(c, CD.tick), 0);
  if (c.ws.cmd) c.s.begin(c.ws.cmd);
}

/** LAB_1F67(member) (CODE+0x54b08): SPELL */
export function* campCast(c: CampCtx, who: number): CampGen<void> {
  const { m, s } = c;
  campOpen(c);
  const win = s.create(0, 0x13, 0x13, 5, 0x0a, -4, 0, 0);
  s.fill(win, 0x20, 3, 0);
  const v = yield* spellPickCamp(c, win, who);
  m.w16(G(c, PD.blink), 0xffff);
  if (v !== -1) {
    const power = trunc(v / 256), spell = v % 256;
    const row = G(c, SPELLS) + 6 * spell, sp = P(c, who) + 40 + 4 * m.u8(row);
    m.w16(sp, m.u16(sp) - Math.imul(m.u8(row + 2), power & 0xffff));
    yield* campEffect(c, who, spell, power, W(c, CD.target));
    const st = P(c, who) + 28;
    m.w16(st, m.u16(st) - ((c.random(power) + m.u8(row + 1) + power) & 0xffff));
    if (s16(m.u16(st)) < 0) { m.w16(st, 0); m.w8(P(c, who) + 292, c.random(6) + 6); }
  }
  s.destroy(win, 0);
  yield* campClose(c);
}

/** LAB_1F42(member) (CODE+0x5430a): USE */
export function* campUse(c: CampCtx, who: number): CampGen<void> {
  const { m, s, ws } = c, R = P(c, who);
  campOpen(c);
  const w1 = s.create(0, 0x13, 0x13, 5, 0x0a, -4, 0, 0); s.fill(w1, 0x20, 3, 0);
  const w2 = s.create(0x14, 0x13, 0x14, 5, 0x14, -5, 0, 0); s.fill(w2, 0x20, 3, 0);
  const name = cstr(m, R, 432).map((x) => (x >= 0x41 && x <= 0x5a ? x + 0x20 : x));
  const title = substitute(load(c, CAMP_MSG.useTitle), name, 0x24);
  row18Text(c, title, 10 - trunc((title.length + 1) / 2));
  s.dividerMark(ws.row24, ws.row18, 0);
  s.begin(w1); s.gotoxy(w1, 2, 1); printMessage(s, CAMP_MSG.usePrompt, w1, 0x12, c.msg); s.end(w1);
  listFrame(c, w2, 0);
  s.flush();
  m.w16(G(c, CD.listN), 0);
  const add = (slot: number) => {
    const id = m.u16(R + 64 + 8 * slot);
    c.fx.push(['read', '0001' + hex16(id)]);
    const rec = c.item(id);
    let j = 0;
    for (; j < rec.length && rec[j]; j++) m.w8(G(c, CD.names) + 16 * slot + j, rec[j]!);
    m.w8(G(c, CD.names) + 16 * slot + j, 0);
    m.w16(G(c, CD.counts) + 2 * slot, m.u8(G(c, -31716) + m.u8(R + 68 + 8 * slot)) === 1 ? m.u8(R + 70 + 8 * slot) : 0);
    m.w16(G(c, CD.list) + 2 * W(c, CD.listN), slot);
    m.w16(G(c, CD.listN), W(c, CD.listN) + 1);
  };
  for (let i = 0; i < m.u8(R + 428); i++) add(i);
  for (let i = 0; i < m.u8(R + 429); i++) add(i + 10);
  const cancel = load(c, CAMP_MSG.useCancel);
  let sel = 0, onCancel = 0, k = 0;
  region(c, 0, w2.x + 2, w2.y + 2, w2.x + 0x13, w2.y + 2);
  region(c, 1, w2.x + 1, w2.y, w2.x + 1, w2.y);
  region(c, 2, w2.x + 1, w2.y + 4, w2.x + 1, w2.y + 4);
  region(c, 3, w1.x + 7, w1.y + 3, cancel.length + w1.x + 6, w1.y + 3);
  region(c, 4, 0xff, 0, 0, 0);
  do {
    s.gotoxy(w1, 7, 3);
    if (onCancel === 1) { s.putsText(w1, cancel, -3); itemRows(c, w2, who, sel, 0); }
    else { s.putsTile(w1, cancel, 3); itemRows(c, w2, who, sel, 1); }
    const inp = yield* campInput(c, null, 'item', who, { list: Array.from({ length: W(c, CD.listN) }, (_, i) => W(c, CD.list + 2 * i)), sel, off: onCancel === 1 });
    k = inp.v;
    if (W(c, MD.clicked) === 1) {
      if (k === 0) k = 5; else if (k === 1) k = 2; else if (k === 2) k = 4; else if (k === 3) { onCancel = 1; k = 5; }
    }
    if (k === 1) { if (onCancel !== 1) onCancel = 1; }
    else if (k === 2) { if (onCancel === 1) onCancel = 0; else if (sel > 0) sel--; }
    else if (k === 3) { if (onCancel === 1) onCancel = 0; }
    else if (k === 4) { if (onCancel === 1) onCancel = 0; else if (sel + 1 < W(c, CD.listN)) sel++; }
  } while (k !== 5);
  const slot = W(c, CD.list + 2 * sel);
  if (onCancel === 0) {
    if (keyItem(c, who, slot)) useCharge(c, who, slot);
    else {
      const id = m.u16(R + 64 + 8 * slot);
      c.fx.push(['read', '0001' + hex16(id)]);
      const rec = c.item(id);
      const sw = s16((rec[28]! << 8) | rec[29]!);
      if (sw !== 0) {
        const power = trunc(sw / 256);
        let spell = sw % 256;
        if (m.u8(G(c, SPELLS) + 6 * spell + 4) === 1) {
          s.flush();
          const v = yield* memberPickCamp(c, CAMP_MSG.useOn);
          m.w16(G(c, CD.target), v);
          if (v === -1) spell = -1;
        }
        if (spell !== -1) { useCharge(c, who, slot); yield* campEffect(c, who, spell, power, W(c, CD.target)); }
      } else if (rec[69] === 4 && W(c, CD.level) === s16((rec[24]! << 8) | rec[25]!)) {
        const lv = s16((rec[24]! << 8) | rec[25]!), X = ctxOf(c);
        setBit(X, trans(c, lv), rec[26]!, 0); setBit(X, pers(c, lv), rec[26]!, 0);
        setBit(X, trans(c, lv), rec[27]!, 1); setBit(X, pers(c, lv), rec[27]!, 1);
        useCharge(c, who, slot);
      } else if (rec[69] === 5) {
        if (W(c, CD.level) === 8) m.w16(G(c, CD.levitate), 1);
        else { m.w16(G(c, CD.line), CAMP_MSG.kind5); m.w16(G(c, CD.sound), 1); }
      } else { m.w16(G(c, CD.line), CAMP_MSG.nothing); m.w16(G(c, CD.sound), 1); }
    }
  }
  s.destroy(w1, 0); s.destroy(w2, 0);
  yield* campClose(c);
}

/** LAB_1DA6 (CODE+0x504f8): the state-0x13 / 0x14 dispatcher; the state goes back to 5 */
export function* campState(c: CampCtx): CampGen<void> {
  const { m } = c;
  m.w16(G(c, CD.line), 0); m.w16(G(c, CD.sound), 0); m.w16(G(c, PD.blink), 0xffff);
  const st = W(c, CD.state), who = W(c, CD.member);
  if (st === 0x13) yield* campCast(c, who);
  if (st === 0x14) yield* campUse(c, who);
  m.w16(G(c, CD.state), 5);
}
