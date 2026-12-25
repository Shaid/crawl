/**
 * EOB1 camp (overlay units 62a9 and 6b9b): who may study, the memorising and praying window's state, scribing scrolls
 * and resting. Addresses are those of EOB.EXE loaded at 0x1000. The windows are not drawn here; questions are asked
 * through `Camp.ask`, texts are host calls.
 */
import { A, Game } from './rules.ts';
import { distance } from './monsters.ts';

const CHARS = 0xf580, CSIZE = 0xf3, ITEMS = 0x8dd0;
const chr = (ch: number) => (CHARS + CSIZE * ch) & 0xffff;
const sb = (v: number) => (v << 24) >> 24;
/** the window's working tables */
export const W = {
  level: 0xfd9a,           // spell level of each of the 32 spells of a school
  lists: 0xfdba,           // five levels x 9 bytes: count, spells
  used: 0xfde7,            // picks per level
  picks: 0xfdec,           // per spell: wanted, already memorised
} as const;
export const fit = (g: Game, ch: number, what: number): boolean => {
  const c = chr(ch), f = g.u8(c + 1), hp = g.s8(c + 0x1b);
  return !!(what & 1 ? f & 1 : 1) && !(what & 2 && hp <= -10) && !(what & 4 && hp <= 0) && !(what & 8 && f & 4) && !(what & 0x10 && f & 2);
};
const classPlace = (g: Game, ch: number, want: number) =>
  [0, 1, 2].find(i => g.s8(0x35d4 + 4 * g.s8(chr(ch) + 0x20) + i) === want) ?? -1;

/** 1d1c:00f1: the first inventory slot holding an item of this type (and value); -1 = any */
export function findItem(g: Game, ch: number, type: number, value = -1): number {
  for (let s = 0; s < 27; s++) {
    const item = g.u16(chr(ch) + 0x77 + 2 * s);
    if (!item) continue;
    const r = (ITEMS + 14 * item) & 0xffff;
    if (type !== -1 && g.s8(r + 4) !== type) continue;
    if (value !== -1 && g.s8(r + 0xd) !== value) continue;
    return s;
  }
  return -1;
}
const BOOK = 0x1d, SCROLL = 0x22;

// ------------------------------------------------------------------ who (62a9:0416)
export type CampJob = 'memorize' | 'pray' | 'scribe';
/** the members that may do a job: present, on their feet, fed and of the right class */
export function eligible(g: Game, job: CampJob): number[] {
  const mask = job === 'pray' ? 4 : 2;
  return [0, 1, 2, 3, 4, 5].filter(c => {
    const o = chr(c);
    return !!(g.u8(o + 1) & 1) && g.s8(o + 0x1b) > 0 && !!g.u8(o + 0x23) && !!(g.u8(0x1231 + g.s8(o + 0x20)) & mask);
  });
}
/**
 * The member a job falls to: `chosen` is the member picked in the menu (null = left it). The menu is only shown when
 * more than one may; `text` is the game's refusal, if any.
 */
export function chooseMember(g: Game, job: CampJob, chosen: number | null): { ch: number; text: number } {
  const who = eligible(g, job), no = (text: number) => ({ ch: -1, text });
  if (!who.length) return no(job === 'memorize' ? 0x1c : job === 'pray' ? 0x1b : 0x34);
  const only = who.length === 1;
  if (!only && (chosen === null || !who.includes(chosen))) return no(0);
  const ch = only ? who[0]! : chosen!;
  const paladin = classPlace(g, ch, 4), young = paladin !== -1 && g.s8(chr(ch) + 0x24 + paladin) <= 8;
  if (only) return young ? no(0x18) : { ch, text: 0 };       // the only one is taken without the book check
  if (job === 'pray' && young) return no(0x18);
  if (job !== 'pray' && findItem(g, ch, BOOK) === -1) return no(0x19);
  return { ch, text: 0 };
}

