/**
 * Might & Magic II (Amiga): the non-combat spell dispatcher CODE+0xCD90 and its 41 handlers as a TypeScript port with their prompts and messages
 * (docs/remake-runtime-interpreter-inventory.md phase M3, R1; game-rules 13.4 / 15). The character sheet's cast (`sheet.ts` `castCmd`, CODE+0x6E08) and an item's
 * spell (`sheet.ts` `useCmd` -> CODE+0xF470) call it; each handler runs here on the game's memory through the memory-faithful text layer `textlayer.ts`, so it reads
 * only what the game read, writes the same bytes, takes the same keys, logs the same host calls and draws the same cells on both pages at every key wait
 * (`__tests__/ncspells.test.ts` against rules22 `expspell` / `expcast`, harness `rules_oracle/rules22.py`).
 *
 * The routines the handlers share: the confirm CODE+0xCCE8 (Enter casts, or A4-16140 set by an item), the member pick CODE+0xCC18 (its prompt string's party-size
 * digit patched in the executable's text), the item pick CODE+0xB56E (A-F of the caster's pack), the heal CODE+0xCA58, 'done' CODE+0xCADE, 'failed' CODE+0xCB52
 * (sound 9) and the cast window's close CODE+0xCBD2. The state each handler changes is the one the earlier ports derived (rules4 `castNonCombat`, rules5
 * `castNonCombat2`, harness rules4 `ncspell`): this port draws and waits where the game does, in the game's order, and `__tests__/ncspells.test.ts` checks its
 * state against those ports too. Spell 5 (Location) shows the M screen CODE+0x223A, which is not ported (it waits for the 3D view, inventory M5): the port hands
 * it to the host (`Xp.sub`), the only exception left in R1's cast path.
 *
 * Key waits are named (`XIo.key`'s ctx): castConfirm, cast.member, cast.item, cast.detect (Detect Magic's any key), cast.beacon (Lloyd's Beacon 1 / 2), cast.flyRegion
 * (A-E), cast.flySpot (1-4), cast.teleport (1-9), cast.town (1-5). Retail text and tables are never in this file: strings come from the user's executable (`FeText`).
 */
import { g } from './rules-mem.ts';
import { type Xp, ESC, keyRange, toupper, charOf, putsPea, codeStr, ptrStr, feOf, wCode } from './explore.ts';
import { clearArea, rule44E0 } from './rules9.ts';
import { randRange } from './rules.ts';
import { SPELL_HANDLER_NC } from './rules4.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;
const MODE = -31154, PSIZE = -31066, CASTER = -18380, OK = -31064;

/** the host's routine for a call this port does not port (only CODE+0x223A, the M screen of Location) */
function sub(X: Xp, off: number, args: number[]): number {
  if (!X.sub) throw new Error(`mm2 spells: CODE+0x${off.toString(16)} is not ported (no host routine)`);
  return X.sub(off, args);
}
const rowOf = (X: Xp) => (X.m.r8(A(MODE)) === 2 ? 0x0f : 0x14);
const caster = (X: Xp) => X.m.r32(A(CASTER));
/** a raw key (CODE+0x22586): the word */
const rawKey = (X: Xp, ctx: string) => X.io.key(ctx) & 0xffff;

// ---- the shared routines ------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0xCADE: 'done' on the message line (rows 20-22, 15-17 in battle), a timed wait (CODE+0x6798, an OS-level wait: quiet); A4-31064 = 1 */
export function spellDone(X: Xp) {
  const { m, t } = X;
  const r = rowOf(X);
  t.clear(1, r, 0x26, r + 2);
  t.gotoxy(0x11, r + 1); putsPea(X, 0xcb2a);
  m.w8(A(OK), 1);
}
/** CODE+0xCB52: 'failed' on the message line, sound 9, a timed wait */
export function spellFailed(X: Xp) {
  const { t } = X;
  const r = rowOf(X);
  t.clear(1, r, 0x26, r + 2);
  t.gotoxy(0x0c, r + 1); putsPea(X, 0xcb9e);
  X.io.call('sound', [9]);
}
/** CODE+0xCBD2: the cast window closed (made current first; A4-31298 = 0), the main windows current again, the message area cleared (CODE+0x5312(0)) */
export function closeCast(X: Xp) {
  const { m, t } = X;
  if (!m.r32(A(-31298))) return;
  m.w32(A(-24984), m.r32(A(-31298)));
  t.close(m.r32(A(-31298)));
  m.w32(A(-31298), 0);
  m.w32(A(-24984), m.r32(A(-31302)));
  m.w32(A(-24988), m.r32(A(-31294)));
  clearArea(feOf(X, 'cast'), 0);
}
/** CODE+0xCCE8: the confirm. An item's spell (A4-16140 set) needs none; else the prompt (row 21, 15 in battle) and keys until Enter or Esc (A4-31064 = 1 / 0).
 * Then an antimagic square (A4-21974 bit 1) refuses with 'failed'. 1 = cast */
