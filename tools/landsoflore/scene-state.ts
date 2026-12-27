/**
 * What script functions 146 and 147 (`0fbe` table: the screen of a person or a shop set up and taken down) do to the
 * state the rules read. Ported from the program and compared on made-up state (`rules_oracle/scenestate.py`); what
 * they draw and sound is not here.
 *
 * The control bits in DS:7fd6 matter: with bit 2 set the movement pad does not move, so a click low on the screen
 * reaches the square's script instead of stepping the party.
 */
export interface SceneMemory {
  u16(at: number): number;
  w16(at: number, v: number): void;
  readonly ds: Uint8Array;
  readonly fs: Uint8Array;
}

const WINDOW = 0x7fd6, VOICE_FLAG = 0x7fdc;
/** the far bytes: a scene is up, its kind, the frame was redrawn for it, the keys are held for it, a small one's kind */
const UP = 0x44, KIND = 0x45, FRAMED = 0x46, HELD = 0x47, SMALL = 0x48;

const bits = (m: SceneMemory, set: number, clear = 0) => m.w16(WINDOW, (m.u16(WINDOW) & ~clear) | set);

/** `+0x6f0d0`: the other controls are held */
function hold(m: SceneMemory, full: number): void {
  bits(m, full ? 5 : 1);
  m.fs[HELD] = 1;
  m.fs[KIND] = full;
}

/** `+0x6edb4`: the frame is redrawn around the scene; a full one locks the movement */
function frame(m: SceneMemory, full: number): void {
  if (full) bits(m, 2);
  m.fs[KIND] = full;
  m.fs[FRAMED] = 1;
}

/** script function 146: `[full, frame, hold, keep, kind, page]` */
export function sceneSetUp(m: SceneMemory, args: readonly number[]): void {
  const [full = 0, framed = 0, held = 0, keep = 0, kind = 0] = args;
  m.fs[UP] = 1;
  if (held) hold(m, full ? 1 : 0);
  if (!keep) m.ds[VOICE_FLAG] = 0;
  if (!full && !m.fs[KIND]) m.fs[SMALL] = (kind & 2 ? 1 : 0) + 1;
  if (framed) frame(m, full ? 1 : 0);
}

/** script function 147: `[fade, redraw, free, voice]` */
export function sceneTakeDown(m: SceneMemory, args: readonly number[]): boolean {
  if (!m.fs[UP]) return false;
  m.fs[UP] = 0;
  if (m.fs[FRAMED]) {
    if (m.fs[KIND]) bits(m, 0, 2);
    m.fs[FRAMED] = 0;
  }
  if (m.fs[HELD]) {
    bits(m, 0, m.fs[KIND] ? 5 : 1);
    m.fs[HELD] = 0;
  }
  m.fs[SMALL] = 0;
  m.fs[KIND] = 0;
  m.ds[VOICE_FLAG] = args[3] ?? 0;
  return true;
}
