/**
 * Wizardry 6 (Amiga) character creation, ported from Bane's `LAB_123C` (CODE+0x2fb10, `create(name, slot)`) and the
 * routines it calls; game-rules section 13 (rules pass 8). Every rule below is checked against whole runs of the game's
 * own routine under the Unicorn harness (`oracle/chargen.py`, vectors `oracle/chargen-vectors.json`, synthetic tables).
 *
 * The creation tables (race bases, class minimums, class raise strings, resistance strings, skill availability strings,
 * starting item ids, the spell table) are read from the user's own `Bane` at run time (`readChargenTables`); none is
 * stored here. The constants that are instruction immediates inside the per-class formulas (HP base die, skill-start
 * formulas, realm pools, resistance adjustments per race) are ported as code, like `rules.ts`'s level-up dice.
 *
 * The flow is a state machine driven by the player's inputs, in the game's order:
 *   race (menu) -> gender (menu) -> [bonus pool roll] -> class (menu of eligible classes) -> attributes (commands)
 *   -> [finalise: age, HP, stamina, capacity, skills, realm pools, resistances, hands] -> karma (re-roll / keep)
 *   -> [karma table] -> portrait (commands) -> [starting items] -> skills (commands, pages) -> spells (one pick per
 *   granted pick) -> confirm (save / discard).
 * Commands are the game's command-reader region numbers: 1 remove, 2 up, 3 add, 4 down, 5 done (attributes, skills);
 * 1 previous, 3 next, 5 done (portrait); every other value is a no-op.
 */
import { W6Rng } from './rules';

export const REC_SIZE = 432;
export const N_RACES = 11, N_CLASSES = 14, N_SPELLS = 82;

export interface ChargenTables {
  /** race base attributes, 8 letters each (`letter - 'A'`), LAB_1188 */
  race: string[];
  /** class eligibility minimums, 8 letters each, LAB_115F */
  elig: string[];
  /** class raise strings applied when the class is chosen, LAB_1175 */
  raise: string[];
  /** resistance letters per class (14 letters, `(letter - 'A') * 4`), LAB_11D8 (classes may share a string) */
  resist: string[];
  /** skill availability per class, 4 pages ('1' = may be raised), LAB_10B8 */
  skills: string[][];
  /** five starting item ids per class (<= 0 = none), LAB_11CD */
  items: number[][];
  /** the 82 x 6-byte spell table (A4-31698): +0 realm, +1 level, +2 minimum pool, +5 caster mask */
  spells: number[];
}

export type Stage = 'race' | 'gender' | 'class' | 'attr' | 'karma' | 'portrait' | 'skill' | 'spell' | 'confirm' | 'done';

const s8 = (v: number) => ((v & 0xff) ^ 0x80) - 0x80;
const s16 = (v: number) => ((v & 0xffff) ^ 0x8000) - 0x8000;
const tdiv = (a: number, b: number) => Math.trunc(a / b);

// record offsets
const NAME = 0, AGE = 8, HP = 24, STAM = 28, WEIGHT = 32, CAP = 34, LEVEL = 36, SLOTS = 64, HANDS = 240, PICKS = 280, REALM = 284;
const ATTR = 300, SKILL = 308, RESIST = 338, KTAB = 360, SPELLS = 392, PORTRAIT = 412, RACE = 413, GENDER = 414, CLASS = 415, POINTS = 424, NITEMS = 428;
const STR = 0, INT = 1, PIE = 2, VIT = 3, DEX = 4, SPD = 5, PER = 6, KAR = 7;

/** HP base per class (LAB_1203): Random(die) [+ Random(die2)] + bonus (instruction immediates, CODE+0x2ef78..0x2f190) */
const HP_START: ReadonlyArray<[number, number, number]> = [
  [5, 0, 6], [3, 0, 2], [4, 0, 4], [4, 0, 3], [4, 4, 6], [4, 0, 3], [4, 0, 2], [3, 0, 3], [5, 0, 5], [4, 0, 3], [7, 0, 8], [4, 4, 6], [4, 0, 4], [5, 0, 4]];

export class Creation {
  readonly rec = new Uint8Array(REC_SIZE);
  stage: Stage = 'race';
  /** bonus pool (A4-10454, signed word) */
  pool = -1;
  /** class eligibility flags (A4-10008, 14 words) */
  elig: number[] = new Array(N_CLASSES).fill(0);
  cursor = 0;
  added: number[] = [];
  /** karma rolls so far */
  rolls = 0;
  // skills screen
  page = 0; list: number[] = new Array(10).fill(-1); count = 0; pts = 0; anySpecial = false;
  // spells
  group = 0; candidates: number[] = []; private savedKnown: number[] = [];
  /** undefined until confirmed; true = saved */
  saved: boolean | undefined;

