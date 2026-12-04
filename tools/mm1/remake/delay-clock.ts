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

/** the reference machine's calibration (`machine` 25 on the PC/XT) */
export const REF = calibrate(PC_XT);

/**
 * Pass 6 (`mm1-remake-slide-hold`, game-rules 13.4): what a chained arrival's picture is held for. A slide, a spinning floor or a teleport that redraws runs
 * `draw` again from the handler with no delay between (no `machdelay` on that path: every delay the game makes is a recorded frame already), so each square's
 * picture stays up exactly as long as the next square's `draw` takes to run, up to its `to_ega` copy. That is CPU time, not a game unit. The cost model is the
 * 8088's bus (code + book timings): every instruction byte fetched and every memory byte read or written is a 4-clock bus cycle (the 8088's 8-bit BIU); the
 * execution unit overlaps with the fetches, and up to `euClocks` more per instruction when it does not (a bound, **hyp**); EGA wait states are not counted.
 */
export interface RunCost { steps: number; ibytes: number; memBytes: number }
export function busClocks(c: RunCost, euClocks = 0): number { return 4 * (c.ibytes + c.memBytes) + euClocks * c.steps; }
/** an ordinary arrival (`draw` 0xF45 -> `stclr` -> the main loop's key wait, no special cell) measured on the interpreter over 42 squares of 7 screens of the
 *  user's files (`delay-clock.test.ts` measures it again): about 42,000 instructions, 128,000 instruction bytes, 88,000 memory bytes (8,000 in DS, 80,000 in the
 *  back buffer, the shape buffers and video memory) */
export const ARRIVAL: RunCost = { steps: 42000, ibytes: 128000, memBytes: 88000 };
/** the arrival on the reference machine, ms: bus only (lower), bus + 8 EU clocks an instruction (upper), and the middle the playback uses */
export const ARRIVAL_MS = {
  low: busClocks(ARRIVAL) / (PC_XT.mhz * 1000),
  high: busClocks(ARRIVAL, 8) / (PC_XT.mhz * 1000),
  get mid() { return (this.low + this.high) / 2; },
};
/** a chained arrival's hold in `machdelay` units of the reference machine (replaces the 60 picked by eye in round 5) */
export const SLIDE_UNITS = Math.round(ARRIVAL_MS.mid / REF.unitMs);

/** pass 6 (game-rules 13.4): the game delays by many short `machdelay` calls in places (the victory pause: 0x700 calls of 1 unit), and each call rounds its poll
 *  count on its own (`t + t / 2 + 1` with t = units x machine >> 3): a frame carries the polls of its calls on the reference machine, and its length is
 *  polls / polls-per-unit units (on the PC/XT the victory pause is 0x700 x 5 = 8,960 polls = 1,911 units, not 1,792) */
export const framePolls = (units: number): number => pollsFor(units, REF.machine ?? 25);

/** pass 6 (game-rules 13.2): the `wait_` polls for a key the player typed `ms` after the previous one, at the reference machine's poll rate (**hyp**:
 *  `wait_`'s loop is taken to poll as fast as `machdelay`'s). Folded above 4095 (the counters are bytes; only the low bits and the carries matter) so
 *  that a replayed event stays cheap. */
export function pollsForWait(ms: number): number {
  const n = Math.max(0, Math.round(ms * (REF.pollsPerUnit / REF.unitMs)));
  return n > 4095 ? 2048 + (n % 2048) : n;
}
