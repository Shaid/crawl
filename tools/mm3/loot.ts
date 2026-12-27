/** `OV4+0x13E14`: what a fight left behind goes into the party's packs and purse. Its windows: `loot-windows.ts`. */
import { g, type Mem } from './rules-mem';
import { worstCondition, CHAR0, CHAR_SIZE } from './rules';

/** what the program shows and plays on the way, in its order; nothing here is read by a rule */
export interface LootView {
  /** `R+0x971C`: 0x36 where only money was found, 0x24 before each thing */
  cue(n: number): void;
  /** the window opens, on the gold and gems as they were */
  open(): void;
  /** a notice that waits for a key: every pack is full, or a thing that must be taken */
  warn(which: 'full' | 'needed'): void;
  /** `R+0x7ABC`: a pause, once before a thing's page and once after it */
  delay(): void;
  page(member: number, item: number): void;
  /** the last line and the one key wait */
  end(): void;
}
export interface LootHost {
  view?: LootView | undefined;
  redraw(): void;
  /** `OV7+0x0F1C(char, 8)`: every pack is full and a needed item was found; false = leave the finds where they are */
  discard(): boolean;
  note?(e: { e: 'found'; member: number; item: number; slot: number } | { e: 'gold'; gold: number; gems: number }): void;
}
const PARTS = [0x7d, 0x90, 0xa3, 0xb6, 0xc9, 0xdc, 0xef] as const;
/** the engaged and visible places (four ranks of the three groups) */
const RANKS = [0x1f73, 0x3264, 0x3263, 0x3262, 0x3261, 0x3260, 0x325f, 0x325e, 0x325d, 0x325c, 0x325b, 0x325a,
  -0x1ba, 0x3259, 0x3258, 0x3257, 0x3256, 0x3255, 0x3254, 0x3253, -0x1b9, 0x3252, 0x3251, 0x3250, 0x324f, 0x324e];
const count8 = (m: Mem, at: number) => m.r8(g(at));
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
/** `R+0x9CA0`: the items that may not be thrown away (`A4-0x55CE`, sixteen) */
const needed = (m: Mem, id: number) => Array.from({ length: 16 }, (_, i) => m.r8(g(-0x55ce) + i)).includes(id);

/** `OV4+0xEFBA`: close the gaps in a pack */
export function compactPack(m: Mem, ch: number): void {
  const clear = (i: number) => { for (const p of PARTS) m.w8(ch + p + i, 0); };
  for (let i = 0; i < 18; i++) {
    if (m.r8(ch + 0xdc + i)) continue;
    clear(i);
    for (let j = i + 1; j <= 18; j++) {
      if (!m.r8(ch + 0xdc + j)) continue;
      for (const p of PARTS) m.w8(ch + p + i, m.r8(ch + p + j));
      clear(j);
      break;
    }
  }
}

export function handOut(m: Mem, host: LootHost): void {
  const count = () => m.r8(g(-0x1672));
  if (!(m.r8(g(0x709b)) || m.r32(g(0x70a0)) || m.r32(g(0x709c)))) return;
  // while a monster is in sight the finds wait
  if (m.r8(g(-0x104a)) !== 9 && RANKS.some(d => m.r8(g(d)) !== 0)) return;
  for (let i = 0; i < 8; i++) m.w8(g(0x21e8) + i, 0);
  m.w8(g(-0x33ab), 0);
  host.redraw();
  const view = host.view;
  if (!count8(m, 0x709b)) view?.cue(0x36);
  view?.open();
  if (m.r8(g(-0x104a)) !== 2) m.w8(g(-0x104a), 7);
  const full = () => Array.from({ length: count() }, (_, i) => m.r8(chr(i) + 0xed)).every(v => v !== 0);
  // every slot of every pack holds something that cannot be thrown away
  const locked = () => Array.from({ length: count() }, (_, i) => chr(i)).every(c => {
    for (let s = 0; s < 18; s++) if (!(m.r8(c + 0x90 + s) & 0x40) && !needed(m, m.r8(c + 0xdc + s))) return false;
    return true;
  });
  if (full() && locked()) {
    // (sic) the program then fills every condition counter of every member with 1
    for (let i = 0; i < count(); i++) for (let k = 0; k < 16; k++) m.w8(chr(i) + 0x113 + k, 1);
  } else {
    if (full()) view?.warn('full');
    const items = (m.r8(g(0x709b)) << 24) >> 24;
    for (let i = 0; i < items; i++) {
      const id = m.r8(g(0x70ae) + i);
      if (full()) {
        if (!needed(m, id)) continue;
        view?.warn('needed');
        if (!host.discard()) return;
      }
      const all = Array.from({ length: count() }, (_, k) => k);
      const free = (k: number) => m.r8(chr(k) + 0xed) === 0;
      // one with room who is not asleep, paralysed or worse; else anyone with room; else the first, whose last slot is lost
      const who = all.find(k => free(k) && ![8, 11, 12, 13, 14, 15].includes(worstCondition(m, chr(k)) & 0xff)) ?? all.find(free) ?? 0;
      const c = chr(who);
      view?.cue(0x24);
      for (const [from, to] of [[0x70d6, 0xa1], [0x70cc, 0xb4], [0x70c2, 0xc7], [0x70b8, 0xda], [0x70ae, 0xed], [0x70a4, 0x100]] as const) m.w8(c + to, m.r8(g(from) + i));
      view?.delay();
      view?.page(who, id);
      compactPack(m, c);
      view?.delay();
      let slot = 17;
      while (slot > 0 && !m.r8(c + 0xdc + slot)) slot--;
      host.note?.({ e: 'found', member: who, item: id, slot });
    }
    view?.end();
  }
  if (m.r8(g(-0x104a)) !== 2) m.w8(g(-0x104a), 1);
  const gold = m.r32(g(0x70a0)), gems = m.r32(g(0x709c));
  if (gold || gems) host.note?.({ e: 'gold', gold, gems });
  m.w32(g(-0x1308), (m.r32(g(-0x1308)) + gold) >>> 0);
  m.w32(g(-0x1304), (m.r32(g(-0x1304)) + gems) >>> 0);
  m.w32(g(0x709c), 0); m.w32(g(0x70a0), 0); m.w8(g(0x709b), 0);
}