  readonly t: ChargenTables; readonly itemRec: (id: number) => Uint8Array; readonly rng: W6Rng; readonly fixedPool: boolean;
  constructor(t: ChargenTables, itemRec: (id: number) => Uint8Array, rng: W6Rng, name: string, fixedPool = false) {
    this.t = t; this.itemRec = itemRec; this.rng = rng; this.fixedPool = fixedPool;
    for (let i = 0; i < name.length; i++) this.rec[NAME + i] = name.charCodeAt(i) & 0xff;
  }

  // --- record access -----------------------------------------------------------------------------------------------
  u8(o: number) { return this.rec[o]; }
  w8(o: number, v: number) { this.rec[o] = v & 0xff; }
  u16(o: number) { return (this.rec[o] << 8) | this.rec[o + 1]; }
  w16(o: number, v: number) { this.rec[o] = (v >> 8) & 0xff; this.rec[o + 1] = v & 0xff; }
  attr(k: number) { return this.rec[ATTR + k]; }

  /** entries the current menu offers (1 = selectable), in menu order */
  offered(): number[] {
    switch (this.stage) {
      case 'race': return new Array(N_RACES).fill(1);
      case 'gender': case 'confirm': return [1, 1];
      case 'class': return this.elig.slice();
      default: return [];
    }
  }

  /** a menu choice (race, gender, class, confirm: 0 = save, 1 = discard) */
  choose(i: number): void {
    const off = this.offered();
    if (!off[i]) throw new Error(`chargen: choice ${i} not offered at ${this.stage}`);
    switch (this.stage) {
      case 'race':
        this.w8(RACE, i);
        this.raiseTo(this.t.race[i]);                    // LAB_1188 -> LAB_1155
        this.stage = 'gender';
        return;
      case 'gender': {
        this.w8(GENDER, i);
        if (i === 1) { this.w8(ATTR + STR, this.attr(STR) - 2); this.w8(ATTR + PER, this.attr(PER) + 1); this.w8(ATTR + KAR, this.attr(KAR) + 1); } // LAB_1198
        let p = this.rng.random(6) + 5;                    // LAB_123C CODE+0x2fb4c
        if (this.rng.random(20) === 0) p += 8;
        if (this.rng.random(20) === 0) p += 8;
        if (this.fixedPool) p = 21;
        this.pool = p;
        this.eligibility();                                // LAB_119E -> LAB_115F
        this.stage = 'class';
        return;
      }
      case 'class':
        this.w8(CLASS, i);
        this.charge(i, this.t.raise[i], true);            // LAB_1175
        this.stage = 'attr'; this.cursor = 0; this.added = new Array(8).fill(0);
        return;
      case 'confirm':
        this.saved = i === 0;
        this.stage = 'done';
        return;
    }
    throw new Error('chargen: no menu at ' + this.stage);
  }

  /** LAB_1155: each attribute below the letter value is set to it (16-bit unsigned compare against a signed value) */
  private raiseTo(s: string): void {
    for (let k = 0; k < 8; k++) {
      const v = s8(s.charCodeAt(k)) - 0x41;
      if (this.attr(k) < (v & 0xffff)) this.w8(ATTR + k, v);
    }
  }

  /** LAB_1158(cls, str, apply): the deficit to each minimum is charged to (a copy of) the pool; flag = copy >= 0 */
  private charge(cls: number, s: string, apply: boolean): void {
    let local = this.pool;
    for (let k = 0; k < 8; k++) {
      let a = this.attr(k);
      const need = s8(s.charCodeAt(k)) - 0x41;
      while (s16(a) < need) {
        a = (a + 1) & 0xffff; local = s16(local - 1);
        if (apply) { this.w8(ATTR + k, this.attr(k) + 1); this.pool = s16(this.pool - 1); }
      }
    }
    this.elig[cls] = local >= 0 ? 1 : 0;
  }

  /** LAB_115F: class 8 needs gender 1 */
  private eligibility(): void {
    for (let c = 0; c < N_CLASSES; c++) {
      if (c === 8 && this.u8(GENDER) !== 1) this.elig[c] = 0;
      else this.charge(c, this.t.elig[c], false);
    }
  }

