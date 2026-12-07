/**
 * Might & Magic II (Amiga): the town services of event opcode 0x0E as TypeScript ports with their screens (docs/remake-runtime-interpreter-inventory.md phase M4,
 * game-rules 24). The state halves were ported earlier without the text (rules8 / rules12, harness units `svc*`); here each service routine is ported WHOLE as
 * the oracle recorded it with nothing quiet but the operating system (`rules_oracle/rules17.py` units `pic*`): the text layer, the windows, the services' text
 * set-up CODE+0x1E8B0 with the str.dat text blocks, the character sheet, the right panel, the number and box routines. The ports run on the game's memory
 * through the memory-faithful text layer `textlayer.ts`, so they read only what the game read, write the same bytes, consume the same keys, log the same host calls
 * and draw the same cells on both pages at every key wait (`__tests__/services.test.ts`).
 *
 * Host hooks (`Xp`): keys (named waits), the typed number CODE+0x3EE0 (`num`, as the oracle's stub), the battle CODE+0x51C2 (`battle`), the libc file read for
 * str.dat (`file`) and the view redraw CODE+0x53A0 the cleanup calls (`view`, inventory R5: not ported here).
 *
 * Retail text and tables are never in this file: strings come from the user's executable (`FeText`) or the game's memory.
 */
import { g } from './rules-mem.ts';
import { type Xp, codeStr, cleanup, feOf } from './explore.ts';
import { clearArea } from './rules9.ts';
import { door, encOff } from './svc-common.ts';
import { HALL_PORT } from './svc-hall.ts';
import { TEMPLE_PORT } from './svc-temple.ts';
import { SHOP_PORT } from './svc-shop.ts';
import { TAVERN_PORT } from './svc-tavern.ts';
import { TWO_PORT } from './svc-two.ts';
import { THREE_PORT } from './svc-three.ts';

const A = g;
const s16 = (v: number) => ((v & 0xffff) << 16) >> 16;

// ---- inn (selector 1) -----------------------------------------------------------------------------------------------------------------------------------------------
/** CODE+0x1A132: the inn. The message area cleared (CODE+0x5312(0)), the town's four sign lines (A4-27300[town * 4 + i], rows 19..22), the door prompt; yes: the
 * encounter picture off, every member's town byte (+0x0B) = town + 1, A4-31148 = town, the roster save and the roster screen (host calls); no: the cleanup */
export function innSvc(X: Xp): number {
  const { m, t } = X;
  m.w8(A(-31056), 6);
  clearArea(feOf(X, 'inn'), 0);
  for (let i = 0; i < 4; i++) {
    const p = m.r32(A(-27300) + ((m.r8(A(-31218)) << 4) + i * 4));
    if (p) { t.gotoxy(1, i + 0x13); t.puts(codeStr(X, p)); }
  }
  door(X, 'inn.door');
  if (!m.r8(A(-31057))) return cleanup(X);
  encOff(X);
  for (let k = 0; k < s16(m.r16(A(-31066))); k++) m.w8((A(-10803) + Math.imul(s16(m.r16(A(-31082) + 2 * k)), 130)) >>> 0, m.r8(A(-31218)) + 1);
  m.w8(A(-31148), m.r8(A(-31218)));
  X.io.call('rsave', []);
  X.io.call('roster', []);
  return 0;
}

/** the ported services by oracle unit (`pic*`); the argument is the selector's argument (the item / quest services) */
export const SERVICE_PORT: Record<string, (X: Xp, arg: number) => number> = {
  picinn: X => innSvc(X),
  ...HALL_PORT, ...TEMPLE_PORT, ...SHOP_PORT, ...TAVERN_PORT, ...TWO_PORT, ...THREE_PORT,
};
