/**
 * How long one pass of the script loop takes on the machine. A model, graded hypothesis: the parts are measured,
 * the machine's speed is assumed.
 *
 * The original waits at the end of a frame until `b5ee` blanks have passed since the last one (routine 0x6586) and
 * then draws, so a frame lasts that long or as long as its scripts and drawing take, whichever is more. Measured
 * under the emulator: the interpreter spends about 42 instructions per script instruction and about 300 per bitmap
 * before the blitter runs (more when it has to mirror it first); the blitter's memory accesses per 16-pixel word and
 * line depend on the bitmap type. Assumed: the processor of a plain A1200 with chip memory only, 1.3 million
 * instructions a second, and a blitter that gets every memory slot it asks for.
 */
export interface Work { slots: number; instructions: number }

const PER_SCRIPT_INSTRUCTION = 42;
const INSTRUCTIONS_PER_BLANK = 26_000;
const SLOTS_PER_BLANK = 70_000;
/** memory slots per 16-pixel word and line, by bitmap type */
const SLOTS: Record<number, number> = { 0x00: 28, 0x01: 8, 0x02: 16, 0x10: 28, 0x12: 16, 0x14: 38, 0x16: 19 };

/** the shifter needs one word more than the picture is wide */
const words = (width: number) => Math.floor(width / 16) + 1;

export function drawCost(work: Work, type: number, width: number, height: number, mirrored: boolean): void {
  if (width <= 0 || height <= 0) return;
  const area = words(width) * height;
  work.slots += area * (SLOTS[type] ?? 0);
  work.instructions += 300 + (mirrored ? area * (type >= 0x14 ? 38 : 19) : 0);
}

/** a cleared rectangle: eight planes, one memory slot a word */
export function fillCost(work: Work, width: number, height: number): void {
  if (width > 0 && height > 0) work.slots += words(width) * height * 8;
}

/** blanks taken by a pass of `scripts` script instructions and `work` drawing */
export function passBlanks(scripts: number, work: Work): number {
  return Math.ceil((scripts * PER_SCRIPT_INSTRUCTION + work.instructions) / INSTRUCTIONS_PER_BLANK + work.slots / SLOTS_PER_BLANK);
}
