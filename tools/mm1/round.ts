/**
 * Might & Magic I (DOS/EGA) combat loop, ported from `MM.EXE` (docs/mm1/dosega/game-rules.md section 7, `mm1-combat-loop`).
 *
 * `combatInit` = the battle set-up `combat` CODE+0x9736..0x9799 (combat block cleared, party order remembered, monster order table,
 * `resetsc`: `movemond` HP / AC per monster, `setplusp` melee ranks and the monster melee line, `setinit`).
 * `CombatLoop` = the round driver from `topround` CODE+0x9799: party actor pick by speed against the party threshold DS:3BF2,
 * `poption` 0xBE00 (option letters DS:38B4..38B7), the command dispatch `getcharg` 0x9809 (A attack, F fight, S shoot, B block,
 * R run, D delay, E exchange, C cast, U use), the monster actor pick, `ability`, the missile check `chkmisl` 0xAE83, the melee target
 * pick 0x9BB1, `frommiss` 0x9C9E, `doneatm` 0x9E94 and the end of round 0x9F1A.  Every already-verified piece is CALLED, not copied:
 * rules.ts (`partyAttackSetup`, `rollDamage`, `applyDamageMonster`, `monsterAttackSetup`, `applyDamageChar`, `monsterTouch`,
 * `setInitiative`), after.ts (`monPick`, `roundEnd`, `flee`), spells.ts (`ComCast`, `UseItem`, `MonsterAbility`).
 *
 * The run stops at a terminal (0x9FC1 battle won: continue with after.ts `victory`; 0xA242 `runcomb`: the party left; 0x6555
 * `alldead`) or when the key script runs out at a `wait_` (stop 0x4582, `site` = which prompt is waiting).  That is the engine's
 * player-input boundary: replaying the same memory with a longer key script continues the same battle.
 *
 * Stub semantics are the oracle's (tools/mm1/rules_oracle/units_loop.py): screen / sound / timing leaves are logged calls, `clropt`
 * also resets the option letters (DS:38B4..38B7 = 0x20), `clragone` clears the acted flags, `delay` changes nothing.
 */
import { type Mem, CS } from './rules-mem.ts';
import { newCalls, hint } from './live.ts';
import {
  random, rollDamage, partyAttackSetup, applyDamageMonster, monsterAttackSetup, applyDamageChar, monsterTouch, setInitiative, setMony,
  BDW_TEXT, CHARP, DMGTOT, NUMATT, NUMHIT, type Call,
} from './rules.ts';
import { monPick, roundEnd, flee } from './after.ts';
import { ComCast, UseItem, MonsterAbility, Exit } from './spells.ts';

const u8 = (v: number) => v & 0xff;
const PARTYTAB = 0x3ca8, NPARTY = 0x3bc0, CURIDX = 0x3bf4, PARTYG = 0x3855, RANK = 0x3c08, NMON = 0x3c1d;
const OPT_F = 0x38b4, OPT_S = 0x38b5, OPT_C = 0x38b6, OPT_A = 0x38b7;

/** where the battle waits for a key (stop 0x4582) */
export type Site = 'command' | 'fightTarget' | 'shootTarget' | 'exchange' | 'delay' | 'cast' | 'use' | 'view';
/** terminal stops */
export const WON = 0x9fc1, RAN = 0xa242, ALLDEAD = 0x6555, NEEDKEY = 0x4582;
/** deliberately wrong variants for the null controls (each must disagree with the game on some vector) */
export type LoopWrong = 'speedGt' | 'targetNoSkip' | 'noWake' | 'shootAnyRank' | 'missileNoMinus8' | 'monsterLineCap' | 'actedNotMarked';

export class NeedKey extends Error { constructor() { super('need key'); } }
/** a path the round driver does not model */
export class Unmodelled extends Error { constructor(what: string) { super(`unmodelled combat path: ${what}`); } }
/** a command key whose screens the driver does not port (view 1-6, protect, quick reference, key 1): the live battle driver (remake/battle-driver.ts) hands the key to the
 *  game's own code at `getcharg`'s dispatch 0x980C; every other user of this class sees an `Unmodelled` path as before */
export class Handover extends Unmodelled { key: number; constructor(what: string, key: number) { super(what); this.key = key; } }

class KeyQueue {
  i = 0;
  keys: number[];
  constructor(keys: number[]) { this.keys = keys; }
  next(): number { if (this.i >= this.keys.length) throw new NeedKey(); return this.keys[this.i++]; }
}

const clroptWrites = (m: Mem) => { for (const a of [OPT_F, OPT_S, OPT_C, OPT_A]) m.w8(a, 0x20); };
/** `clragone` CODE+0xBFE9 is game state, not a screen call: a new round clears the acted flags (party DS:3855..385A, monsters 385B..3869) */
const clragoneWrites = (m: Mem) => { for (let a = 0x3855; a < 0x386a; a++) m.w8(a, 0); };

