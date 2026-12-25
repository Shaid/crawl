/**
 * Gateway to the Savage Frontier (Amiga): the palette of the combat screen,
 * screen mode 0. The fight's set-up selects it (0x1603E -> 0x2AD80 -> 0x41ABA);
 * 0x10028 patches colours 0 (the ground) and 13 of the table at A4-0x7494 by
 * the place and loads it (checked on a made-up table, oracle/palette.py).
 */
const AT = 0x7ffe - 0x7494;

/** 32 colours of 8 bits a gun; `dungeon` is area word 4BE6, `flooded` word 4CF7 (our name: it also stops missiles) */
export function combatColours(data: Uint8Array, place: { dungeon: boolean; flooded: boolean }): number[][] {
  const table = data.slice(AT, AT + 96);
  const [ground, other] = place.flooded ? [[0, 0, 0xa0], [0xf0, 0x50, 0xf0]]
    : !place.dungeon ? [[0xc0, 0x70, 0x30], [0, 0, 0xa0]] : [[0x30, 0x30, 0x30], [0xf0, 0x50, 0xf0]];
  table.set(ground, 0);
  table.set(other, 39);
  return Array.from({ length: 32 }, (_, i) => [...table.subarray(3 * i, 3 * i + 3)]);
}

/** as the Amiga shows them: each gun rounded to 4 bits (as the dungeon view's table is) */
export const shown = (colours: number[][]) => colours.map((c) => c.map((v) => Math.min(15, (v + 8) >> 4) * 17));