  /** one command from the command reader */
  command(cmd: number): void {
    if (this.stage === 'attr') return this.attrCmd(cmd);
    if (this.stage === 'portrait') return this.portraitCmd(cmd);
    if (this.stage === 'skill') return this.skillCmd(cmd);
    throw new Error('chargen: no command reader at ' + this.stage);
  }

  /** LAB_11A2: the attribute screen (cursor 0..6; KAR is not offered) */
  private attrCmd(cmd: number): void {
    const c = this.cursor;
    if (cmd === 1) {
      if (this.added[c] > 0) { this.w8(ATTR + c, this.attr(c) - 1); this.added[c]--; this.pool = s16(this.pool + 1); }
    } else if (cmd === 2) this.cursor = c > 0 ? c - 1 : 6;
    else if (cmd === 3) {
      if (this.attr(c) < 18 && this.pool > 0) { this.w8(ATTR + c, this.attr(c) + 1); this.added[c]++; this.pool = s16(this.pool - 1); }
    } else if (cmd === 4) this.cursor = c < 6 ? c + 1 : 0;
    if (cmd === 5 && this.pool <= 0) {
      this.finalise();
      this.stage = 'karma'; this.rolls = 0;
      this.rollKarma();
    }
  }

  /** LAB_123A */
  private finalise(): void {
    this.w8(425, 1); this.w8(426, 1); this.w8(427, this.attr(SPD) + 1); this.w8(430, 100);
    this.vitals();          // LAB_1203
    this.realms();          // LAB_121B
    this.w8(418, 0); this.w8(419, 0); this.w8(421, 0); this.w8(416, 0);
    this.w16(LEVEL, 1); this.w16(38, 1); this.w8(NITEMS, 0);
    for (let k = 0; k < 8; k++) this.w8(272 + k, 0xff);
    this.resists();         // LAB_11D8
  }

  /** LAB_1203: age, HP, stamina, capacity; calls LAB_11FC (skills) between the HP roll and the formulas */
  private vitals(): void {
    this.w8(422, 1); this.w8(423, 10);
    const age = (this.rng.random(1000) + 6570) & 0xffff;
    this.rec.set([0, 0, (age >> 8) & 0xff, age & 0xff], AGE);
    const s = this.attr(STR), v = this.attr(VIT);
    const [d1, d2, b] = HP_START[this.u8(CLASS)] ?? [0, 0, 0];
    let hp = 0;
    if (HP_START[this.u8(CLASS)]) {
      hp = this.rng.random(d1);
      if (d2) hp += this.rng.random(d2);
      hp = s16(hp + b);
      this.skillStart();
    }
    let stam = s16((2 * v + s) * 3), cap = s16((2 * s + v) * 3);
    if (v < 8) hp--;
    if (v > 15) { hp++; stam += v; }
    if (v > 17) { hp++; stam += v; }
    if (s > 15) cap += s;
    if (s > 17) cap += s;
    this.w16(HP, hp); this.w16(HP + 2, hp); this.w16(STAM, stam); this.w16(STAM + 2, stam); this.w16(WEIGHT, 0);
    let c = s16(cap * 15);
    if (this.u8(RACE) === 5) c = tdiv(s16(c * 2), 3);
    this.w16(CAP, c);
  }