// ------------------------------------------------------------------ the memorising window (62a9:097a)
/** spells per level a member may hold */
export function slots(g: Game, ch: number, cleric: boolean): number[] {
  const c = chr(ch), wis = Math.max(0, g.s8(c + 0x13) - 12);
  let out: number[];
  if (cleric) {
    const i = classPlace(g, ch, 2);
    if (i !== -1) {
      const level = g.s8(c + 0x24 + i) - 1;
      out = [0, 1, 2, 3, 4].map(k => {
        const n = g.u8(0x62fe + level * 5 + k);
        return n ? (n + g.u8(0x6330 + wis * 5 + k)) & 0xff : 0;
      });
    } else {
      const p = classPlace(g, ch, 4), level = p === -1 ? 0 : Math.max(0, g.s8(c + 0x24 + p));
      out = [0, 1, 2, 3, 4].map(k => g.u8(0x6358 + level * 5 + k));
    }
  } else {
    const i = classPlace(g, ch, 1), level = i === -1 ? 0 : g.s8(c + 0x24 + i) - 1;
    out = [0, 1, 2, 3, 4].map(k => g.u8(0x6394 + level * 5 + k));
    if (g.call('char.test', ch, 1) << 16 >> 16) { out[3] = (out[3]! << 1) & 0xff; out[4] = (out[4]! << 1) & 0xff; }
  }
  return out;
}
/** the spells the window offers: a mage's are the ones written in his book, a priest's are fixed by the class */
export function known(g: Game, ch: number, cleric: boolean): number {
  if (!cleric) return g.u32(chr(ch) + 0x73);
  return classPlace(g, ch, 2) !== -1 ? 0x007bffff : 0x00800ff2;
}
const list = (ch: number, cleric: boolean) => (chr(ch) + (cleric ? 0x55 : 0x37)) & 0xffff;

/** 62a9:00dd: fill the window's tables from the member's memorised list */
export function openWindow(g: Game, ch: number, cleric: boolean): number[] {
  const have = slots(g, ch, cleric), mask = known(g, ch, cleric);
  for (const [at, n] of [[W.lists, 0x2d], [W.used, 0xa], [W.picks, 0x40], [W.level, 0x20]] as const) g.d.fill(0, at, at + n);
  for (let i = 0, p = cleric ? 0x62c9 : 0x62af; g.u8(p + i) && i < 0x40; i++) g.w8(W.level + i, g.u8(p + i));
  const l = list(ch, cleric);
  for (let i = 0; i < 30; i++) {
    let v = g.s8(l + i);
    if (!v) continue;
    if (v > 0) g.w8(W.picks + 2 * (v - 1) + 1, g.u8(W.picks + 2 * (v - 1) + 1) + 1);
    else v = -v;
    g.w8(W.picks + 2 * (v - 1), g.u8(W.picks + 2 * (v - 1)) + 1);
    const lv = g.s8(W.level + v - 1);
    g.w8(W.used + lv - 1, g.u8(W.used + lv - 1) + 1);
  }
  for (let k = 0; k < 32; k++) {
    if (!(mask & (1 << k))) continue;
    const lv = g.s8(W.level + k) - 1;
    if (lv < 0 || (cleric && !have[lv])) continue;
    const at = W.lists + 9 * lv;
    g.w8(at, g.u8(at) + 1);
    g.w8(at + g.s8(at), k + 1);
  }
  return have;
}
/** the lines of one level: spell number (1..32 of its school), how many are wanted */
export function windowLines(g: Game, level: number): { spell: number; count: number }[] {
  const at = W.lists + 9 * level;
  return Array.from({ length: g.s8(at) }, (_, i) => {
    const spell = g.u8(at + 1 + i);
    return { spell, count: g.u8(W.picks + 2 * (spell - 1)) };
  });
}
export const slotsLeft = (g: Game, have: number[], level: number): number => sb(have[level]!) - g.s8(W.used + level);
/** the window's three changes: one more, one fewer, none of this level (no line check, as compiled) */
export function addPick(g: Game, have: number[], level: number, line: number): void {
  if (slotsLeft(g, have, level) <= 0 || line < 0) return;
  const k = g.u8(W.lists + 9 * level + 1 + line) - 1;
  g.w8(W.picks + 2 * k, g.u8(W.picks + 2 * k) + 1);
  g.w8(W.used + level, g.u8(W.used + level) + 1);
}
export function removePick(g: Game, have: number[], level: number, line: number): void {
  const k = g.u8(W.lists + 9 * level + 1 + line) - 1;
  if (!(have[level]! & 0xff) || !g.u8(W.picks + 2 * k)) return;
  g.w8(W.picks + 2 * k, g.u8(W.picks + 2 * k) - 1);
  g.w8(W.used + level, g.u8(W.used + level) - 1);
}
export function clearLevel(g: Game, level: number): void {
  if (!g.u8(W.used + level)) return;
  for (let i = 1; i <= g.s8(W.lists + 9 * level); i++) {
    const k = g.u8(W.lists + 9 * level + i) - 1;
    g.w8(W.used + level, g.u8(W.used + level) - g.u8(W.picks + 2 * k));
    g.w8(W.picks + 2 * k, 0);
  }
}
/** 62a9:025d: the list as the window leaves it: what was memorised stays, new picks wait (negative) for a rest */
export function closeWindow(g: Game, ch: number, cleric: boolean): void {
  const l = list(ch, cleric);
  g.d.fill(0, l, l + 30);
  const put = (level: number, v: number) => {
    for (let i = 0; i < 6; i++) {
      const at = l + level * 6 + i;
      if (!g.u8(at)) { g.w8(at, v); return; }
    }
  };
  for (let k = 0; k < 32; k++) {
    const want = W.picks + 2 * k, old = want + 1;
    for (;;) {
      if (g.s8(want) < g.s8(old)) g.w8(old, g.u8(want));
      if (g.u8(old)) {
        g.w8(old, g.u8(old) - 1); g.w8(want, g.u8(want) - 1);
        put(g.s8(W.level + k) - 1, k + 1);
      } else if (g.u8(want)) {
        g.w8(want, g.u8(want) - 1);
        g.w16(0xfe2c, 1);
        put(g.s8(W.level + k) - 1, -(k + 1) & 0xff);
      } else break;
    }
  }
}

