/**
 * The frame runs of the six animation slots (0xb5 bytes each from DS:4ee0): script function 36 starts one of a slot's
 * sixteen-byte entries (set by function 35), function 42 stops it, the upkeep (function 95, and the program's loop)
 * steps the frames, and function 163 reads which entry ran out last. A script may wait in a loop for that, so these are
 * rules although nothing is drawn here. Ported from `MAIN.EXE` (`130a:0c28`, `0cf6`, `012a`, `028a`) and compared with
 * it (`rules_oracle/slots.py`).
 *
 * An entry is eight words: first frame, last frame, how often again, next entry (0xffff: none), ticks before the next,
 * whether a stop still lets it go on to the next (0: yes), a sound (0xffff: none) and the frame it belongs to.
 */
import type { LolRules } from './rules.ts';

export const SLOTS = 0x4ee0, SLOT_SIZE = 0xb5, SLOT_COUNT = 6;
/** the program's tick count as the slots read it */
export const SLOT_CLOCK = 0x384c;
const ENTRIES = 0x15;
const s8 = (v: number) => (v << 24) >> 24, s16 = (v: number) => (v << 16) >> 16;

const dword = (g: LolRules, at: number) => (g.u16(at) | (g.u16(at + 2) << 16)) >>> 0;
const setDword = (g: LolRules, at: number, v: number) => { g.w16(at, v & 0xffff); g.w16(at + 2, v >>> 16); };
const slotAt = (slot: number) => (SLOTS + SLOT_SIZE * slot) & 0xffff;
const entryAt = (g: LolRules, at: number) => (at + ENTRIES + 16 * s8(g.u8(at + 0xf))) & 0xffff;

export function startSlot(g: LolRules, slot: number, entry: number): void {
  const at = slotAt(slot);
  g.w8(at + 0xf, entry);
  const e = entryAt(g, at);
  g.w8(at + 0xc, 1);
  setDword(g, at + 8, (dword(g, SLOT_CLOCK) + s8(g.u8(at + 0xe))) >>> 0);
  g.w8(at + 0x10, g.u8(e));
  g.w8(at + 0x11, 0);
}

export function stopSlot(g: LolRules, slot: number): void {
  const at = slotAt(slot);
  g.w8(at + 0xc, 0);
  g.w8(at + 0xd, 0);
  if (slot === 5) setDword(g, at, 0);
}

/** one frame on; false: the run is over */
export function slotStep(g: LolRules, slot: number, sound: (id: number) => void): boolean {
  const at = slotAt(slot);
  let e = entryAt(g, at);
  setDword(g, at + 8, 0);
  const way = s16(g.u16(e + 2)) >= s16(g.u16(e)) ? 1 : -1;
  g.w8(at + 0x10, g.u8(at + 0x10) + way);
  if ((s8(g.u8(at + 0x10)) & 0xffff) === ((g.u16(e + 2) + way) & 0xffff)) {
    g.w8(at + 0x11, g.u8(at + 0x11) + 1);
    if (s8(g.u8(at + 0x11)) <= s16(g.u16(e + 4)) && !g.u8(at + 0xd)) g.w8(at + 0x10, g.u8(e));
    else {
      g.w8(at + 0x14, g.u8(at + 0xf));
      if (g.u16(e + 6) === 0xffff || (g.u8(at + 0xd) && g.u16(e + 0xa))) {
        g.w8(at + 0xc, 0);
        g.w8(at + 0xd, 0);
        return false;
      }
      setDword(g, at + 8, (dword(g, at + 8) + s16(g.u16(e + 8))) >>> 0);
      g.w8(at + 0xf, g.u8(e + 6));
      e = entryAt(g, at);
      g.w8(at + 0x10, g.u8(e));
      g.w8(at + 0x11, 0);
    }
  }
  if (g.u16(e + 0xc) !== 0xffff && (s8(g.u8(at + 0x10)) & 0xffff) === g.u16(e + 0xe)) sound(g.u16(e + 0xc));
  setDword(g, at + 8, (dword(g, at + 8) + s8(g.u8(at + 0xe))) >>> 0);
  return true;
}

/** `130a:028a`: every slot whose time has come steps. `now` leaves the time out: a script that waits for a run in a
 *  loop of its own takes a step each pass (ours; in the program the clock moves while it loops) */
export function slotUpkeep(g: LolRules, sound: (id: number) => void, now = false): void {
  if (g.u16(0x7fd6) & 8) return;
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const at = slotAt(slot);
    if (!g.u8(at + 0xc) || (!now && dword(g, at + 8) >= dword(g, SLOT_CLOCK))) continue;
    if (slotStep(g, slot, sound)) setDword(g, at + 8, (dword(g, at + 8) + dword(g, SLOT_CLOCK)) >>> 0);
  }
}