  /** LAB_11FC: skill points Random(9)+10, then the class's one or two starting skills (immediates of CODE+0x2ec0c..0x2eee6) */
  private skillStart(): void {
    const a = (k: number) => this.attr(k);
    this.w8(POINTS, this.rng.random(9) + 10);
    const R = (n: number) => this.rng.random(n);
    const avg = (x: number, y: number) => tdiv(x + y, 2);
    let last = 0;
    const set = (k: number, v: number, charge: boolean) => {
      last = v & 0xffff; this.w8(SKILL + k, v);
      if (charge) this.w8(POINTS, this.u8(POINTS) - (v & 0xff));
    };
    switch (this.u8(CLASS)) {
      case 1: set(28, R(4) + tdiv(a(INT), 3) + 3, false); break;
      case 2: set(26, R(4) + tdiv(a(PIE), 3) + 3, false); break;
      case 3: set(15, R(4) + tdiv(avg(a(INT), a(DEX)), 3) + 3, false); break;
      case 4: set(11, R(3) + tdiv(avg(a(INT), a(VIT)), 5) + 2, true); set(7, R(3) + tdiv(avg(a(DEX), a(SPD)), 5) + 2, false); break;
      case 5: set(25, R(4) + tdiv(a(INT), 3) + 3, false); break;
      case 6: set(12, R(4) + tdiv(avg(a(INT), a(DEX)), 3) + 3, false); break;
      case 7: set(27, R(4) + tdiv(avg(a(INT), a(PIE)), 3) + 3, false); break;
      case 8: set(4, R(4) + tdiv(avg(a(DEX), a(SPD)), 3) + 3, false); break;
      case 9: set(28, R(3) + tdiv(a(INT), 5) + 2, true); set(26, R(3) + tdiv(a(PIE), 5) + 2, false); break;
      case 10: case 11: set(1, R(4) + tdiv(avg(a(DEX), a(SPD)), 3) + 3, false); break;
      case 12: set(9, R(3) + tdiv(avg(a(DEX), a(SPD)), 5) + 2, true); set(27, R(3) + tdiv(avg(a(INT), a(PIE)), 5) + 2, false); break;
      case 13: set(9, R(3) + tdiv(avg(a(DEX), a(SPD)), 5) + 2, true); set(16, R(3) + tdiv(avg(a(DEX), a(SPD)), 5) + 2, false); break;
      default: break;
    }
    if (last >= this.u8(POINTS)) this.w8(POINTS, 0);
    else this.w8(POINTS, this.u8(POINTS) - (last & 0xff));
  }

  /** LAB_121B / LAB_120E: realm aptitudes +284..+289 (>= 1) and the spell picks per group +280..+283 */
  private realms(): void {
    let adj = 0;
    if (this.attr(VIT) > 15) adj++;
    if (this.u8(RACE) === 5) adj++;
    if (this.u8(RACE) === 6) adj--;
    const one = [1, 1, 1, 1, 1, 1];
    const base: Record<number, number[]> = { 1: [3, 3, 2, 2, 2, 3], 2: [2, 2, 3, 3, 2, 3], 5: [3, 2, 3, 3, 2, 2], 7: [2, 2, 2, 2, 4, 2], 9: [1, 1, 1, 1, 3, 3] };
    const cls = this.u8(CLASS);
    if (cls < N_CLASSES) {
      const v = base[cls] ?? one;
      v.forEach((x, k) => { const y = adj + x; this.w8(REALM + k, y >= 1 ? y : 1); });
      if (cls === 1) this.w8(PICKS, 2);
      if (cls === 2) this.w8(PICKS + 1, 2);
      if (cls === 5) this.w8(PICKS + 2, 2);
      if (cls === 7) this.w8(PICKS + 3, 2);
      if (cls === 9) { this.w8(PICKS, 1); this.w8(PICKS + 1, 1); }
    }
  }

  /** LAB_11D2 */
  private bump(k: number, d: number): void {
    const v = s16(this.u8(RESIST + k) + d);
    this.w8(RESIST + k, v < 0 ? 0 : v > 125 ? 125 : v);
  }