export function confirmCast(X: Xp): number {
  const { m, t } = X;
  let ok: number;
  if (m.r8(A(-16140))) ok = 1;
  else {
    t.gotoxy(0x16, m.r8(A(MODE)) === 2 ? 0x0f : 0x15); putsPea(X, 0xcd1c);
    const k = keyRange(X, 0x0d, 0x0d, 'castConfirm');
    if (k === 0x0d) { m.w8(A(OK), 1); ok = 1; } else { m.w8(A(OK), 0); ok = 0; }
  }
  if (ok && m.r8(A(-21974)) & 2) { ok = 0; spellFailed(X); }
  return ok;
}
/** CODE+0xCC18: a party member (0..size-1) or Esc. A party of one goes through the confirm; else the prompt string (its pointer A4-28904, its byte 11 patched with
 * the party size's digit) and keys 1..that digit. Esc frees the cast (A4-16138 / -16136 = 0); an antimagic square turns a pick into Esc with 'failed' */
export function pickMemberX(X: Xp): number {
  const { m, t } = X;
  const r = m.r8(A(MODE)) === 2 ? 0x0f : 0x14;
  m.w8(A(OK), 0);
  let k: number;
  if (m.r16(A(PSIZE)) === 1) k = confirmCast(X) ? 0x31 : ESC;
  else {
    const p = m.r32(A(-28904));
    wCode(X, p + 11, (m.r16(A(PSIZE)) + 0x30) & 0xff);
    t.gotoxy(0x18, r + 1); t.puts(ptrStr(X, -28904));
    const hi = s16(((codeStr(X, p)[11] ?? 0) << 24) >> 24);
    k = keyRange(X, 0x31, hi, 'cast.member');
  }
  if (m.r8(A(MODE)) === 2) rule44E0(feOf(X, 'cast.member'));
  if (k !== ESC) { k = (k - 0x31) & 0xffff; m.w8(A(OK), 1); }
  else { m.w16(A(-16138), 0); m.w16(A(-16136), 0); }
  if (m.r8(A(OK)) && m.r8(A(-21974)) & 2) { k = ESC; spellFailed(X); }
  return k;
}
/** CODE+0xB56E: a pack slot of the caster (A-F holding an item) or Esc, after the cast window is closed; Esc frees the cast; an antimagic square: Esc and 'failed' */
export function pickItemX(X: Xp): number {
  const { m, t } = X;
  closeCast(X);
  t.gotoxy(0x18, 0x15); putsPea(X, 0xb584);
  let k: number;
  for (;;) {
    k = toupper(rawKey(X, 'cast.item'));
    let ok = k === ESC;
    if (!ok && s16(k) >= 0x41 && s16(k) <= 0x46) ok = m.r8(caster(X) + s16(k - 0x41) + 58) !== 0;
    if (ok) break;
  }
  if (k !== ESC) { k = (k - 0x41) & 0xffff; m.w8(A(OK), 1); }
  else { m.w16(A(-16138), 0); m.w16(A(-16136), 0); }
  if (m.r8(A(-21974)) & 2) { k = ESC; spellFailed(X); }
  return k;
}
/** CODE+0x4C60(ch, n): the age byte +0x21 plus n, at most 200 */
function ageAdd(X: Xp, ch: number, n: number) {
  const { m } = X;
  m.w8(ch + 0x21, m.r8(ch + 0x21) + n);
  if (m.r8(ch + 0x21) > 0xc8) m.w8(ch + 0x21, 0xc8);
}
/** CODE+0x5692: the facing byte A4-31153 to the (dx, dy) byte step (N E S W; another letter leaves the caller's locals unset: not modelled) */
function step(X: Xp): [number, number] {
  const d = X.m.r8(A(-31153));
  if (d === 0x45) return [1, 0];
  if (d === 0x4e) return [0, 1];
  if (d === 0x53) return [0, 0xff];
  if (d === 0x57) return [0xff, 0];
  throw new Error('mm2 spells: facing byte not N E S W');
}
/** CODE+0xCA58(amount): heal the picked member (not dead / stoned: condition below 0x80): condition bits 0xD0 cleared, HP + amount up to the maximum (+0x74) */
function heal(X: Xp, amount: number) {
  const { m } = X;
  const k = pickMemberX(X);
  if (k === ESC) return;
  const c = charOf(m, k);
  if (m.r8(c + 38) >= 0x80) { spellFailed(X); return; }
  m.w8(c + 38, m.r8(c + 38) & 0x2f);
  m.w16(c + 94, m.r16(c + 94) + amount);
  if (m.r16(c + 94) > m.r16(c + 116)) m.w16(c + 94, m.r16(c + 116));
  if (c === caster(X)) m.w8(A(-31208), 1);
  spellDone(X);
}
const end = (X: Xp, fail: number) => { if (fail) spellFailed(X); else spellDone(X); };

