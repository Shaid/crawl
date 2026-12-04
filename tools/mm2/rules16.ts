/**
 * Might & Magic II (Amiga) rules, pass 18 (game-rules section 29): routines the remake had graded "code" or "hyp", ported from the disassembly and diffed against the
 * game's own code in Unicorn (`rules_oracle/rules20.py`, units `retreat`, `mhit`, `gameover`; tests `__tests__/rules20.test.ts`).
 */
import { type Mem, g } from './rules-mem.ts';
import { charPtr, damageChar, monsterSpellDamage, randRange } from './rules.ts';
import { monsterDies, monsterSpecial } from './rules3.ts';
import { monsterSpray } from './rules6.ts';
import { soundCall } from './sound-calls.ts';

const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const PX = -31217, PY = -31216;

/**
 * CODE+0x11646 `retreat` (harness `retreat`): the end of a fight a member ran from (the round driver, 10.3) and of the prompt's Run. The party is put on the attrib
 * entry square A4-22028 (low nibble x, high nibble y), the found buffer is cleared (CODE+0x63EE: the long A4-16144, the word A4-16146, three bytes each at A4-16150 /
 * -16153 / -16156), A4-31086 + 1, A4-20302 = 1, and unless A4-1315 is set every member of the party (slots 0 .. A4-31066 - 1, signed) with a condition of 0x10 or
 * more becomes 0x81 (dead).
 */
export function retreat(m: Mem, o: { noKill?: boolean; keepFound?: boolean; cond?: number } = {}): void {
  const e = m.r8(g(-22028));
  m.w8(g(PX), e & 0x0f);
  m.w8(g(PY), e >> 4);
  if (!o.keepFound) {
    m.w32(g(-16144), 0); m.w16(g(-16146), 0);
    for (let i = 0; i < 3; i++) { m.w8(g(-16150) + i, 0); m.w8(g(-16153) + i, 0); m.w8(g(-16156) + i, 0); }
  }
  m.w16(g(-31086), (m.r16(g(-31086)) + 1) & 0xffff);
  m.w16(g(-20302), 1);
  if (m.r8(g(-1315)) !== 0 || o.noKill) return;
  for (let i = 0; i < s16(m.r16(g(-31066))); i++) {
    const p = charPtr(m, i);
    if (m.r8(p + 38) >= (o.cond ?? 0x10)) m.w8(p + 38, 0x81);
  }
}

