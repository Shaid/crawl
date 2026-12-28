/**
 * The arena (`OV5+0x2858`), compared in `rules_oracle/rules22.py`: the question at the door, a fight against monsters the
 * party's own number of wins chooses, and what a win is worth.
 */
import { g, type Mem } from './rules-mem';
import { CHAR0, CHAR_SIZE, randRange } from './rules.ts';
import { leave } from './services.ts';

/** a wait of the arena's (`arena-windows.ts`): the question, the words that answer it, and the speaker after a fight */
export type ArenaStage = { at: 'door' } | { at: 'reply'; yes: boolean } | { at: 'unfinished' } | { at: 'won'; wins: number };
export interface ArenaHost {
  /** the question at the door; false = not taken up */
  enter(): boolean;
  /** a window that waits for any key */
  told?(stage: Exclude<ArenaStage, { at: 'door' }>): void;
  /** `OV4+0x97E6`: the party is on the map of `A4-0x1665`, which is loaded */
  loadMap(): void;
  /** `OV4+0x60`: the map's entrance */
  entrance(): void;
  /** the three monster pictures of this fight, as monster types */
  pictures?(slot: number, type: number): void;
}
export type ArenaEnd = { how: 'unfinished' } | { how: 'won'; wins: number } | { how: 'declined' } | { how: 'fight' };

const COUNT = -0x1672, MONSTERS = 0x1f72;
/** 0x52 monster types, weakest first, at this place of the program's data */
const TYPES = -0x2184;

export interface ArenaOpts { plus?: number; noHalve?: boolean }

export function arena(m: Mem, h: ArenaHost, o: ArenaOpts = {}): ArenaEnd {
  const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
  const centre = () => { m.w8(g(-0x1666), 7); m.w8(g(-0x1667), 7); m.w8(g(-0x1668), 0); };
  const away = () => {
    m.w8(g(-0x1665), 1);
    // OV5+0x26C4(2, 4)
    h.loadMap();
    leave(m, 4);
  };

  const count = m.r8(g(MONSTERS));
  if (count) {
    for (let i = 0; i < count; i++) {
      if (((m.r16(g(0xdee) + 2 * i) | m.r16(g(0xf42) + 2 * i)) & 0xff) !== 0x80) {
        h.told?.({ at: 'unfinished' });
        centre(); h.entrance();
        return { how: 'unfinished' };
      }
    }
    for (let i = 0; i < m.r8(g(COUNT)); i++) {
      const wins = (m.r8(chr(i) + 0x4e) + 1) & 0xff;
      m.w8(chr(i) + 0x4e, wins);
      m.w32(chr(i) + 0x12c, (m.r32(chr(i) + 0x12c) + wins * (1000 + (o.plus ?? 0))) >>> 0);
    }
    const wins = m.r8(chr(0) + 0x4e);
    h.told?.({ at: 'won', wins });
    m.w8(g(-0x1665), 1);
    m.w8(g(MONSTERS), 0);
    const was = m.r8(g(-0x104a));
    m.w8(g(-0x104a), 0);
    h.loadMap();
    leave(m, 4);
    m.w8(g(-0x104a), was);
    h.entrance();
    return { how: 'won', wins };
  }

  const yes = h.enter();
  h.told?.({ at: 'reply', yes });
  if (!yes) {
    away(); h.entrance();
    return { how: 'declined' };
  }
  centre();
  m.w8(g(MONSTERS), 0);
  const level = m.r8(chr(0) + 0x4e) + 5;
  const type = (i: number) => m.r8(g(TYPES) + i);
  let slot = 0;
  const put = (group: number, t: number) => {
    m.w16(g(0xf42) + 2 * slot, randRange(m, 1, 6) + 6);
    m.w16(g(0xdee) + 2 * slot, randRange(m, 1, 6) + 6);
    m.w16(g(0x11ea) + 2 * slot, group);
    m.w16(g(0x1096) + 2 * slot, randRange(m, 0, m.r8(g(-0x4210) + t)));
    m.w16(g(0x133e) + 2 * slot, 0);
    m.w16(g(0x1492) + 2 * slot, m.r16(g(-0x6120) + 2 * t));
    m.w16(g(0x173a) + 2 * slot, t);
    slot++;
    m.w8(g(MONSTERS), m.r8(g(MONSTERS)) + 1);
  };
  put(0, type(level));
  h.pictures?.(0, type(level));
  for (let group = 1; group < 3; group++) {
    const n = randRange(m, 1, m.r8(g(COUNT)));
    let pick = randRange(m, 1, level - 1);
    if (group === 2 && !o.noHalve) pick >>= 1;
    h.pictures?.(group, type(pick));
    for (let k = 0; k < n; k++) put(group, type(pick));
  }
  return { how: 'fight' };
}