/** the window as it stands: the level and line shown */
export interface MemoriseWindow { ch: number; cleric: boolean; have: number[]; level: number; line: number }
/** the game's command codes the window takes */
export const MEMORISE = { close: 0x801a, clear: 0x8019, level: 0x801b, add: 0x8020, remove: 0x0c, up: 0x60, down: 0x62, top: 0x5b, bottom: 0x5d, previous: 0x5c, next: 0x66 } as const;
const lineCount = (g: Game, w: MemoriseWindow) => g.s8(W.lists + 9 * w.level);
/** what the loop does before it waits: keep the line inside the list */
function settle(g: Game, w: MemoriseWindow): void {
  if (w.line < 0) w.line = lineCount(g, w) - 1;
  if (!(lineCount(g, w) > w.line)) w.line = 0;
}
export function openMemorise(g: Game, ch: number, cleric: boolean): MemoriseWindow {
  const w = { ch, cleric, have: openWindow(g, ch, cleric), level: 0, line: 0 };
  settle(g, w);
  return w;
}
/** 62a9:097a, one command; true when the window closed (the list is then written back) */
export function memoriseKey(g: Game, w: MemoriseWindow, cmd: number): boolean {
  if (cmd === 0x6e) cmd = MEMORISE.close;
  else if (cmd === MEMORISE.next) cmd = MEMORISE.level + (w.level + 1) % 5;
  else if (cmd === MEMORISE.previous) cmd = MEMORISE.level + (w.level + 4) % 5;
  if (cmd >= MEMORISE.level && cmd <= MEMORISE.level + 4) {
    if (cmd - MEMORISE.level !== w.level) { w.level = cmd - MEMORISE.level; w.line = 0; }
  } else if (cmd === MEMORISE.close) { closeWindow(g, w.ch, w.cleric); return true; }
  else if (cmd === MEMORISE.clear) clearLevel(g, w.level);
  else if ([0x0d, 0x2b, 0x3d, 0x61, 0x6a, MEMORISE.add].includes(cmd)) addPick(g, w.have, w.level, w.line);
  else if ([0x0c, 0x42, 0x69].includes(cmd)) removePick(g, w.have, w.level, w.line);
  else if (cmd === MEMORISE.top) w.line = 0;
  else if (cmd === MEMORISE.bottom) w.line = lineCount(g, w) - 1;
  else if (cmd === MEMORISE.up) w.line -= 1;
  else if (cmd === MEMORISE.down) w.line += 1;
  settle(g, w);
  return false;
}