  /** LAB_11D8: resistances from the class string, race and attribute bonuses, then the two hand blocks and +352.. */
  private resists(): void {
    const cls = this.u8(CLASS);
    if (cls < N_CLASSES) {
      const s = this.t.resist[cls];
      for (let k = 0; k < 14; k++) { this.w8(RESIST + k, 0); this.bump(k, s16((s8(s.charCodeAt(k)) - 0x41) * 4)); }
    }
    const v5 = Math.floor(this.attr(VIT) / 5) * 5;
    switch (this.u8(RACE)) {           // switch CODE+0x2e8f8; races 3 and 9 enter a shared body part-way
      case 0: this.bump(11, 20); break;
      case 1: this.bump(9, 20); break;
      case 2: case 4: this.bump(6, v5); this.bump(12, v5); break;
      case 3: this.bump(12, v5); break;
      case 5: this.bump(12, 25); this.bump(4, 25); this.bump(7, 25); this.bump(10, 25); this.bump(11, 25); break;
      case 6: case 7: this.bump(10, 25); this.bump(8, 10); this.bump(3, -20); break;
      case 8: this.bump(7, 15); this.bump(4, 20); this.bump(3, 20); break;
      case 9: this.bump(3, 20); break;
      case 10: this.bump(12, 25); this.bump(3, 15); break;
      default: break;
    }
    if (this.attr(VIT) > 15) { this.bump(6, 5); this.bump(11, 5); }
    if (this.attr(INT) > 15) this.bump(9, 5);
    if (this.attr(SPD) > 15) { this.bump(7, 5); this.bump(4, 5); }
    for (let h = 0; h < 2; h++) {
      const o = HANDS + 16 * h;
      this.w8(o + 13, 0); this.w8(o + 12, 0);
      for (let k = 0; k < 8; k++) this.w8(o + 4 + k, 0);
      this.w8(o + 14, 0); this.w8(o + 2, 2); this.w8(o + 3, 2); this.w16(o, 0); this.w8(o + 15, 0x20);
    }
    const hf = Math.floor(this.u8(SKILL + 9) / 5), sk = Math.floor(this.u8(SKILL + 29) / 5);
    if (cls === 13 || cls === 12) {
      this.w8(HANDS + 3, tdiv(hf, 3) + 2); this.w8(HANDS + 15, this.u8(HANDS + 15) | 0x40); this.w8(HANDS + 10, sk + 5);
    } else {
      if (hf > 0) { this.w8(HANDS + 3, tdiv(hf, 4) + 1); this.w8(HANDS + 15, this.u8(HANDS + 15) | 0x40); }
      if (sk > 0) this.w8(HANDS + 10, sk);
    }
    if (this.attr(STR) > 15) this.w16(HANDS, this.u16(HANDS) + 1);
    if (this.attr(STR) > 17) this.w16(HANDS, this.u16(HANDS) + 1);
    if (this.attr(DEX) > 15) this.w8(HANDS + 14, this.u8(HANDS + 14) - 5);
    if (this.attr(DEX) > 17) { this.w8(HANDS + 14, this.u8(HANDS + 14) - 5); this.w8(HANDS + 30, this.u8(HANDS + 30) - 5); }
    let ac = 10;
    if (this.attr(SPD) > 15) ac--;
    if (this.attr(SPD) > 17) ac--;
    if (this.u8(RACE) === 5) ac -= 2;
    this.w8(352, ac); this.w8(354, 0);
    for (let k = 3; k < 8; k++) this.w8(352 + k, this.u8(352));
  }

  /** LAB_11B8: one karma roll */
  private rollKarma(): void {
    let k = this.rng.random(19);
    if (this.u8(GENDER) === 1) k++;
    this.w8(ATTR + KAR, k);
    this.rolls++;
  }

  /** the karma screen: `keep = false` rolls again, `keep = true` accepts the shown value */
  karma(keep: boolean): void {
    if (this.stage !== 'karma') throw new Error('chargen: not at karma');
    if (!keep) { this.rollKarma(); return; }
    const kar = this.attr(KAR);                                     // LAB_11C0 / LAB_11BD (the |.| is dead code)
    for (let k = 0; k < 32; k++) this.w8(KTAB + k, 40 - 4 * (kar - 9));
    this.w8(PORTRAIT, 0);
    this.stage = 'portrait';
  }

  /** LAB_122E: 42 portraits */
  private portraitCmd(cmd: number): void {
    const p = this.u8(PORTRAIT);
    if (cmd === 1) this.w8(PORTRAIT, (p + 41) % 42);
    else if (cmd === 3) this.w8(PORTRAIT, (p + 1) % 42);
    else if (cmd === 5) {
      this.startingItems();
      if (this.u8(POINTS) > 0) this.startSkills();
      else this.nextSpells();
    }
  }

  /** LAB_11CD -> LAB_11CA -> LAB_11C1 */
  private startingItems(): void {
    const ids = this.t.items[this.u8(CLASS)] ?? [];
    for (const id of ids) if (s16(id) > 0) this.addItem(id & 0xffff);
  }

  /** LAB_11C1: one 8-byte slot from the item record, then the carried weight */
  addItem(id: number): void {
    const it = this.itemRec(id);
    const g16 = (o: number) => (it[o] << 8) | it[o + 1];
    const n = this.u8(NITEMS);
    const o = SLOTS + 8 * n;
    this.w8(NITEMS, n + 1);
    this.w8(o + 6, it[22] * it[23] + g16(20));
    this.w16(o, id); this.w8(o + 4, it[60]); this.w8(o + 5, it[61]); this.w16(o + 2, g16(30));
    let f = 0;
    const b = it[59];
    if (b & 8) f |= 4;
    if (b & 4) f |= 8;
    if (b & 16) f |= 16;
    if (b & 32) f |= 32;
    if (b & 2) f |= 64;
    this.w8(o + 7, f);
    let w = 0;
    for (let k = 0; k < this.u8(NITEMS); k++) {
      const q = this.u8(SLOTS + 8 * k + 6);
      w = s16(w + s16(this.u16(SLOTS + 8 * k + 2)) * (q >= 1 ? q : 1));
    }
    this.w16(WEIGHT, w);
  }