// ---- the handlers (by CODE address) --------------------------------------------------------------------------------------------------------------------------------
type H = (X: Xp) => void;
/** a party counter +1 below `cap` (CMP / BCC), then flags A4-31210 = 1 and A4-31204 = `redraw` */
const bump = (d: number, cap: number, redraw: number): H => X => {
  const { m } = X;
  if (!confirmCast(X)) return;
  if (m.r8(A(d)) < cap) m.w8(A(d), m.r8(A(d)) + 1);
  if (redraw) { m.w8(A(-31204), 1); m.w8(A(-31210), 1); } else { m.w8(A(-31210), 1); m.w8(A(-31204), 0); }
  spellDone(X);
};
/** a flag byte = 1 */
const set1 = (d: number): H => X => { if (!confirmCast(X)) return; X.m.w8(A(d), 1); spellDone(X); };
/** a counter = the caster's level + n */
const levelPlus = (d: number, n: number): H => X => {
  const { m } = X;
  if (!confirmCast(X)) return;
  m.w8(A(d), m.r8(caster(X) + 113) + n);
  m.w8(A(-31210), 1); m.w8(A(-31204), 0);
  spellDone(X);
};
/** Eagle Eye / Wizard Eye: a counter above 0xFA becomes 0xFF, then +5 per caster level while below 0xFA */
const eye = (d: number): H => X => {
  const { m } = X;
  if (!confirmCast(X)) return;
  let lv = m.r8(caster(X) + 113);
  if (m.r8(A(d)) > 0xfa) m.w8(A(d), 0xff);
  while (lv) { lv = (lv - 1) & 0xff; if (m.r8(A(d)) < 0xfa) m.w8(A(d), m.r8(A(d)) + 5); }
  m.w8(A(-31210), 1); m.w8(A(-31204), 0);
  spellDone(X);
};
/** the cures of a picked member (not dead): condition AND `and` (null: 0) */
const cure = (and: number | null): H => X => {
  const { m } = X;
  const k = pickMemberX(X);
  if (k === ESC) return;
  const c = charOf(m, k);
  if (m.r8(c + 38) >= 0x80) { spellFailed(X); return; }
  m.w8(c + 38, and === null ? 0 : m.r8(c + 38) & and);
  if (c === caster(X)) m.w8(A(-31208), 1);
  spellDone(X);
};