// ------------------------------------------------------------------ scribing (62a9:1691)
export interface Scroll { spell: number; owner: number; slot: number }
/** one scroll of each mage spell the party carries, by spell number */
export function scrolls(g: Game): (Scroll | null)[] {
  return Array.from({ length: 32 }, (_, k) => {
    for (let c = 0; c < 6; c++) {
      const slot = findItem(g, c, SCROLL, k + 1);
      if (slot >= 0) return { spell: k + 1, owner: c, slot };
    }
    return null;
  });
}
/** the window's six lines */
export const scrollLines = (all: (Scroll | null)[]): Scroll[] => all.filter(s => s !== null).slice(0, 6);
/** drop what the member's book already holds, looking no further than the sixth that it lacks (as compiled) */
export function offer(g: Game, ch: number, all: (Scroll | null)[]): Scroll[] {
  const mask = g.u32(chr(ch) + 0x73);
  for (let k = 0, n = 0; k < 32 && n < 6; k++) {
    if (!all[k]) continue;
    if (mask & (1 << k)) all[k] = null; else n++;
  }
  return scrollLines(all);
}
/** the scroll is written into the book and is gone; there is no chance of failure */
export function scribe(g: Game, ch: number, all: (Scroll | null)[], s: Scroll): void {
  const at = chr(s.owner) + 0x77 + 2 * s.slot, item = g.u16(at), c = chr(ch) + 0x73;
  g.w32(c, (g.u32(c) | (1 << (s.spell - 1))) >>> 0);
  g.w16(at, 0);
  g.w16((ITEMS + 14 * item + 6) & 0xffff, 0xffff);
  all[s.spell - 1] = null;
  g.call('char.redraw', s.owner);
}

export interface ScribeWindow { ch: number; all: (Scroll | null)[]; lines: Scroll[]; line: number }
export const SCRIBE = { close: 0x8023, write: 0x2b, up: 0x60, down: 0x62 } as const;
/** null with the game's text when there is nothing to write */
export function openScribe(g: Game, ch: number, all: (Scroll | null)[]): ScribeWindow | { text: number } {
  const lines = offer(g, ch, all);
  return lines.length ? { ch, all, lines, line: 0 } : { text: 0x33 };
}
/** 62a9:1691, one command; true when the window closed */
export function scribeKey(g: Game, w: ScribeWindow, cmd: number): boolean {
  if (cmd === 0x6e || cmd === SCRIBE.close) return true;
  if (cmd === 0x2b || cmd === 0x3d || cmd === 0x61) {
    scribe(g, w.ch, w.all, w.lines[w.line]!);
    if (w.lines.length === 1) return true;
    w.lines = scrollLines(w.all).slice(0, 6);
    w.line = 0;
  } else if (cmd === SCRIBE.up) w.line = (w.line + w.lines.length - 1) % w.lines.length;
  else if (cmd === SCRIBE.down) w.line = (w.line + 1) % w.lines.length;
  return false;
}

// ------------------------------------------------------------------ resting (6b9b:0000)
export interface Camp {
  /** a yes or no question by the game's text number */
  ask(id: number): boolean;
  /** a key or button pressed since the last look */
  key(): boolean;
}
/** 6b9b:07e2: the member with the fewest hit points among the hurt: place + 1, 0 = none */
export function mostHurt(g: Game): number {
  let best = -1, low = 900;
  for (let c = 0; c < 6; c++) {
    const o = chr(c), hp = g.s8(o + 0x1b);
    if (fit(g, c, 3) && hp < g.s8(o + 0x1c) && hp < low) { best = c; low = hp; }
  }
  return best + 1;
}
/** 6b9b:09d2: the monsters move on; anyone within one square breaks the camp */
export function monstersNear(g: Game): boolean {
  g.w8(0xf442, 1);
  for (const group of [0, 1]) g.call('monsters.turn', group);
  g.w8(0xf442, 0);
  for (let i = 0; i < 30; i++) {
    if (distance(g.u16(A.party), g.u16(A.monsters + 0x1c * i + 2)) < 2) { g.call('camp.monsters'); return true; }
  }
  return false;
}
/** 6b9b:0a92: someone still has a spell to learn */
export function studying(g: Game): boolean {
  for (let c = 0; c < 6; c++) {
    const o = chr(c);
    if (g.s8(o + 0x1b) <= 0 || !g.u8(o + 0x23)) continue;
    const pending = (at: number) => { for (let i = 0; i < 30; i++) if (g.s8(at + i) < 0) return true; return false; };
    // as compiled: a member whose first class is paladin is passed over for priest spells
    if ((classPlace(g, c, 2) !== -1 || classPlace(g, c, 4) !== 0) && pending(o + 0x55)) return true;
    if (classPlace(g, c, 1) !== -1 && findItem(g, c, BOOK) !== -1 && pending(o + 0x37)) return true;
  }
  return false;
}
/** the offset of the game's text in the messages of a rest */
export const REST_TEXT = { prayed: 0x7f46, memorised: 0x7f55, healed: 0x7f67, camped: 0x7f93 } as const;