/** ComCast / UseItem inside the loop: `wait_` stops the run when the script is out; `clropt` resets the option letters */
class LoopCast extends ComCast {
  private q: KeyQueue;
  constructor(m: Mem, q: KeyQueue) { super(m, []); this.q = q; }
  override wait(): number { const k = this.q.next(); this.ui('wait_', [k]); return k; }
  override clropt() { super.clropt(); clroptWrites(this.m); }
}
class LoopUse extends UseItem {
  private q: KeyQueue;
  constructor(m: Mem, q: KeyQueue) { super(m, []); this.q = q; }
  override wait(): number { const k = this.q.next(); this.ui('wait_', [k]); return k; }
  override clropt() { super.clropt(); clroptWrites(this.m); }
}

type Label = 'topround' | 'monpick' | 'topmon' | 'doneatm' | 'doneatm2' | 'roundend' | 'getcharg' | 'act' | 'retfvqr' | 'useTail' | 'useDone';

export interface LoopOut { stop: number; calls: Call[]; site?: Site; /** the key wait's return address when the port tracks it (the cast prompts) */ waitAt?: number; used: number; /** the key wait is the first of a member's command (a driver's snapshot point) */ fresh?: boolean }

export class CombatLoop {
  calls: Call[];
  private q: KeyQueue;
  private site: Site = 'command';
  private waitAt?: number;
  private atCommand = false;
  /** the live battle driver hands the U command to the game's own code (its `viewch` sheet is not ported); the offline users keep the port */
  handUse = false;
  private fresh = false;
  private m: Mem;
  private wrong?: LoopWrong;
  constructor(m: Mem, keys: number[], wrong?: LoopWrong) { this.m = m; this.calls = newCalls(m); this.wrong = wrong; this.q = new KeyQueue(keys); }

  private ui(name: string, args: number[] = []) { this.calls.push([name, args]); }
  private ptext() { this.ui('ptext', [this.m.r16(BDW_TEXT), this.m.r8(0x3bdc), this.m.r8(0x3bdd)]); }
  private clropt() { this.ui('clropt'); clroptWrites(this.m); }
  private at(col: number, row: number) { this.m.w8(0x3bdc, col); this.m.w8(0x3bdd, row); }
  private text(p: number) { this.m.w16(BDW_TEXT, p); }
  private inc(a: number) { this.m.w8(a, this.m.r8(a) + 1); }
  /** sub-port calls. The sub-ports log `clropt` / `clragone` as screen calls (their own units stubbed them); here they also do their writes.
   *  Applying them after the sub-port returns is exact: no sub-port reads or writes those bytes after the call. */
  private sub(calls: Call[]) {
    this.calls.push(...calls);
    if (calls.some((c) => c[0] === 'clropt')) clroptWrites(this.m);
    if (calls.some((c) => c[0] === 'clragone')) clragoneWrites(this.m);
  }
  private wait(site: Site): number {
    this.site = site;
    const k = this.q.next();
    this.ui('wait_', [k]);
    return k;
  }
  private getod(o: number) { return this.m.r8(this.m.r16(0x132) + o); }
  private chr() { return this.m.r16(CHARP); }
  private setChar(bx: number) { const m = this.m; m.w8(CHARP, m.r8(PARTYTAB + bx)); m.w8(CHARP + 1, m.r8(PARTYTAB + bx + 1)); }
  private markActed() { const m = this.m; m.w8(PARTYG + (m.r16(CURIDX) & 0xff), 1); }

  run(entry: Label = 'topround'): LoopOut {
    let pc: Label = entry;
    try {
      for (let n = 0; ; n++) {
        if (n > 1_000_000) throw new Unmodelled('runaway: nobody can act (the game would loop here too)');
        pc = this.step(pc);
      }
    } catch (e) {
      if (e instanceof NeedKey) return { stop: NEEDKEY, calls: this.calls, site: this.site, waitAt: this.site === 'cast' ? this.waitAt : undefined, used: this.q.i, fresh: this.fresh };
      if (e instanceof Exit) return { stop: e.stop, calls: this.calls, used: this.q.i };
      throw e;
    }
  }

  private step(pc: Label): Label {
    switch (pc) {
      case 'topround': return this.topround();
      case 'retfvqr': return this.castExit(0xc5e1);
      case 'useTail': return this.useFrom('tail');
      case 'useDone': return this.useFrom('done');
      case 'getcharg': return this.getcharg();
      case 'topmon': this.ui('pmonst'); return 'monpick';
      case 'monpick': {
        const r = monPick(this.m);
        this.sub(r.calls);
        if (r.stop === 0x9b9d) return 'act';
        if (r.stop === 0x9f1a) return 'roundend';
        if (r.stop === 0x9ec9) return 'doneatm2';
        throw new Exit(WON);
      }
      case 'act': return this.monsterAct();
      case 'doneatm': return this.doneatm();
      case 'doneatm2': return this.doneatm2();
      case 'roundend': {
        const r = roundEnd(this.m);
        this.sub(r.calls);
        return 'topround';
      }
    }
  }