  /** LAB_10FE: pages 0..3, page 2 only when one of skills 17..21 is already above 0 */
  private startSkills(): void {
    this.anySpecial = false;
    for (let k = 17; k < 22; k++) if (this.u8(SKILL + k) > 0) this.anySpecial = true;
    this.page = 0;
    this.stage = 'skill';
    this.buildPage();
  }

  /** LAB_10B8 / LAB_108B: the page's raisable skills (availability letter '1', or the skill already above 0) */
  private buildPage(): void {
    const pages = this.t.skills[this.u8(CLASS)] ?? ['', '', '', ''];
    const flags = new Array(30).fill(0);
    const firsts = [0, 10, 17, 22];
    pages.forEach((s, p) => { for (let i = 0; i < s.length; i++) flags[firsts[p] + i] = s[i] === '1' || this.u8(SKILL + firsts[p] + i) > 0 ? 1 : 0; });
    const [lo, hi] = [[0, 9], [10, 16], [17, 21], [22, 29]][this.page];
    let n = 0;
    for (let k = lo; k <= hi; k++) if (flags[k] === 1) this.list[n++] = k;
    this.count = n; this.cursor = 0; this.added = new Array(10).fill(0); this.pts = this.u8(POINTS);
  }

  /** LAB_10A1 */
  private skillCmd(cmd: number): void {
    const c = this.cursor;
    if (this.count === 0 && cmd !== 5) return;       // an empty page indexes a stale stack slot in the game (not modelled)
    if (cmd === 1) {
      if (this.added[c] > 0) { const k = this.list[c]; this.w8(SKILL + k, this.u8(SKILL + k) - 1); this.added[c]--; this.pts++; }
    } else if (cmd === 2) this.cursor = c > 0 ? c - 1 : this.count - 1;
    else if (cmd === 3) {
      const k = this.list[c];
      if (this.u8(SKILL + k) < 100 && this.pts > 0) { this.w8(SKILL + k, this.u8(SKILL + k) + 1); this.added[c]++; this.pts--; }
    } else if (cmd === 4) this.cursor = c + 1 < this.count ? c + 1 : 0;
    else if (cmd === 5) {
      this.w8(POINTS, this.pts);
      this.page = (this.page + 1) % 4;
      if (this.page === 2 && !this.anySpecial) this.page = 3;
      if (this.u8(POINTS) > 0) this.buildPage();
      else this.nextSpells();
    }
  }

  private testBit(bytes: ArrayLike<number>, i: number) { return (bytes[i >> 3] >> (i & 7)) & 1; }

  /** LAB_123C's spell loop: group g while +280+g > 0; LAB_1144 offers the level-1 spells of the group's caster mask */
  private nextSpells(): void {
    for (; this.group < 4; this.group++) {
      if (this.u8(PICKS + this.group) === 0) continue;
      const mask = [8, 4, 1, 2][this.group];
      this.savedKnown = Array.from(this.rec.subarray(SPELLS, SPELLS + 12));
      const cand: number[] = [];
      for (let s = 0; s < N_SPELLS; s++) {
        if ((this.t.spells[s * 6 + 5] & mask) && this.t.spells[s * 6 + 1] <= 1 && !this.testBit(this.savedKnown, s)) cand.push(s);
      }
      if (cand.length === 0) continue;   // the game would re-enter LAB_1144 forever here (no harness vector)
      this.candidates = cand;
      this.stage = 'spell';
      return;
    }
    this.stage = 'confirm';
  }

  /** LAB_1144 after the picker returned `id` */
  pickSpell(id: number): void {
    if (this.stage !== 'spell' || !this.candidates.includes(id)) throw new Error(`chargen: spell ${id} not offered`);
    this.rec.set(this.savedKnown, SPELLS);
    this.rec[SPELLS + (id >> 3)] |= 1 << (id & 7);
    let pts = (this.t.spells[id * 6 + 1] * 2 + 1) & 0xffff;
    const realm = this.t.spells[id * 6];
    const mx = this.u16(42 + 4 * realm);
    const min = this.t.spells[id * 6 + 2];
    if (((mx + pts) & 0xffff) < min) pts = (min - mx) & 0xffff;
    this.w16(42 + 4 * realm, mx + pts);
    this.w16(40 + 4 * realm, this.u16(40 + 4 * realm) + pts);
    this.w8(PICKS + this.group, this.u8(PICKS + this.group) - 1);
    this.nextSpells();
  }
}