const present = (g: Game, at: number, len: number, v: number): number => {
  for (let i = 0; i < len; i++) if (g.u8(at + i) === (v & 0xff)) return at + i;
  return -1;
};

/** where the rest stops for the host: a question, or the hour counter redrawn (the game waits 10 frames there) */
export type RestStop = { ask: number } | { hours: number };

/** 6b9b:0000 run to its end at once; true when monsters broke it off */
export function rest(g: Game, camp: Camp): boolean {
  const steps = restSteps(g, () => camp.key());
  let r = steps.next();
  while (!r.done) r = steps.next('ask' in r.value ? camp.ask(r.value.ask) : false);
  return r.value;
}

/** 6b9b:0000 as it passes: each question is answered by the value handed to `next` */
export function* restSteps(g: Game, key: () => boolean): Generator<RestStop, boolean, boolean> {
  if (monstersNear(g)) return true;
  if ([0, 1, 2, 3, 4, 5].some(c => fit(g, c, 1) && !fit(g, c, 0x10)) && !(yield { ask: 0x3b })) return false;
  const count = [0, 1, 2, 3, 4, 5].map(i => g.u8(0x7f40 + i));
  let healing = false, onUntilHealed = false, need = mostHurt(g);
  if (need > 0) for (let c = 0; c < 6; c++) {
    const o = chr(c);
    if (classPlace(g, c, 2) !== -1 && g.s8(o + 0x1b) > 0 && g.u8(o + 2) && g.u8(o + 0x23)) { healing = yield { ask: 0x28 }; break; }
  }
  need = mostHurt(g);
  let hours = 0, step = 0, near = false;
  g.call('camp.hours', hours);
  yield { hours };
  for (;;) {
    step++;
    for (let c = 0; c < 6; c++) {
      const o = chr(c);
      count[c] = (count[c]! + 1) & 0xff;
      if (!g.u8(o + 0x23) || !fit(g, c, 5)) continue;
      // one spell a step: a level's takes its level more steps than the first
      for (const cleric of [true, false]) {
        if (!cleric && findItem(g, c, BOOK) === -1) continue;
        const l = list(c, cleric);
        for (let i = 0; i < 30; i++) {
          if (Math.trunc(i / 6) + 0x30 >= count[c]!) break;
          const v = g.s8(l + i);
          if (v >= 0) continue;
          g.w8(l + i, -v);
          count[c] = 0x30;
          g.call('camp.learnt', c, -v + (cleric ? 25 : 0), cleric ? 1 : 0);
          break;
        }
      }
    }
    if (healing && need > 0) {
      for (let c = 0; c < 6; c++) {
        if (classPlace(g, c, 2) === -1) continue;
        const l = list(c, true);
        if (count[c]! >= 0x30 && [-2, -15, -20].some(v => present(g, l, 30, v) >= 0)) break;
        for (let i = 0; i < 30; i++) {
          const v = g.s8(l + i);
          const amount = v === 2 ? g.roll(1, 8, 0) : v === 15 ? g.roll(2, 8, 1) : v === 20 ? g.roll(3, 8, 3) : 0;
          if (!amount) continue;
          g.w8(l + i, -v);
          count[c] = 0;
          const p = chr(need - 1);
          g.call('camp.healed', c, need - 1);
          g.w8(p + 0x1b, g.s8(p + 0x1b) + amount <= g.s8(p + 0x1c) ? g.u8(p + 0x1b) + amount : g.u8(p + 0x1c));
        }
      }
    }
    if (step === 6) {
      step = 0;
      hours++;
      g.w32(A.clock, (g.u32(A.clock) + 0x7ff8) >>> 0);
      g.call('camp.hours', hours);
      yield { hours };
      for (let c = 0; c < 6; c++) if (fit(g, c, 1) && !fit(g, c, 0x10)) g.call('damage.b', c, 10);     // poison
      if (hours % 8 === 0) {
        let asked = false;
        for (let c = 0; c < 6; c++) {
          const o = chr(c);
          if (g.u8(o + 0x20) === 2) {                        // a paladin's laying on of hands comes back
            const l = o + 0x55, spent = present(g, l, 6, -24);
            if (spent >= 0) g.w8(spent, 24);
            else if (present(g, l, 6, 24) < 0) { const free = present(g, l, 6, 0); if (free >= 0) g.w8(free, 24); }
          }
          if (!fit(g, c, 3)) continue;
          const food = g.u8(o + 0x23);
          if (food) {
            if (g.s8(o + 0x1b) < g.s8(o + 0x1c)) { g.w8(o + 0x1b, g.u8(o + 0x1b) + 1); g.call('char.redraw', c); }
            // as compiled the ring test answers 0 or 1 and only a negative answer eats: camping costs no food
            if ((g.call('char.test', c, 2) << 16 >> 16) < 0) {
              if (food <= 5) { g.w8(o + 0x23, 0); asked = true; } else g.w8(o + 0x23, food - 5);
            }
          } else if (hours % 24 === 0 && g.s8(o + 0x1b) > -10) {
            g.call('damage.b', c, 1);
            g.call('char.redraw', c);
            asked = true;
          }
        }
        if (asked) {                                        // someone starves
          const on = yield { ask: 0x2f };
          g.call('camp.hours', hours);
          yield { hours };
          if (!on) { need = 0; break; }
        }
        need = mostHurt(g);
      }
    }
    if (!studying(g) && !onUntilHealed && need > 0) {
      onUntilHealed = yield { ask: 0x29 };
      g.call('camp.hours', hours);
      yield { hours };
      if (!onUntilHealed) break;
    }
    if (key()) break;
    near = monstersNear(g);
    if (!studying(g) && !onUntilHealed && !healing) break;
    if (!studying(g) && need === 0) break;
    if (key() || near) break;
  }
  if (need === 0 && !near) g.call('camp.done');
  return near;
}