  /** CODE+0x9799 `topround`: the first member (party order) whose current speed (+0x1E) is non-zero and >= DS:3BF2, has not acted
   *  (DS:3855+i) and has no condition bit 0xE1 gets the option line; nobody left -> the monsters' turn (0x9A76). */
  private topround(): Label {
    const m = this.m;
    this.ui('clearkey'); this.ui('pnums');
    if (m.r8(NMON) === 0) throw new Exit(WON);
    let bl = 0;
    for (;;) {
      this.ui('clearkey');
      m.w8(CHARP, m.r8(PARTYTAB + bl)); bl++;
      m.w8(CHARP + 1, m.r8(PARTYTAB + bl));
      const sp = m.r8(this.chr() + 0x1e);
      const ok = sp !== 0 && (this.wrong === 'speedGt' ? sp > m.r8(0x3bf2) : sp >= m.r8(0x3bf2));
      if (ok) {
        const bp = bl >> 1;
        if (m.r8(PARTYG + bp) === 0) {
          m.w8(CURIDX, bp);
          if ((m.r8(this.chr() + 0x3f) & 0xe1) === 0) { this.poption(); return 'getcharg'; }
        }
      }
      bl = u8(bl + 1);
      if ((bl >> 1) >= m.r8(NPARTY)) return 'monpick';
    }
  }

  /** CODE+0xBE00 `poption`: name line and the option letters: A and F for a member on a melee rank (DS:3C08+i); S when a missile
   *  weapon is held (+0x6A) and the member is off the melee ranks or an Archer (class 3); C with spell points (+0x2B or +0x2C). */
  private poption() {
    const m = this.m;
    this.clropt();
    this.at(0, 0x14); this.text(0x3682); this.ptext();
    this.at(0, 0x16); m.w16(BDW_TEXT, m.r16(CHARP)); this.ptext();
    const bl = m.r8(CURIDX);
    if (bl <= 5) { hint(m, [0xb1 + bl, bl & 1 ? 7 : 3, 3 + (bl >> 1)]); this.ui('puttoscr'); }
    const rank = m.r8(RANK + m.r8(CURIDX)) !== 0;
    let shootCheck = true;
    if (rank) {
      this.at(0x10, 0x14); this.text(0x36be); this.ptext();
      this.inc(0x3bdd); m.w8(0x3bdc, 0x10); this.text(0x36cc); this.ptext();
      m.w8(OPT_A, 0x41); m.w8(OPT_F, 0x46);
      if (m.r8(this.chr() + 0x14) !== 3 && this.wrong !== 'shootAnyRank') shootCheck = false;
    }
    if (shootCheck && m.r8(this.chr() + 0x6a) !== 0) {
      m.w8(OPT_S, 0x53);
      this.at(0x1e, 0x14); this.text(0x36d9); this.ptext();
    }
    if (m.r8(this.chr() + 0x2b) !== 0 || m.r8(this.chr() + 0x2c) !== 0) {
      this.at(0x1e, 0x15); this.text(0x36e3); this.ptext();
      m.w8(OPT_C, 0x43);
    }
    this.at(0x10, 0x16); this.text(0x3690); this.ptext();
    this.inc(0x3bdd); m.w8(0x3bdc, 0x10); this.text(0x36a6); this.ptext();
  }

  /** CODE+0x9809 `getcharg`: one key of the member's command */
  /** CODE+0xA22C: a music flag left by key 1 (DS:0x2E7E) puts the saved word DS:0x2E7C back into the player's flag and mute bytes (CS:0x1878) and clears itself */
  private musicRestore() {
    const m = this.m;
    if (m.r8(0x2e7e) === 0) return;
    const cx = m.r16(0x2e7c);
    this.ui('musicflag', [cx]);
    m.w8(CS + 0x1878, cx & 0xff); m.w8(CS + 0x1879, cx >> 8); m.w8(0x2e7e, 0);
  }
  private getcharg(): Label {
    const m = this.m;
    this.atCommand = true;
    for (;;) {
      this.fresh = this.atCommand; this.atCommand = false;
      const k = this.wait('command');
      this.fresh = false;
      if (k === 1) return this.ctrlA();
      // the keys whose screens the game draws: the music word's restore 0xA22C is theirs too (battle-sub.ts runs it at its own place in the dispatch)
      if (k === 0x50) throw new Handover('protect', k);
      if (k === 0x51) throw new Handover('quick reference', k);
      if (k === 0x55 && this.handUse) throw new Handover('use item (the character sheet screen)', k);
      if (k >= 0x31 && k < 0x37 && u8(k - 0x31) < m.r8(NPARTY)) throw new Handover('view character', k);
      this.musicRestore();
      if (k === 0x41) { if (m.r8(OPT_A) === 0x20) continue; return this.attack(0x68, false, 0); }
      if (k === 0x46) { if (m.r8(OPT_F) === 0x20) continue; return this.fight(); }
      if (k === 0x53) { if (m.r8(OPT_S) === 0x20) continue; return this.shoot(); }
      if (k === 0x43) { if (m.r8(OPT_C) === 0x20) return this.noSpellPoints(); return this.cast(); }
      if (k === 0x44) return this.delay1();
      if (k === 0x55) return this.useItem();
      if (k === 0x45 && m.r8(NPARTY) !== 1) return this.exchange();
      if (k === 0x52) {
        const r = flee(m);
        if (r.stop === RAN) throw new Exit(RAN);
        return 'topround';
      }
      if (k === 0x42) { this.markActed(); return 'topround'; }
    }
  }

