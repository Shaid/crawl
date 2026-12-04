/**
 * MM1's delay unit (game-rules 12.1, `mm1-remake-delay-clock`). The game's timed waits are busy loops of keyboard polls, and the number of polls per unit is
 * calibrated at start-up by `mach_set_` CODE+0x61A against the BIOS clock:
 *
 *  - `mach_set_`: waits for the BIOS tick word 0:046C to change, then counts the iterations `di` of a loop (two `in al, dx`, two `inc cx` / `loopne`, a read of the
 *    tick word) until three more ticks have passed (3 x 54.925 ms); `di` goes to DS:0xDC; a `di` not greater than 0xCBC (a signed compare: 0x8000 and above count
 *    as small too) is raised to 0xCBC; the byte `machine` DS:0xDA = (di + 0xA3) / 0x146 (CWD then DIV: an `ax` of 0x8000 or more would overflow the division).
 *  - `machdelay` CODE+0x661 (AX units): `t = (AX x word DS:0xDA) >> 3` (the low word of the product), then `t + t / 2 + 1` polls of `mykbhit` CODE+0x306 (DOS
 *    int 21h function 6, DL = 0xFF); a key ends the loop: `mygetch` CODE+0x349 returns it in AX and `clearkey` CODE+0x380 flushes the type-ahead; no key, AX = 0.
 *
 * So one unit is (3 / 16) x machine polls, machine ~ (3 ticks / one calibration iteration) / 326, and a unit lasts 164.78 ms x 3 / (16 x 326) x (T_poll / T_cal)
 * = 0.0948 ms x T_poll / T_cal: the CPU's speed cancels out (the routine's purpose), the ratio of one keyboard poll to one calibration iteration does not.
 * The arithmetic here is the game's (run on the interpreter in `delay-clock.test.ts`, code); T_cal on a 4.77 MHz 8088 comes from the instruction timings of
 * the loop (code + the processor's book timings); the poll's DOS share is not in the game and is a guess (**hyp**), so the unit's length is hyp: about 1.8 ms
 * on the reference machine, 1.0 to 2.6 ms for DOS costs of 800 to 2,500 clocks.
 */

/** `mach_set_` CODE+0x61A: the calibration count `di` -> the byte `machine` (DS:0xDA); null when the game's division would overflow (di + 0xA3 >= 0x8000) */
export function machineByte(di: number): number | null {
  di &= 0xffff;
  const sdi = di >= 0x8000 ? di - 0x10000 : di;
  if (!(sdi > 0xcbc)) di = 0xcbc;                       // cmp di, 0xCBC / jg: signed
  const ax = (di + 0xa3) & 0xffff;
  if (ax & 0x8000) return null;                          // cwd makes dx = 0xFFFF: div bx overflows (int 0)
  return Math.floor(ax / 0x146) & 0xff;
}

/** `machdelay` CODE+0x661: keyboard polls for AX units with the word at DS:0xDA (the `machine` byte and the byte after it) when no key comes */
export function pollsFor(units: number, machineWord: number): number {
  const t = ((units & 0xffff) * (machineWord & 0xffff)) & 0xffff;
  const p = t >>> 3, cx = (p + (p >>> 1) + 1) & 0xffff;
  return cx === 0 ? 0x10000 : cx;                        // `loop` with cx = 0 runs 65,536 times
}

/** the BIOS clock: 1,193,182 / 65,536 Hz */
export const TICK_MS = 65536 / 1193.182;

/** a machine to calibrate on: the clock, the calibration loop's cost and one keyboard poll's cost, in CPU clocks */
export interface DelayProfile { name: string; mhz: number; calClocks: number; pollGameClocks: number; pollDosClocks: number }
/**
 * The reference: an IBM PC/XT (4.77 MHz 8088). Calibration iteration, from the 8088's book timings of the ten instructions at CODE+0x634..0x641: 2 x (in al, dx 8 +
 * inc cx 2 + loopne taken 19) + mov ax, [bx] 17 + inc di 2 + cmp ax, bp 3 + jne taken 16 = 96 clocks (code + timings; the 8088's prefetch and the memory refresh
 * add a little, not modelled). One poll's own instructions (call / ret of mykbhit, the two moves, int 21h's 51, the test of DS:0x61, cbw, machdelay's or / js /
 * pop / loop / push): about 195 clocks (code + timings). DOS function 6 itself (its dispatcher, the CON driver's status request, int 16h): 1,600 clocks (**hyp**).
 */
export const PC_XT: DelayProfile = { name: 'IBM PC/XT 4.77 MHz, DOS (hyp share)', mhz: 4.77, calClocks: 96, pollGameClocks: 195, pollDosClocks: 1600 };

/** what `mach_set_` measures on `p` (the iterations of three ticks, 16-bit as `inc di` keeps them) and what one `machdelay` unit lasts there, in ms */
export function calibrate(p: DelayProfile): { di: number; machine: number | null; pollsPerUnit: number; unitMs: number } {
  const di = Math.floor((3 * TICK_MS * 1000 * p.mhz) / p.calClocks) & 0xffff;
  const machine = machineByte(di);
  const units = 1000, polls = machine === null ? 0 : pollsFor(units, machine);
  const pollMs = (p.pollGameClocks + p.pollDosClocks) / (p.mhz * 1000);
  return { di, machine, pollsPerUnit: polls / units, unitMs: (polls / units) * pollMs };
}