/** what dropping a member does to the maze: an item put on a square, and the quiver's list taken apart */
export interface DropHost {
  place(head: number, block: number, item: number, pos: number): void;
  take(head: number): number;
}
/**
 * 62a9:0000 with 1d1c:035a: the member's things fall on the party's square (each to a place by a d2 and the facing;
 * slot 16 is the quiver, emptied last), and the record changes places with the sixth member, or the fifth, when one of
 * the first four leaves.
 */
export function dropMember(g: Game, ch: number, host: DropHost): void {
  const o = chr(ch);
  if (ch < 0 || !(g.u8(o + 1) & 1)) return;
  g.w8(o + 1, 0);
  const block = g.u16(0xfbca), head = (0xb899 + 9 * block) & 0xffff;
  const fall = (item: number) => host.place(head, block, item, g.s8(0x1a1b + 4 * g.u16(0xfbcc) + g.roll(1, 2, -1)) & 0xffff);
  for (let s = 0; s < 27; s++) {
    const item = g.u16(o + 0x77 + 2 * s);
    if (s !== 16 && item) fall(item);
  }
  while (g.u16(o + 0x97)) {
    const item = host.take(o + 0x97);
    if (item) fall(item);
  }
  if (g.u8(0xa99a) === ch) g.w8(0xa99a, 0);
  if (ch >= 4) return;
  const other = chr(g.u8(chr(5) + 1) & 1 ? 5 : 4);
  const mine = g.d.slice(o, o + 0xf3);
  g.d.copyWithin(o, other, other + 0xf3);
  g.d.set(mine, other);
}