  /** atset 0x9826 / gostca 0x98D5 then `attackp` CODE+0xA399 (setup verified), `rolldmg` + its report 0xC061, `apdmmon`, the member is done */
  private attack(weapon: number, missile: boolean, bl: number): Label {
    const m = this.m;
    m.w8(0x3898, m.r8(this.chr() + weapon));
    m.w8(0x3899, m.r8(this.chr() + weapon + 1));
    if (missile) this.inc(0x389a);
    const r = partyAttackSetup(m, bl);
    this.sub(r.calls);
    if (r.stop === 0xa5d7) {
      this.rolldmg();
      if (m.r8(DMGTOT) !== 0) this.sub(applyDamageMonster(m).calls);
    }
    this.ui('delay');
    if (this.wrong !== 'actedNotMarked') this.markActed();
    return 'topround';
  }
  /** `rolldmg` CODE+0xC008: the swings (rules.ts) and the report 0xC061..0xC15D (text positions only; ptext is a stub) */
  private rolldmg() {
    const m = this.m;
    rollDamage(m);
    this.at(0, 0x15);
    if (m.r8(NUMATT) === 1) { this.text(0x3701); this.ptext(); }
    else { m.w8(0x3c14, m.r8(NUMATT)); this.ui('pdec'); this.inc(0x3bdc); this.text(0x36fb); this.ptext(); }
    this.inc(0x3bdc); this.text(0x3706); this.ptext();
    this.inc(0x3bdc);
    if (m.r8(DMGTOT) === 0) { this.text(0x370a); this.ptext(); return; }
    this.text(0x3711); this.ptext();
    this.inc(0x3bdc);
    if (m.r8(NUMATT) !== 1) {
      const nh = m.r8(NUMHIT);
      if (nh === 1) { this.text(0x3701); this.ptext(); this.inc(0x3bdc); }
      else { m.w8(0x3c14, nh); this.ui('pdec'); this.inc(0x3bdc); this.text(0x36fb); this.ptext(); this.inc(0x3bdc); }
    }
    this.text(0x3715); this.ptext();
    this.inc(0x3bdc);
    m.w8(0x3c14, m.r8(DMGTOT)); this.ui('pdec');
    this.inc(0x3bdc);
    this.text(0x3719); this.ptext();
    if (u8(m.r8(DMGTOT) - 1) !== 0) this.ui('cout', [0x53]);
    if (m.r8(0x3bdc) >= 0x1e) this.ui('cout', [0x21]);
    else { this.inc(0x3bdc); this.text(0x371f); this.ptext(); }
    if (m.r8(0x3bdc) < 5) m.w8(0x3bdd, m.r8(0x3bdd) - 1);
  }
  /** target prompt of figatt 0xA2A3 / shootatt 0xA324: a letter up to DS:319A; ESC = back to `topround` */
  private targetPrompt(site: Site, text: number, limit: number): number | null {
    const m = this.m;
    this.clropt();
    this.at(0xa, 0x14); this.text(text); this.ptext();
    m.w8(0x319a, u8(limit + 0x40));
    this.ui('cout', [u8(limit + 0x40)]); this.ui('cout', [0x27]); this.ui('cout', [0x3f]);
    this.ui('escleft');
    for (;;) {
      const k = this.wait(site);
      if (k === 0x1b) return null;
      if (k < 0x41 || k > m.r8(0x319a)) continue;
      return u8(k - 0x41);
    }
  }
  /** `figatt` CODE+0xA299: one monster = attack the first; else pick one of the melee line (min(DS:3C11, count)) */
  private fight(): Label {
    const m = this.m;
    if (m.r8(NMON) === 1) return this.attack(0x68, false, 0);
    let lim = m.r8(0x3c11);
    if (!(lim < m.r8(NMON)) || this.wrong === 'monsterLineCap') lim = m.r8(NMON);
    const t = this.targetPrompt('fightTarget', 0x3785, lim);
    if (t === null) return 'topround';
    return this.attack(0x68, false, t);
  }
  /** `shootatt` CODE+0xA31A: any monster */
  private shoot(): Label {
    const m = this.m;
    if (m.r8(NMON) === 1) return this.attack(0x6a, true, 0);
    const t = this.targetPrompt('shootTarget', 0x3797, m.r8(NMON));
    if (t === null) return 'topround';
    return this.attack(0x6a, true, t);
  }
  /** `nosppts` CODE+0xDA29: C without spell points */
  private noSpellPoints(): Label {
    const m = this.m;
    this.clropt();
    this.at(8, 0x15); this.text(0x3b99);
    // stars CODE+0xCB6F
    m.w8(0x3bb8, m.r8(0x3bdc));
    m.w8(0x3bdc, m.r8(0x3bdc) + 4); this.ptext();
    this.inc(0x3bdc); this.text(0x39de); this.ptext();
    m.w8(0x3bdc, m.r8(0x3bb8)); this.text(0x39de); this.ptext();
    hint(m, [2]); this.ui('noises');
    this.ui('delay');
    this.poption();
    return 'getcharg';
  }
  private castExit(stop: number): Label {
    if (stop === 0xc5e1) { for (const n of ['home', 'pdatal', 'pround', 'pmonst', 'pinit', 'pcharn', 'pnums']) this.ui(n); return 'topround'; }
    if (stop === 0xc7c4 || stop === 0x9799) return 'topround';
    if (stop === 0x9a46) {
      const m = this.m;
      m.w8(0x3c38, this.getod(0x17)); m.w8(0x3c39, this.getod(0x18));
      throw new Exit(RAN);
    }
    throw new Unmodelled(`cast exit ${stop.toString(16)}`);
  }
  /** `comcast` CODE+0xC7C7 (spells.ts) inside the loop */
  private cast(): Label {
    const c = new LoopCast(this.m, this.q);
    let r: { stop: number };
    try { r = c.run(); } catch (e) { this.calls.push(...c.calls); if (e instanceof NeedKey) { this.site = 'cast'; this.waitAt = c.waitPc || undefined; } throw e; }
    this.calls.push(...c.calls);
    return this.castExit(r.stop);
  }
  /** Ctrl+A (key 1) at CODE+0x988B (code): the first time in a battle the player's flag and mute bytes (CS:0x1878) are kept in DS:0x2E7C, the sound is stopped
   *  (`Noteoff_`, the playing flag cleared) and muted (DS:0x2E7E = 1; the next command's key puts them back, 0xA22C); then the member attacks (`atset` 0x9826 when A is
   *  offered), shoots (`gostca` 0x98D5 when S is) or blocks (0x9A62) */
  private ctrlA(): Label {
    const m = this.m;
    if (m.r8(0x2e7e) === 0) {
      m.w8(0x2e7e, 1);
      this.ui('ctrlA');                                   // push ax; call Noteoff_; mov cs:[1878], 0 (the live sink stops the sound)
      m.w8(CS + 0x1878, 0);
      m.w16(0x2e7c, m.r8(CS + 0x1878) | (m.r8(CS + 0x1879) << 8));
      m.w8(CS + 0x1879, 1);
    }
    if (m.r8(OPT_A) !== 0x20) return this.attack(0x68, false, 0);
    if (m.r8(OPT_S) !== 0x20) return this.attack(0x6a, true, 0);
    this.markActed();
    return 'topround';
  }
  /** the driver resumes a use-item at the cast's tail 0xC95F (an item's spell) or its success tail 0xCA6E (a raised byte): the item screen ran as battle-sub.ts */
  private useFrom(at: 'tail' | 'done'): Label {
    const c = new LoopUse(this.m, this.q);
    let r: { stop: number };
    try { r = c.runFrom(at); } catch (e) { this.calls.push(...c.calls); if (e instanceof NeedKey) { this.site = 'cast'; this.waitAt = c.waitPc || undefined; } throw e; }
    this.calls.push(...c.calls);
    return this.castExit(r.stop);
  }
  /** `useitem` CODE+0xC5FD (spells.ts) inside the loop (grade: code - not part of the loop vectors) */
  private useItem(): Label {
    const c = new LoopUse(this.m, this.q);
    let r: { stop: number };
    try { r = c.runItem(); } catch (e) { this.calls.push(...c.calls); if (e instanceof NeedKey) this.site = 'use'; throw e; }
    this.calls.push(...c.calls);
    return this.castExit(r.stop);
  }
  /** `delay1` CODE+0xB679: the combat delay digit DS:3C81 */
  private delay1(): Label {
    const m = this.m;
    this.clropt();
    this.at(0, 0x14); this.text(0x372a); this.ptext();
    m.w8(0x3bdc, 0x1a); this.text(0x373b); this.ptext();
    m.w8(0x3c14, m.r8(0x3c81)); this.ui('pdec');
    this.ui('cout', [0x29]); this.ui('escleft');
    for (;;) {
      const k = this.wait('delay');
      if (k === 0x1b) return 'topround';
      if (k < 0x30 || k >= 0x3a) continue;
      m.w8(0x3c81, u8(k - 0x30));
      return 'topround';
    }
  }
  /** exchange CODE+0x9938: swap the current member with member n (party table and acted flags); the current member counts as acted */
  private exchange(): Label {
    const m = this.m;
    this.clropt();
    this.at(7, 0x14); this.text(0x3769); this.ptext();
    m.w8(0x3c14, m.r8(NPARTY)); this.ui('pdec');
    this.text(0x3782); this.ptext();
    this.ui('escleft');
    let bx: number;
    for (;;) {
      const k = this.wait('exchange');
      if (k === 0x1b) return 'topround';
      if (k < 0x31 || k >= 0x37) continue;
      if (u8(k - 0x31) >= m.r8(NPARTY)) continue;
      bx = u8(k - 0x31);
      break;
    }
    let bp = m.r16(CURIDX) & 0xff;
    m.w8(PARTYG + bp, 1);
    m.w8(0x3bb9, m.r8(PARTYG + bx));
    m.w8(PARTYG + bx, m.r8(PARTYG + bp));
    m.w8(PARTYG + bp, m.r8(0x3bb9));
    const b2 = u8(bx << 1);
    m.w8(0x3bb8, m.r8(PARTYTAB + b2));
    m.w8(0x3bba, m.r8(PARTYTAB + b2 + 1));
    bp = u8((m.r16(CURIDX) & 0xff) << 1);
    m.w8(PARTYTAB + b2, m.r8(PARTYTAB + bp));
    m.w8(PARTYTAB + b2 + 1, m.r8(PARTYTAB + bp + 1));
    m.w8(PARTYTAB + bp, m.r8(0x3bb8));
    m.w8(PARTYTAB + bp + 1, m.r8(0x3bba));
    this.ui('pcharn');
    return 'topround';
  }