// --- PCFILE.DBS (the roster file) -----------------------------------------------------------------------------------
/** header (24 bytes, mirrored at A4-29130): record size, slot count, records' file offset, one flag per slot (0 free, 1 roster, 2 in party) */
export interface PcHeader { recSize: number; slots: number; dataOff: number; flags: number[] }
export function readPcHeader(pc: Uint8Array): PcHeader {
  const dv = new DataView(pc.buffer, pc.byteOffset, pc.byteLength);
  return { recSize: dv.getUint16(0), slots: dv.getUint16(2), dataOff: dv.getUint32(4), flags: Array.from(pc.subarray(8, 24)) };
}
/** LAB_1043 (CODE+0x29b72): the record of `slot` (read: mode 0) */
export function pcRecord(pc: Uint8Array, slot: number): Uint8Array {
  const h = readPcHeader(pc);
  const o = h.dataOff + slot * h.recSize;
  return pc.slice(o, o + h.recSize);
}
/** LAB_123C's save: LAB_1043(rec, slot, 1) writes the record, then flag[slot] = 1 and the 24-byte header is written back */
export function pcSave(pc: Uint8Array, slot: number, rec: Uint8Array): void {
  const h = readPcHeader(pc);
  pc.set(rec.subarray(0, h.recSize), h.dataOff + slot * h.recSize);
  pc[8 + slot] = 1;
}
/** LAB_125C: delete = flag[slot] = 0, header written back */
export function pcDelete(pc: Uint8Array, slot: number): void { pc[8 + slot] = 0; }
/** LAB_1245: first slot below the slot count whose flag is 0, or -1 */
export function pcFreeSlot(pc: Uint8Array): number {
  const h = readPcHeader(pc);
  for (let s = 0; s < h.slots; s++) if (pc[8 + s] === 0) return s;
  return -1;
}
/** an empty roster file in the game's layout (16 slots of 432 bytes after the header) */
export function emptyPcFile(slots = 16): Uint8Array {
  const pc = new Uint8Array(24 + slots * REC_SIZE);
  const dv = new DataView(pc.buffer);
  dv.setUint16(0, REC_SIZE); dv.setUint16(2, slots); dv.setUint32(4, 24);
  return pc;
}

// --- tables from the user's Bane -------------------------------------------------------------------------------------
/** CMP.L #n,D0 / BCC / ASL.L / MOVE.W tbl(PC,D0) / JMP: case targets */
export function switchTargets(code: Uint8Array, off: number): number[] {
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  if (dv.getUint16(off) !== 0xb0bc || dv.getUint16(off + 10) !== 0x303b || dv.getUint16(off + 14) !== 0x4efb) throw new Error('wizardry6: chargen switch not found at CODE+0x' + off.toString(16));
  const n = dv.getUint32(off + 2);
  const d8 = s8(code[off + 13]);
  return Array.from({ length: n }, (_, i) => off + 16 + dv.getInt16(off + 12 + d8 + 2 * i));
}
export function caseOperands(code: Uint8Array, t: number): { peas: number[]; imms: number[] } {
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const peas: number[] = [], imms: number[] = [];
  for (let a = t; a < t + 64;) {
    const w = dv.getUint16(a);
    if (w === 0x487a) { peas.push(a + 2 + dv.getInt16(a + 2)); a += 4; continue; }
    if (w === 0x3f3c) { imms.push(dv.getInt16(a + 2)); a += 4; continue; }
    if ((w & 0xff00) === 0x6000) break;
    a += 2;
  }
  return { peas, imms };
}
/** switch sites (CODE offsets) whose cases name the tables */
export const CHARGEN_SWITCHES = { race: 0x2d6b8, elig: 0x2d380, raise: 0x2d576, resist: 0x2e79e, skills: 0x2b6b0, items: 0x2e65c } as const;