/** a memory with three bytes of a routine's own stack frame (locals the harness does not record) laid over `m` */
class Locals implements Mem {
  private m: Mem; readonly at: number; private b: number[];
  constructor(m: Mem, at: number, b: number[]) { this.m = m; this.at = at; this.b = b; }
  private in(a: number) { return a >= this.at && a < this.at + this.b.length; }
  r8(a: number) { return this.in(a) ? this.b[a - this.at] : this.m.r8(a); }
  r16(a: number) { return (this.r8(a) << 8) | this.r8(a + 1); }
  r32(a: number) { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  w8(a: number, v: number) { if (this.in(a)) this.b[a - this.at] = v & 0xff; else this.m.w8(a, v); }
  w16(a: number, v: number) { this.w8(a, v >> 8); this.w8(a + 1, v); }
  w32(a: number, v: number) { this.w16(a, v >>> 16); this.w16(a + 2, v); }
}
/** where the port keeps CODE+0xFF42's three locals (-5 / -6 / -7 of its frame): outside every memory the rules use */
const FRAME = 0x3effe0;

export interface ApplyHitOpts {
  /** null controls */
  noHalve?: boolean; noClear?: boolean; verbAlways?: boolean; byHits?: boolean; globalFlags?: boolean;
}
/**
 * CODE+0xFF42 `applyHit` (harness `mhit`): the monster melee hit's application after the rolls of CODE+0x10478 (4.1), which leave the damage in A4-3852 and the hits
 * in A4-24113. The text it prints (the attack verb, the target's name, the line CODE+0x10F3E with the hits and damage) is UI; the rules:
 *   - the verb: for a melee attack (A4-24114 != 1) one rand(1, 8) picks it from the table A4-28406; a ranged attack (A4-24114 == 1) prints its own word, no draw
 *   - **damage 0** (A4-3852, whatever the hits): no damage, no special attack (a timed wait CODE+0x132E6)
 *   - otherwise A4-1270 is cleared (so a special attack can follow; a spell hit sets it, CODE+0x1F55E), then CODE+0xFD26: the damage is halved for A4-31130 and,
 *     for a melee attack (A4-24114 == 0), once more for A4-31131 (the party's protection flags, spells 43 / 24), and damage_char (4.3) runs with the routine's
 *     own three locals as the save flags: luck 0, percentage 0, damage type 0xFF (none); then the special attack CODE+0xFD8C (11.3) and the party lines
 */
export function applyHit(m: Mem, o: ApplyHitOpts = {}): void {
  if (m.r8(g(-24114)) !== 1 || o.verbAlways) randRange(m, 1, 8);
  const hit = o.byHits ? m.r8(g(-24113)) !== 0 : m.r16(g(-3852)) !== 0;
  if (!hit) return;
  if (!o.noClear) m.w8(g(-1270), 0);
  if (!o.noHalve) {
    if (m.r8(g(-31130)) !== 0) m.w16(g(-3852), m.r16(g(-3852)) >>> 1);
    if (m.r8(g(-24114)) === 0 && m.r8(g(-31131)) !== 0) m.w16(g(-3852), m.r16(g(-3852)) >>> 1);
  }
  const ch = charPtr(m, m.r8(g(-1272)));
  if (o.globalFlags) {
    m.w8(g(-22064), 0); m.w8(g(-22063), 0); m.w8(g(-22062), 0xff);
    damageChar(m, ch, m.r16(g(-3852)), g(-22064), g(-22063), g(-22062));
  } else {
    const lm = new Locals(m, FRAME, [0, 0, 0xff]);
    damageChar(lm, ch, m.r16(g(-3852)), FRAME, FRAME + 1, FRAME + 2);
  }
  monsterSpecial(m);
}

/**
 * CODE+0x5376 -> the game-over routine CODE+0x14106 (harness `gameover`): page 0, the death counter A4-31090 + 1, a window (7, 6)-(33, 17) with the ten lines of the
 * pointer table A4-28000 at (2, 1 + i) in the pens A4-31308 / A4-31314, the window closed, sound 7, a wait for the key 0x0D (CODE+0x428A: any other key is read
 * and dropped), then the screen byte A4-31218 = the home town A4-31148, the roster read back from disk CODE+0x3290 and the inn's hand-over CODE+0x1A1F8. This is
 * the state half (the picture is the game's own code on the interpreter): `start` before the wait, `end` after Enter.
 */
export function gameOverStart(m: Mem): void {
  m.w16(g(-31090), (m.r16(g(-31090)) + 1) & 0xffff);
  soundCall(7);
}
export function gameOverEnd(m: Mem): void {
  m.w8(g(-31218), m.r8(g(-31148)));
}
/** the keys the routine takes: up to and including the first 0x0D (the wait compares the whole word) */
export function gameOverKeys(keys: number[]): number { const i = keys.findIndex(k => (k & 0xffff) === 0x0d); return i < 0 ? -1 : i + 1; }

/** the six monster spell leaves of verbs 9, 11-14 and 29 (rules4 `monsterSpellVerb` names them by their labels) */
export const VERB_LEAVES = ['v140E', 'v140F', 'v1412', 'v1416', 'v141B', 'v141F'] as const;
export type VerbLeaf = typeof VERB_LEAVES[number];
export interface VerbLeafOpts { /** null controls */ noDie?: boolean; allGold?: boolean; noSwap?: boolean; clearSum?: boolean }
/** the caster dies by its own spell: A4-1309 = the acting slot (A4-1310 set and cleared around it) and monster_dies CODE+0x10E5E (11.4) */
function casterDies(m: Mem) {
  m.w8(g(-1310), 1); m.w8(g(-1309), m.r8(g(-1271))); m.w8(g(-1310), 0);
  monsterDies(m);
}
/**
 * The leaves of the monster spell verbs 9, 11-14 and 29 (harness `mverb`, game-rules 29.4), called from CODE+0x1FB4E after its three message bytes:
 *   - v140E CODE+0x1F912 (verb 9): damage = the caster's HP / 2 + 1 to the members spray1 picks (CODE+0x1F414), then **the caster dies** (no XP queued for it
 *     beyond what monster_dies does)
 *   - v140F CODE+0x1F94E (verb 11): every member (0 .. byte A4-31065 - 1) has the word +0x58 cleared (current spell points)
 *   - v1412 CODE+0x1F988 (verb 12): every member's byte +0x72 is lowered by one unless 0 (the spell level)
 *   - v1416 CODE+0x1F9CC (verb 13): one rand(1, 100); above 65 every member loses its gold (+0x66, long), a hireling (roster index 24 and up) its gems (+0x5C)
 *     instead; 65 and below nothing
 *   - v141B CODE+0x1FA3E (verb 14): n = rand(1, 8), damage = the dice CODE+0x1F6DC with 3 to spray1's members, then with 3 or more in the party n swaps of two
 *     random slots (rand(1, size) - 1 twice each) of the party table A4-31082
 *   - v141F CODE+0x1FAFA (verb 29): the record's attacks (A4-4530) times rand(1, damage A4-4531) **added to** A4-3852 as it stands, to spray1's members, then the
 *     caster dies
 * Text and the monster list are UI (quiet in the harness).
 */
export function monsterVerbLeaf(m: Mem, leaf: VerbLeaf, o: VerbLeafOpts = {}): void {
  const n8 = () => m.r8(g(-31065));
  switch (leaf) {
    case 'v140E': {
      const slot = m.r8(g(-1271));
      m.w16(g(-3852), ((m.r16(g(-1338) + 2 * slot) >>> 1) + 1) & 0xffff);
      monsterSpray(m);
      if (!o.noDie) casterDies(m);
      break;
    }
    case 'v140F': for (let i = 0; i < n8(); i++) m.w16(charPtr(m, i) + 88, 0); break;
    case 'v1412': for (let i = 0; i < n8(); i++) { const p = charPtr(m, i); if (m.r8(p + 114) !== 0) m.w8(p + 114, m.r8(p + 114) - 1); } break;
    case 'v1416': {
      const r = s16(randRange(m, 1, 100));
      for (let i = 0; i < n8(); i++) {
        const p = charPtr(m, i);
        if (r <= 0x41) continue;
        if (!o.allGold && s16(m.r16(g(-31082) + 2 * i)) >= 24) m.w16(p + 92, 0); else m.w32(p + 102, 0);
      }
      break;
    }
    case 'v141B': {
      const n = randRange(m, 1, 8) & 0xff;
      monsterSpellDamage(m, 3);
      monsterSpray(m);
      if (s16(m.r16(g(-31066))) < 3 || o.noSwap) break;
      for (let i = 0; i < n; i++) {
        const a = (randRange(m, 1, m.r16(g(-31066))) - 1) & 0xff;
        const b = (randRange(m, 1, m.r16(g(-31066))) - 1) & 0xff;
        const t = m.r16(g(-31082) + 2 * b);
        m.w16(g(-31082) + 2 * b, m.r16(g(-31082) + 2 * a));
        m.w16(g(-31082) + 2 * a, t);
      }
      break;
    }
    case 'v141F': {
      if (o.clearSum) m.w16(g(-3852), 0);
      const n = m.r8(g(-4530));
      for (let i = 0; i < n; i++) m.w16(g(-3852), (m.r16(g(-3852)) + randRange(m, 1, m.r8(g(-4531)))) & 0xffff);
      monsterSpray(m);
      if (!o.noDie) casterDies(m);
      break;
    }
  }
}