  /** CODE+0x9B9D: the picked monster acts: `ability`, then (behind the melee line) `chkmisl`, else a melee target and `frommiss` */
  private monsterAct(): Label {
    const m = this.m;
    const ab = new MonsterAbility(m, []).run();
    this.sub(ab.calls);
    if (ab.stop === 0x9e94) return 'doneatm';
    m.w8(0x30e3, 0);
    if (!(m.r8(0x3bf5) < m.r8(0x3c11))) return this.chkmisl();
    // 0x9BB1: the next member on a melee rank after DS:3847 (rotating); a member down or worse is skipped
    for (;;) {
      let bl = u8(m.r8(0x3847) + 1);
      if (!(bl < m.r8(NPARTY))) bl = 0;
      for (let guard = 0; m.r8(RANK + bl) === 0; guard++) {
        if (guard > 600) throw new Unmodelled('no member on a melee rank (the game hangs)');
        bl = u8(bl + 1);
        if (!(bl < m.r8(NPARTY))) bl = 0;
      }
      m.w8(0x3847, bl);
      this.setChar(u8(bl << 1));
      const al = m.r8(this.chr() + 0x3f);
      if (this.wrong === 'targetNoSkip' || (al < 0x80 && (al & 0xc0) === 0)) break;
      this.inc(0x30e3);
      if (m.r8(0x30e3) < m.r8(NPARTY)) continue;
      // 0x9C14: every melee-rank member is down: everyone moves up to melee range
      this.inc(0x3bdc); this.text(0x30e4); this.ptext();
      hint(m, [2]); this.ui('noises');
      for (let i = 0; i < 6; i++) m.w8(RANK + i, 1);
      m.w8(0x3c11, u8(m.r8(NPARTY) << 1));
      this.ui('pmonst'); this.ui('pnums'); hint(m, [2]); this.ui('noises');
      return 'doneatm';
    }
    // 0x9C50: the attack verb: skip random(15) - 1 strings (random(11) from column 13 on) in the list at DS:0x30FB
    this.inc(0x3bdc);
    this.text(0x30fb);
    let bl = m.r8(0x3bdc) >= 0xd ? random(m, 0xb) : random(m, 0xf);
    for (;;) {
      let bp = 0;
      bl = u8(bl - 1);
      if (bl === 0) break;
      do bp = u8(bp + 1); while (m.r8(m.r16(BDW_TEXT) + bp) !== 0);
      bp = u8(bp + 1);
      m.w16(BDW_TEXT, m.r16(BDW_TEXT) + bp);
    }
    m.w8(0x3189, 0);
    return this.frommiss();
  }
  /** `frommiss` CODE+0x9C9E: verb + name, monster attack setup, swings, the party effects 3CA5 (halve) / 3CA4 (-8 against missiles),
   *  a hit wakes the target (clears bit 0), touch effect `monbon`, damage `apdmch` */
  private frommiss(): Label {
    const m = this.m;
    this.ptext();
    this.inc(0x3bdc);
    m.w16(BDW_TEXT, m.r16(CHARP));
    this.ptext();
    monsterAttackSetup(m);
    this.rolldmg();
    if (m.r8(0x3ca5) !== 0) m.w8(DMGTOT, m.r8(DMGTOT) >> 1);
    if (m.r8(0x3189) !== 0 && m.r8(0x3ca4) !== 0 && this.wrong !== 'missileNoMinus8') {
      const v = m.r8(DMGTOT) - 8;
      m.w8(DMGTOT, v);
      if (v < 0) m.w8(DMGTOT, 0);
    }
    if (m.r8(DMGTOT) === 0) return 'doneatm';
    const al = m.r8(this.chr() + 0x3f);
    if (al < 0x80 && this.wrong !== 'noWake') m.w8(this.chr() + 0x3f, al & 0xfe);
    this.sub(monsterTouch(m).calls);
    this.sub(applyDamageChar(m).calls);
    return 'doneatm';
  }
  /** `chkmisl` CODE+0xAE83: a monster behind the melee line shoots only with a missile ability (+0x1C bit 7) and shots left (+0x1E low
   *  nibble): a random member, or the first one standing; otherwise it does nothing this turn */
  private chkmisl(): Label {
    const m = this.m;
    const mon = () => m.r16(0x3cb4);
    const none = (): Label => { this.text(0x3207); this.ptext(); return 'topmon'; };
    if (m.r8(mon() + 0x1c) < 0x80) return none();
    if ((m.r8(mon() + 0x1e) & 0xf) === 0) return none();
    m.w8(mon() + 0x1e, m.r8(mon() + 0x1e) - 1);
    const al = random(m, m.r8(NPARTY));
    this.setChar(u8(u8(al - 1) << 1));
    if (m.r8(this.chr() + 0x3f) & 0xc0) {
      let bl = 0;
      for (;;) {
        this.setChar(u8(bl << 1));
        if ((m.r8(this.chr() + 0x3f) & 0xc0) === 0) break;
        bl = u8(bl + 1);
        if (!(bl < m.r8(NPARTY))) return 'doneatm';
      }
    }
    this.inc(0x3189);
    this.text(0x321e);
    return this.frommiss();
  }
  /** `doneatm` CODE+0x9E94: everyone down (+0x3F & 0xC0) -> `alldead` */
  private doneatm(): Label {
    const m = this.m;
    this.ui('pcharco');
    m.w8(0x3189, 0);
    m.w16(0x30d0, PARTYTAB);
    let bl = 0;
    for (;;) {
      const c = m.r16(m.r16(0x30d0));
      if ((m.r8(c + 0x3f) & 0xc0) === 0) return 'doneatm2';
      bl = u8(bl + 1);
      m.w16(0x30d0, m.r16(0x30d0) + 1);
      m.w16(0x30d0, m.r16(0x30d0) + 1);
      if (!(bl < m.r8(NPARTY))) break;
    }
    this.musicRestore();
    throw new Exit(ALLDEAD);
  }
  /** CODE+0x9EC9: members that are dead (bit 7) or at 0 HP count as having acted */
  private doneatm2(): Label {
    const m = this.m;
    this.ui('delay');
    let bl = 0;
    do {
      m.w16(0x3cb6, m.r16(PARTYTAB + u8(bl << 1)));
      const c = m.r16(0x3cb6);
      if (m.r8(c + 0x3f) >= 0x80 || (m.r8(c + 0x33) === 0 && m.r8(c + 0x34) === 0)) m.w8(PARTYG + bl, 1);
      bl = u8(bl + 1);
    } while (bl < m.r8(NPARTY));
    return 'topmon';
  }
}

