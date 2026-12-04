/**
 * Might & Magic II (Amiga): the sound player CODE+0x6FB8(id) as the ported rules call it (game-rules 23.2, 25.3). The rule ports were harnessed with the player quiet,
 * so their footprints do not include it; the call points are marked here with `soundCall(id)` at the place the game's code calls CODE+0x6FB8 (directly, or through
 * the messages CODE+0xCB52 'spell failed' / CODE+0xD29C 'cannot', which sound 9). The engine sets a sink while it runs the rules (`withSounds`); without one the
 * calls do nothing, so the ports' footprints are unchanged. The call points are checked against the game's own code run on the 68000 interpreter
 * (`__tests__/rules18.test.ts`).
 */
let sink: ((id: number) => void) | null = null;

/** CODE+0x6FB8(id) at a ported rule's call point */
export function soundCall(id: number): void { sink?.(id); }

/** run `f` with `s` receiving the sound calls the rules make (nested calls keep the outer sink afterwards) */
export function withSounds<T>(s: (id: number) => void, f: () => T): T {
  const was = sink; sink = s;
  try { return f(); } finally { sink = was; }
}
