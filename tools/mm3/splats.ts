/**
 * The pictures the program blits on the portraits as a member is hurt (`charpow.icn`, one frame for each kind of harm:
 * `OV4+0xEF38`, `R+0x9F20`, the bash `R+0x10E44`) or healed (`spfx9.icn`, four frames with a redraw of the view after
 * each: `OV8+0x8C`). They change no memory, so the rules ports only name them here, in the program's order; places and
 * frames are compared with the program (rules_oracle/rules42.py). Nothing listens unless a host asks for them.
 */
export interface Splat { kind: 'hurt' | 'heal'; who: number; frame: number }
export const SPLAT_SHEETS = { hurt: 'charpow.icn', heal: 'spfx9.icn' } as const;
/** a portrait's place (`R+0x945E`'s x and y) */
export const splatAt = (who: number): [number, number] => [38 * who + 11, 0x95];

let sink: Splat[] | null = null;
export function splat(kind: Splat['kind'], who: number, frame: number): void {
  if (who >= 0 && who < 8) sink?.push({ kind, who, frame });
}
/** run something and gather what it blits */
export function gatherSplats<T>(into: Splat[], run: () => T): T {
  const was = sink;
  sink = into;
  try { return run(); } finally { sink = was; }
}