const HANDLERS: Record<number, H> = {
  // Awaken (0, 49): every member not dead loses condition bits 0x90
  0xc740: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    for (let i = 0; s16(i) < s16(m.r16(A(PSIZE))); i++) {
      const c = charOf(m, i);
      let cd = m.r8(c + 38);
      if (cd < 0x80) cd &= 0x6f;
      m.w8(c + 38, cd);
    }
    m.w8(A(-31208), 1);
    spellDone(X);
  },
  // Detect Magic (1): the cast window closed, the pack's letters with their charges at the table's cells (A4-28988 columns, A4-28982 rows), any key
  0xa812: X => {
    const { m, t } = X;
    if (!confirmCast(X)) return;
    closeCast(X);
    t.gotoxy(1, 0x14); putsPea(X, 0xa832);
    for (let i = 0; i < 6; i++) {
      t.gotoxy(m.r8(A(-28988) + i), m.r8(A(-28982) + i));
      t.putc(0x41 + i); t.putc(0x2d);
      t.number(m.r8(caster(X) + 64 + i), 1, 0x20);
    }
    while (!rawKey(X, 'cast.detect')) { /* again */ }
    spellDone(X);
  },
  0xa8ca: bump(-31147, 0xfe, 1),          // Light (4, 52)
  // Location (5): the cast window closed, the M screen (not ported: the host's), the view redrawn later; no 'done'
  0xa8fa: X => {
    if (!confirmCast(X)) return;
    closeCast(X);
    sub(X, 0x223a, []);
    X.m.w8(A(-31210), 1); X.m.w8(A(-31204), 0);
  },
  0xa91c: eye(-31136),                    // Eagle Eye (7)
  // Jump (10): two squares ahead when the party is indoors, the square has no wall that way and both steps are open
  0xa974: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    let fail = 0, dx = 0, dy = 0, x1 = 0, y1 = 0;
    const mask = () => m.r8(A(-21976));
    if (m.r8(A(-31202)) === 1) fail++;
    else if (m.r8(A(-21946) + (m.r8(A(-31216)) << 4) + m.r8(A(-31217))) & mask()) fail++;
    else if (m.r8(A(-21974)) & mask() & 0x55) fail++;
    if (!fail) {
      [dx, dy] = step(X);
      x1 = (m.r8(A(-31217)) + dx) & 0xf; y1 = (m.r8(A(-31216)) + dy) & 0xf;
      if (m.r8(A(-21946) + (y1 << 4) + x1) & mask()) fail++;
      else if (m.r8(A(-21690) + (y1 << 4) + x1) & mask() & 0x55) fail++;
    }
    if (fail) { spellFailed(X); return; }
    m.w8(A(-31204), 1); m.w8(A(-31210), 1);
    spellDone(X);
    m.w8(A(-31217), (x1 + dx) & 0xf); m.w8(A(-31216), (y1 + dy) & 0xf);
  },
  0xaaae: bump(-31144, 0xff, 0),          // Levitate (11)
  // Lloyd's Beacon (12): 1 sets the beacon (screen A4-31128, square A4-31127), 2 returns to it
  0xaadc: X => {
    const { m, t } = X;
    if (!confirmCast(X)) return;
    let fail = 0;
    if (m.r8(A(-22016)) & 0x40) fail++;
    else {
      clearArea(feOf(X, 'cast.beacon'), 1);
      t.gotoxy(1, 0x15); putsPea(X, 0xab16);
      const k = keyRange(X, 0x31, 0x32, 'cast.beacon');
      if (k === ESC) fail++;
      else if (k === 0x31) { m.w8(A(-31128), m.r8(A(-31218))); m.w8(A(-31127), (m.r8(A(-31216)) << 4) + m.r8(A(-31217))); }
      else {
        m.w8(A(-31218), m.r8(A(-31128)));
        m.w8(A(-31217), m.r8(A(-31127)) & 0x0f); m.w8(A(-31216), m.r8(A(-31127)) >> 4);
        m.w8(A(-31204), 1); m.w8(A(-31210), 1);
      }
    }
    end(X, fail);
  },
  0xc7a2: levelPlus(-31146, 10),          // (13)
  // Fly (15): a region A-E, then a spot 1-4: the screen of the table A4-28976 (4 per region), the square left to the loader (0xFF, 0xFF)
  0xabcc: X => {
    const { m, t } = X;
    if (!confirmCast(X)) return;
    let fail = 0;
    if (m.r8(A(-22016)) & 0x40) fail++;
    else {
      clearArea(feOf(X, 'cast.flyRegion'), 1);
      t.gotoxy(4, 0x15); putsPea(X, 0xac0a);
      let k: number;
      for (;;) {
        k = toupper(rawKey(X, 'cast.flyRegion'));
        if (k === ESC || (s16(k) >= 0x41 && s16(k) <= 0x45)) break;
      }
      if (k === ESC) fail++;
      else {
        t.putc(k);
        t.gotoxy(0x0b, 0x16); putsPea(X, 0xac84);
        const p = keyRange(X, 0x31, 0x34, 'cast.flySpot');
        if (p === ESC) fail++;
        else {
          t.putc(p);
          m.w8(A(-31216), 0xff); m.w8(A(-31217), 0xff);
          m.w8(A(-31218), m.r8(A(-28976) + (k - 0x41) * 4 + (p - 0x31)));
          m.w8(A(-31204), 1); m.w8(A(-31210), 1);
        }
      }
    }
    end(X, fail);
  },
  0xad22: eye(-31135),                    // Wizard Eye (19)
  0xad7a: bump(-31142, 0xff, 0),          // Guard Dog (23)
  0xada8: bump(-31084, 0xff, 0),          // Shelter (29)
  // Teleport (30): 1-9 squares ahead, no wall test (refused where A4-22016 bit 4 is set)
  0xadd6: X => {
    const { m, t } = X;
    if (!confirmCast(X)) return;
    let fail = 0;
    if (m.r8(A(-22016)) & 0x10) fail++;
    else {
      clearArea(feOf(X, 'cast.teleport'), 1);
      t.gotoxy(0x0d, 0x15); putsPea(X, 0xae10);
      const k = keyRange(X, 0x31, 0x39, 'cast.teleport');
      if (k === ESC) fail++;
      else {
        let n = (k - 0x30) & 0xffff;
        const [dx, dy] = step(X);
        while (n) {
          n = (n - 1) & 0xffff;
          m.w8(A(-31217), (m.r8(A(-31217)) + dx) & 0x0f); m.w8(A(-31216), (m.r8(A(-31216)) + dy) & 0x0f);
        }
        m.w8(A(-31204), 1); m.w8(A(-31210), 1);
      }
    }
    end(X, fail);
  },
  // Recharge Item (34): a pack item with charges gains rand(1, 6)
  0xaeac: X => {
    const { m } = X;
    const k = pickItemX(X);
    if (k === ESC) return;
    const c = caster(X) + s16(k);
    if (!m.r8(c + 64)) { spellFailed(X); return; }
    const r = randRange(m, 1, 6);
    m.w8(c + 64, m.r8(c + 64) + r);
    spellDone(X);
  },
  // Duplication (37): a pack item below id 0xD0 copied into the first free pack slot
  0xaf02: X => {
    const { m } = X;
    let fail = 0;
    const k = pickItemX(X);
    if (k !== ESC) {
      const me = caster(X), s = s16(k);
      if (!m.r8(me + s + 58)) fail++;
      else {
        let j = 0;
        while (j < 6 && m.r8(caster(X) + j + 58)) j++;
        if (j === 6) fail++;
        else {
          const id = m.r8(caster(X) + s + 58);
          if (id >= 0xd0) fail++;
          else {
            m.w8(caster(X) + j + 58, id);
            m.w8(caster(X) + j + 64, m.r8(caster(X) + s + 64));
            m.w8(caster(X) + j + 70, m.r8(caster(X) + s + 70));
          }
        }
      }
    }
    if (fail) spellFailed(X);
    else if (k !== ESC) { spellDone(X); m.w8(A(-31208), 1); }
  },
  // Etherealize (38): one square ahead (refused where A4-22016 bit 5 is set)
  0xaffa: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    if (m.r8(A(-22016)) & 0x20) { spellFailed(X); return; }
    const [dx, dy] = step(X);
    m.w8(A(-31217), (m.r8(A(-31217)) + dx) & 0x0f); m.w8(A(-31216), (m.r8(A(-31216)) + dy) & 0x0f);
    m.w8(A(-31210), 1); m.w8(A(-31204), 0);
    spellDone(X);
  },
  // Enchant Item (47): the plus count (flags +0x46, low 6 bits) + 1 for 50 SP per plus (A4-16138, charged by the cast command)
  0xb050: X => {
    const { m } = X;
    const k = pickItemX(X);
    if (k === ESC) return;
    const c = caster(X) + s16(k);
    const hi = m.r8(c + 70) & 0xc0;
    let lo = m.r8(c + 70) & 0x3f;
    m.w16(A(-16138), lo * 50);
    if (m.r16(caster(X) + 88) < m.r16(A(-16138))) { spellFailed(X); return; }
    if (lo <= 0x3f) lo++;
    lo |= hi;
    m.w8(caster(X) + s16(k) + 70, lo);
    spellDone(X);
  },
  0xc7d0: X => heal(X, 8),                // First Aid (51)
  // Power Cure (53): the sum of rand(1, 10) over the caster's level
  0xc7e2: X => {
    const { m } = X;
    let sum = 0, lv = m.r8(caster(X) + 113);
    while (lv) { lv = (lv - 1) & 0xff; sum = (sum + randRange(m, 1, 10)) & 0xffff; }
    heal(X, sum);
  },
  0xc822: X => heal(X, 15),               // Cure Wounds (55)
  0xc834: levelPlus(-31145, 20),          // (59)
  // Nature's Gate (57): outdoors only (calendar entry 9); the day word picks one of 13 gates
  0xb0ea: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    let fail = 0, i = 12;
    if (m.r8(A(-22016)) & 0x40) fail++;
    else if (m.r16(A(-31158)) !== 9) fail++;
    else {
      const d = m.r16(A(-31180));
      if (d & 1) {
        for (i = 0; i < 13; i++) if (s16(d) < s16(m.r16(A(-28956) + 2 * i))) break;
      }
      if (s16(d) >= 0x96) { m.w16(A(-31158), 8); i = 11; }
      m.w8(A(-31218), m.r8(A(-28930) + i));
      m.w8(A(-31217), m.r8(A(-28917) + i) & 0x0f); m.w8(A(-31216), m.r8(A(-28917) + i) >> 4);
      m.w8(A(-31056), 1); m.w8(A(-31210), 1);
    }
    end(X, fail);
  },
  // (63): the caster's food +8 below 40
  0xb1be: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    const c = caster(X);
    if (m.r8(c + 37) >= 0x28) { spellFailed(X); return; }
    m.w8(c + 37, m.r8(c + 37) + 8);
    spellDone(X);
    m.w8(A(-31208), 1);
  },
  0xc862: cure(0x77),                     // Cure Poison (64)
  // Lasting Light (66): +20, 255 above 0xEB
  0xb1f2: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    if (m.r8(A(-31147)) > 0xeb) m.w8(A(-31147), 0xff); else m.w8(A(-31147), m.r8(A(-31147)) + 0x14);
    m.w8(A(-31204), 1); m.w8(A(-31210), 1);
    spellDone(X);
  },
  0xb22c: X => {                          // (67)
    const { m } = X;
    if (!confirmCast(X)) return;
    m.w8(A(-31143), 1); m.w8(A(-31210), 1); m.w8(A(-31204), 0);
    spellDone(X);
  },
  0xb250: set1(-31139),                   // (69)
  0xc8bc: cure(0x7b),                     // Cure Disease (70)
  // Restore Alignment (71): the picked member's alignment +0x6A = its base +0x0D
  0xb26a: X => {
    const { m } = X;
    const k = pickMemberX(X);
    if (k === ESC) return;
    const c = charOf(m, k);
    m.w8(c + 106, m.r8(c + 13));
    spellDone(X);
    if (caster(X) === c) m.w8(A(-31208), 1);
  },
  // Surface (72): to the recall square A4-22020 of screen A4-22018 (refused where A4-22016 bit 6 is set, or with no recall square)
  0xb2b2: X => {
    const { m } = X;
    if (!confirmCast(X)) return;
    let fail = 0;
    if (m.r8(A(-22016)) & 0x40) fail++;
    else if (!m.r8(A(-22020))) fail++;
    else {
      m.w8(A(-31217), m.r8(A(-22020)) & 0x0f); m.w8(A(-31216), m.r8(A(-22020)) >> 4);
      m.w8(A(-31218), m.r8(A(-22018)));
      m.w8(A(-31204), 1); m.w8(A(-31210), 1);
    }
    end(X, fail);
  },
  0xc916: cure(null),                     // Remove Condition (78)
  0xb318: set1(-31137),                   // (79)
  // Rejuvenate (80): r1 = rand(1, 10), r2 = rand(1, 100): r2 < 50 and age >= 18 takes r1 years off; else adds them and fails
  0xb332: X => {
    const { m } = X;
    const k = pickMemberX(X);
    if (k === ESC) return;
    const c = charOf(m, k);
    const r1 = randRange(m, 1, 10) & 0xff;
    const r2 = s16(randRange(m, 1, 100));
    if (r2 < 0x32 && m.r8(c + 33) >= 0x12) { m.w8(c + 33, m.r8(c + 33) - r1); spellDone(X); return; }
    ageAdd(X, c, r1);
    spellFailed(X);
  },
  // Stone to Flesh (81): a stoned member (condition 0x82) back to 0
  0xc96e: X => {
    const { m } = X;
    const k = pickMemberX(X);
    if (k === ESC) return;
    const c = charOf(m, k);
    if (m.r8(c + 38) !== 0x82) { spellFailed(X); return; }
    m.w8(c + 38, 0);
    spellDone(X);
  },
  0xb3b2: set1(-31140),                   // (83)
  // Raise Dead (87): a dead member (0x81); both age a year; d100 below 11 fails (10 erases: 0xFF); else condition 0, one hit point
  0xc9b6: X => {
    const { m } = X;
    const k = pickMemberX(X);
    if (k === ESC) return;
    const c = charOf(m, k);
    if (m.r8(c + 38) !== 0x81) { spellFailed(X); return; }
    ageAdd(X, caster(X), 1); ageAdd(X, c, 1);
    const r = s16(randRange(m, 1, 100));
    if (r < 0x0b) { if (r === 0x0a) m.w8(c + 38, 0xff); spellFailed(X); return; }
    m.w8(c + 38, 0); m.w16(c + 94, 1);
    spellDone(X);
  },
  0xb3cc: set1(-31138),                   // (89)
  // Town Portal (91): a town 1-5 (refused where A4-22016 bit 6 is set)
  0xb3e6: X => {
    const { m, t } = X;
    if (!confirmCast(X)) return;
    let fail = 0;
    if (m.r8(A(-22016)) & 0x40) fail++;
    else {
      clearArea(feOf(X, 'cast.town'), 1);
      t.gotoxy(0x0a, 0x15); putsPea(X, 0xb41e);
      const k = keyRange(X, 0x31, 0x35, 'cast.town');
      if (k === ESC) fail++;
      else { m.w8(A(-31218), k - 0x31); m.w8(A(-31216), 0xff); m.w8(A(-31217), 0xff); m.w8(A(-31204), 1); m.w8(A(-31210), 1); }
    }
    end(X, fail);
  },
  // Resurrection (94): a dead member (condition 0x80 and up); the caster ages 1, the member 5; its Endurance (+0x27, and +0x73) one less, not from 0
  0xb492: X => {
    const { m } = X;
    const k = pickMemberX(X);
    if (k === ESC) return;
    const c = charOf(m, k);
    if (m.r8(c + 38) < 0x80) { spellFailed(X); return; }
    ageAdd(X, caster(X), 1); ageAdd(X, c, 5);
    let en = m.r8(c + 39);
    if (!en) { spellFailed(X); return; }
    en = (en - 1) & 0xff;
    m.w8(c + 115, en); m.w8(c + 39, en); m.w8(c + 38, 0);
    spellDone(X);
  },
  // Uncurse Item (95): the pack item's byte +0x40 = 1 unless it is 0xFF
  0xb524: X => {
    const { m } = X;
    const k = pickItemX(X);
    if (k === ESC) return;
    const c = caster(X) + s16(k);
    if (m.r8(c + 64) === 0xff) { spellFailed(X); return; }
    m.w8(c + 64, 1);
    spellDone(X);
  },
};

/** the handler address of each spell number (rules4 `SPELL_HANDLER_NC`, the jump table CODE+0xCEF6) */
export const NC_HANDLER = SPELL_HANDLER_NC;
/** CODE+0xCD90(spell): the non-combat handler of `spell` (0..0x5F; another number, or one without a handler, does nothing) */
export function ncDispatch(X: Xp, spell: number) {
  const s = s16(spell);
  if (s < 0 || s >= 0x60) return;
  const h = SPELL_HANDLER_NC[s];
  if (h === null || h === undefined) return;
  const f = HANDLERS[h];
  if (!f) throw new Error(`mm2 spells: no port of handler CODE+0x${h.toString(16)}`);
  f(X);
}
/** the handler addresses this module ports (all of `SPELL_HANDLER_NC`'s: the test checks) */
export const PORTED_HANDLERS = Object.keys(HANDLERS).map(Number);