/** read the creation tables from the CODE hunk and the spell table from the relocated DATA hunk of the user's Bane */
export function readChargenTables(code: Uint8Array, data: Uint8Array): ChargenTables {
  const str = (o: number, n: number) => String.fromCharCode(...code.subarray(o, o + n));
  const first = (k: keyof typeof CHARGEN_SWITCHES, n: number) => switchTargets(code, CHARGEN_SWITCHES[k]).map(t => str(caseOperands(code, t).peas[0], n));
  return {
    race: first('race', 8), elig: first('elig', 8), raise: first('raise', 8), resist: first('resist', 14),
    skills: switchTargets(code, CHARGEN_SWITCHES.skills).map(t => caseOperands(code, t).peas.slice().reverse().map((o, i) => str(o, [10, 7, 5, 8][i]))),
    items: switchTargets(code, CHARGEN_SWITCHES.items).map(t => caseOperands(code, t).imms.slice().reverse()),
    spells: Array.from(data.subarray(0x7ffe - 31698, 0x7ffe - 31698 + N_SPELLS * 6)),
  };
}

/** LAB_124A: a roster slot (flag > 0) already holds this name (strcmp against the record's name) */
export function pcNameTaken(pc: Uint8Array, name: string): boolean {
  const h = readPcHeader(pc);
  for (let s = 0; s < h.slots; s++) {
    if (pc[8 + s] === 0) continue;
    const r = pcRecord(pc, s);
    let n = ''; for (let k = 0; k < r.length && r[k]; k++) n += String.fromCharCode(r[k]);
    if (n === name) return true;
  }
  return false;
}

// --- party formation (LAB_0410 add, LAB_0413 remove) on the game's globals ----------------------------------------
/** the byte map the party routines run on (combat.ts `Mem`) */
interface PartyMem { u8(a: number): number; u16(a: number): number; w8(a: number, v: number): void; w16(a: number, v: number): void }
const PARTY_N = -15306, PARTY_SLOT = -15330, PARTY_POS = -15318, ROSTER_LIST = -11472, ROSTER_FLAGS = -29122, PARTY_REC = -17922;

/** LAB_037C: the lowest position 0..5 no earlier member holds (0 when all are taken) */
export function freePosition(m: PartyMem, a4: number, n: number): number {
  for (let p = 0; p < 6; p++) {
    let used = false;
    for (let j = 0; j < n; j++) if (s16(m.u16(a4 + PARTY_POS + 2 * j)) === p) used = true;
    if (!used) return p;
  }
  return 0;
}

/**
 * LAB_0410 (CODE+0x8410): the roster picker (LAB_03F8, UI) returned list index `pick` (-1 = cancelled); the roster slot is
 * list[pick] (A4-11472); its PCFILE record `rec` is read (LAB_033B), the slot is flagged 2 (in the party), the member's
 * roster slot and position (LAB_037C) recorded, the record copied to party slot n, the count raised. Returns the portrait
 * call LAB_0371(portrait, position) the game makes (presentation), or null when cancelled.
 */
export function partyAdd(m: PartyMem, a4: number, pick: number, rec: Uint8Array): { portrait: number; pos: number } | null {
  if (s16(pick) === -1) return null;
  const slot = s16(m.u16(a4 + ROSTER_LIST + 2 * pick));
  m.w8(a4 + ROSTER_FLAGS + slot, 2);
  const n = s16(m.u16(a4 + PARTY_N));
  m.w16(a4 + PARTY_SLOT + 2 * n, slot);
  const pos = freePosition(m, a4, n);
  m.w16(a4 + PARTY_POS + 2 * n, pos);
  const base = a4 + PARTY_REC + n * REC_SIZE;
  for (let k = 0; k < REC_SIZE; k++) m.w8(base + k, rec[k]);
  m.w16(a4 + PARTY_N, n + 1);
  return { portrait: rec[412], pos };
}

/** LAB_0413 (CODE+0x84cc): member k leaves; its roster slot goes back to flag 1, later members, slots and positions move down */
export function partyRemove(m: PartyMem, a4: number, k: number): void {
  const slot = s16(m.u16(a4 + PARTY_SLOT + 2 * k));
  m.w8(a4 + ROSTER_FLAGS + slot, 1);
  const n = s16(m.u16(a4 + PARTY_N)) - 1;
  m.w16(a4 + PARTY_N, n);
  for (let j = k; j < n; j++) {
    const d = a4 + PARTY_REC + j * REC_SIZE;
    for (let b = 0; b < REC_SIZE; b++) m.w8(d + b, m.u8(d + REC_SIZE + b));
    m.w16(a4 + PARTY_SLOT + 2 * j, m.u16(a4 + PARTY_SLOT + 2 * (j + 1)));
    m.w16(a4 + PARTY_POS + 2 * j, m.u16(a4 + PARTY_POS + 2 * (j + 1)));
  }
}