/** CODE+0x9736 `combat` .. 0x9799: the battle set-up (no keys). */
export type InitWrong = 'hpNoRoll' | 'sideAlways' | 'lineNoMinus';
export function combatInit(m: Mem, wrong?: InitWrong): { calls: Call[] } {
  const calls: Call[] = newCalls(m);
  m.w8(0x2e7f, 0);
  m.w8(0x3aeb, 0); m.w8(0x3aec, 0); m.w8(0x3b19, 0);         // zerospls CODE+0xCB9E
  for (let si = 0x3840; si !== 0x38a6; si++) m.w16(si, 0);
  m.w8(0x3897, m.r8(NMON));
  for (let bl = 0; bl < 0xc; bl++) m.w8(0x3848 + bl, m.r8(PARTYTAB + bl));
  for (let i = 0; i < 6; i++) m.w8(RANK + i, 0);
  m.w8(0x3be0, 0); m.w8(0x3be1, 0);
  m.w8(0x3bdb, 1);
  for (let i = 0; i < 15; i++) m.w16(0x3c58 + 2 * i, 0x2e80 + 0x20 * i);
  // resetsc CODE+0xA27D
  calls.push(['home', []]);
  moveMond(m, wrong);
  setPlusP(m, wrong);
  calls.push(...setInitiative(m).calls);
  for (const n of ['pdatal', 'pround', 'pnums', 'pmonst', 'pcharn']) calls.push([n, []]);
  return { calls };
}

/** `movemond` CODE+0xC310: each monster's HP = d8 + its record's +0x11 (stored back into the record and DS:3888+i), AC = +0x12 */
export function moveMond(m: Mem, wrong?: InitWrong): void {
  let bl = 0;
  m.w16(0x3cb4, 0x2e80);
  setMony(m);
  for (;;) {
    const al = wrong === 'hpNoRoll' ? 0 : random(m, 8);
    const mon = m.r16(0x3cb4);
    const hp = u8(al + m.r8(mon + 0x11));
    m.w8(mon + 0x11, hp);
    m.w8(0x3888 + bl, hp);
    m.w8(0x386a + bl, m.r8(m.r16(0x3cb4) + 0x12));
    bl = u8(bl + 1);
    if (bl === m.r8(NMON)) return;
    const lo = m.r8(0x3cb4) + 0x20;
    m.w8(0x3cb4, lo);
    if (lo > 255) m.w8(0x3cb5, m.r8(0x3cb5) + 1);
    setMony(m);
  }
}

/** `setplusp` CODE+0xBC03: melee ranks DS:3C08..3C0D. Members 1-2 always; 3 and 4 unless the wall byte DS:3C3C shares a side with
 *  the right / left masks (DS:3C3E / 3C3F) and random(100) >= 26; 5 / 6 behind a melee 3 / 4 on random(100) < 6. Outdoors
 *  (getod(0) bit 7): members 1-5 and the 6th on random(100) < 11; DS:3C19 bit 7: everyone. Then the monster melee line
 *  DS:3C11 = ranks + random(ranks + 1) - 1. */
export function setPlusP(m: Mem, wrong?: InitWrong): void {
  for (let i = 0; i < 6; i++) m.w8(RANK + i, 0);
  const getod = (o: number) => m.r8(m.r16(0x132) + o);
  const np = () => m.r8(NPARTY);
  const everyone = () => { let bl = 0; do { m.w8(RANK + bl, 1); bl = u8(bl + 1); } while (bl < np()); };
  const side = (mask: number, slot: number, bl: number) => {
    m.w8(0x3bba, bl);
    if (wrong !== 'sideAlways' && (m.r8(0x3c3c) & m.r8(mask)) !== 0 && random(m, 100) >= 0x1a) m.w8(slot, 0);
    else m.w8(slot, 1);
  };
  const body = () => {
    if (getod(0) & 0x80) {
      if (m.r8(0x3c19) & 0x80) return everyone();
      let bl = 0;
      for (;;) {
        m.w8(RANK + bl, 1);
        bl = u8(bl + 1);
        if (!(bl < np())) return;
        if (!(bl < 5)) break;
      }
      m.w8(0x3bba, bl);
      const r = random(m, 100);
      m.w8(0x3c0d, r < 0xb ? 1 : 0);
      return;
    }
    if (m.r8(0x3c19) & 0x80) return everyone();
    let bl = 1;
    m.w8(RANK, 1);
    if (bl === np()) return;
    m.w8(RANK + 1, 1);
    bl++;
    if (bl === np()) return;
    side(0x3c3e, 0x3c0a, bl);
    bl++;
    if (bl === np()) return;
    side(0x3c3f, 0x3c0b, bl);
    bl++;
    if (bl === np()) return;
    if (m.r8(0x3c0a) !== 0) { m.w8(0x3bba, bl); if (random(m, 100) < 6) m.w8(0x3c0c, 1); }
    bl++;
    if (bl === np()) return;
    if (m.r8(0x3c0b) !== 0) { if (random(m, 100) < 6) m.w8(0x3c0d, 1); }
  };
  body();
  // CODE+0xBD67
  m.w8(0x3c11, 0);
  let bl = 0;
  do { if (m.r8(RANK + bl) !== 0) m.w8(0x3c11, m.r8(0x3c11) + 1); bl = u8(bl + 1); } while (bl < np());
  const r = random(m, u8(m.r8(0x3c11) + 1));
  m.w8(0x3c11, u8(r + m.r8(0x3c11)));
  if (wrong !== 'lineNoMinus') m.w8(0x3c11, u8(m.r8(0x3c11) - 1));
}
