/**
 * Keyboard policy for the step-based Wizardry 6 shell and walker-page hook: which key becomes which engine command in which mode. Shell policy, except in a fight, where the
 * game's order menu (combat-menu.ts) takes the cursor keys, Return and Esc; pure, no DOM, so it is testable. One command per player action; there is no clock.
 */
import type { W6Cmd, W6View } from './engine';
import { CLASS_NAMES as CLASSES, RACE_NAMES as RACES } from './party';
import { EQUIP_CATEGORIES } from '../equip';
import { MENU_KEYS } from './menu';

export class W6Keys {
  /** the party member the digit keys selected */
  sel = 0;
  /** the trap id the disarm key will name (cycled by N; the real game shows a menu of 16) */
  guess = 1;
  /** roster screen: the roster line the cursor is on, the name being typed (null = not typing), the menu cursor in a creation menu */
  rsel = 0; name: string | null = null; msel = 0;
  /** explore: the carried row of the selected member that X wears and V takes off */
  isel = 0;

  /** an NPC meeting: the option menu (LAB_17BB) and the member pick (LAB_17D9) take the game's keys through the same reader (LAB_178E);
   *  the talk unit's line reader (LAB_1781) takes the typed character `ch` (a..z are upper-cased by the game's getkey), Backspace and Return */
  npcKey(code: string, v: W6View, ch?: string): W6Cmd | null {
    const wait = v.npc?.wait?.kind;
    if (wait === 'line') {
      if (code === 'Enter' || code === 'NumpadEnter') return { kind: 'menuKey', key: 13 };
      if (code === 'Backspace') return { kind: 'menuKey', key: 8 };
      if (ch && ch.length === 1) { const k = ch.charCodeAt(0); if (k >= 0x20 && k < 0x7f) return { kind: 'menuKey', key: k }; }
      return null;
    }
    if (wait === 'more') return code === 'Enter' || code === 'NumpadEnter' || code === 'Space' ? { kind: 'menuKey', key: 13 } : null;
    const digit = /^Digit([1-6])$/.exec(code);
    if (digit) { this.sel = Math.min(+digit[1] - 1, Math.max(0, v.party.length - 1)); return null; }
    return MENU_KEYS[code] !== undefined ? { kind: 'menuKey', key: MENU_KEYS[code]! } : null;
  }

  /** `ch` = the typed character (DOM `KeyboardEvent.key`) for the name line */
  key(code: string, v: W6View, ch?: string): W6Cmd | null {
    if (v.gameOver) return null;
    if (v.mode === 'create' && v.create) return this.createKey(code, v, ch);
    if (v.mode === 'npc') return this.npcKey(code, v, ch);
    // SPELL / USE outside combat (camp-magic.ts): the picks take the game's keys through LAB_1DB4 (key string message 0x7d1, hyp: the same codes as the order menu's)
    if (v.mode === 'camp') return MENU_KEYS[code] !== undefined ? { kind: 'menuKey', key: MENU_KEYS[code]! } : null;
    // the options menu (LAB_0898, options-menu.ts): its lists, member pick and configuration screen read keys through LAB_0798 (key string message 0x7d1)
    // the character sheet's typed line (LAB_1447, sheet.ts) takes digits (or, for a new name, any character; a..z are upper-cased by the game's getkey), Backspace and Return
    if (v.mode === 'options' && v.options?.wait?.kind === 'line') {
      if (code === 'Backspace') return { kind: 'menuKey', key: 8 };
      if (code === 'Enter' || code === 'NumpadEnter') return { kind: 'menuKey', key: 13 };
      if (v.options.wait.prompt === 'name') {
        const k = ch && ch.length === 1 ? ch.charCodeAt(0) : 0;
        return k >= 0x20 && k < 0x7f ? { kind: 'menuKey', key: k >= 0x61 ? k & 0xdf : k } : null;
      }
      if (ch && /^[0-9]$/.test(ch)) return { kind: 'menuKey', key: ch.charCodeAt(0) };
      const typedDigit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
      if (typedDigit) return { kind: 'menuKey', key: 48 + +typedDigit[1]! };
      return null;
    }
    if (v.mode === 'options' || v.mode === 'levelup') return MENU_KEYS[code] !== undefined ? { kind: 'menuKey', key: MENU_KEYS[code]! } : null;
    const digit = /^Digit([1-6])$/.exec(code);
    if (digit) { this.sel = Math.min(+digit[1] - 1, Math.max(0, v.party.length - 1)); return null; }
    switch (v.mode) {
      case 'combat':
        // the game's order menu (LAB_0C05) is waiting: its keys as the game's getkey returns them (menu.ts MENU_KEYS: cursor keys, Return, Esc)
        if (v.fight?.menu && MENU_KEYS[code] !== undefined) return { kind: 'menuKey', key: MENU_KEYS[code]! };
        switch (code) {
          // debug: the round with the stand-in plan / the orders below (the game has no such keys)
          case 'Space': case 'Enter': return { kind: 'round' };
          case 'KeyF': return { kind: 'planAll', plan: { act: 'run' } };
          case 'KeyH': return { kind: 'planAll', plan: { act: 'hide' } };
          case 'KeyZ': return { kind: 'plan', member: this.sel, plan: { act: 'attack' } };
          case 'KeyC': {
            const sp = v.party[this.sel]?.spells[0];
            return sp ? { kind: 'plan', member: this.sel, plan: { act: 'cast', spell: sp.id, power: 1, tg: 1, ti: -3 } } : null;
          }
        }
        return null;
      case 'loot':
        if (code === 'KeyT') return { kind: 'takeAll' };
        if (code === 'KeyL') return { kind: 'leaveLoot' };
        return null;
      case 'fountain':
        // the member pick (LAB_0768): 1-6 select, Return drinks, L / Esc leaves
        if (code === 'Enter' || code === 'Space') return { kind: 'drink', who: this.sel };
        if (code === 'KeyL' || code === 'Escape') return { kind: 'fountainLeave' };
        return null;
      case 'chest':
        switch (code) {
          case 'KeyI': return { kind: 'chestInspect', who: this.sel };
          case 'KeyD': return { kind: 'chestDisarm', who: this.sel, trap: this.guess };
          case 'KeyN': this.guess = (this.guess % 15) + 1; return null;
          case 'KeyO': return { kind: 'chestOpen', who: this.sel };
          case 'KeyL': return { kind: 'chestLeave' };
        }
        return null;
      default: break;
    }
    switch (code) {
      case 'KeyW': case 'ArrowUp': return { kind: 'move', dir: 'forward' };
      case 'KeyS': case 'ArrowDown': return { kind: 'move', dir: 'back' };
      case 'KeyA': return { kind: 'move', dir: 'left' };
      case 'KeyD': return { kind: 'move', dir: 'right' };
      case 'KeyQ': case 'ArrowLeft': return { kind: 'turn', by: -1 };
      case 'KeyE': case 'ArrowRight': return { kind: 'turn', by: 1 };
      case 'Enter': case 'NumpadEnter': return { kind: 'options' };   // the exploration command window's key for region 4 (LAB_03C7): the options menu
      case 'KeyR': return { kind: 'camp' };
      case 'KeyC': return { kind: 'cast', who: this.sel };
      case 'KeyT': return { kind: 'use', who: this.sel };
      case 'KeyU': return { kind: 'pickLock', who: this.sel };
      case 'KeyM': return { kind: 'encounter' };
      case 'KeyK': return { kind: 'chest' };
      case 'KeyI': { const n = v.party[this.sel]?.carried ?? 0; this.isel = n ? (this.isel + 1) % n : 0; return null; }
      case 'KeyX': { const p = v.party[this.sel]; return p && this.isel < p.carried ? { kind: 'equip', who: this.sel, slot: this.isel } : null; }
      case 'KeyV': {
        const e = v.party[this.sel]?.equipped.find(q => q.row === this.isel);
        return e ? { kind: 'unequip', who: this.sel, slot: EQUIP_CATEGORIES.indexOf(e.cat as typeof EQUIP_CATEGORIES[number]) } : null;
      }
    }
    return null;
  }

  /** the roster screen and creation (shell policy: the game's own screens are mouse menus and its command reader, game-rules 13.1) */
  private createKey(code: string, v: W6View, ch?: string): W6Cmd | null {
    const cv = v.create!, cg = cv.cg;
    if (!cg) {
      if (this.name !== null) {
        if (code === 'Enter') { const n = this.name; this.name = null; return n ? { kind: 'cgNew', name: n } : null; }
        if (code === 'Escape') { this.name = null; return null; }
        if (code === 'Backspace') { this.name = this.name.slice(0, -1); return null; }
        const c = (ch ?? (/^Key([A-Z])$/.exec(code)?.[1] ?? '')).toUpperCase();
        if (/^[A-Z0-9 .'-]$/.test(c) && this.name.length < 7) this.name += c;
        return null;
      }
      const n = cv.roster.length;
      switch (code) {
        case 'KeyN': this.name = ''; return null;
        case 'ArrowUp': this.rsel = n ? (this.rsel + n - 1) % n : 0; return null;
        case 'ArrowDown': this.rsel = n ? (this.rsel + 1) % n : 0; return null;
        case 'KeyP': case 'Enter': { const r = cv.roster[this.rsel]; return r && !r.inParty ? { kind: 'partyAdd', slot: r.slot } : null; }
        case 'KeyX': return v.party.length ? { kind: 'partyRemove', n: v.party.length - 1 } : null;
        case 'Delete': { const r = cv.roster[this.rsel]; return r && !r.inParty ? { kind: 'rosterDelete', slot: r.slot } : null; }
        case 'KeyB': return { kind: 'begin' };
        case 'Escape': return cv.screen === 'training' ? { kind: 'trainingDone' } : null;
      }
      return null;
    }
    const cg2 = cg;
    const menu = (): W6Cmd | null => {
      const on = cg2.offered.map((f, i) => (f ? i : -1)).filter(i => i >= 0);
      if (!on.length) return null;
      if (!on.includes(this.msel)) this.msel = on[0];
      const at = on.indexOf(this.msel);
      if (code === 'ArrowUp') { this.msel = on[(at + on.length - 1) % on.length]; return null; }
      if (code === 'ArrowDown') { this.msel = on[(at + 1) % on.length]; return null; }
      if (code === 'Enter' || code === 'Space') { const i = this.msel; this.msel = 0; return { kind: 'cg', op: 'choose', v: i }; }
      return null;
    };
    switch (cg.stage) {
      case 'race': case 'gender': case 'class': case 'confirm': return menu();
      case 'attr': case 'skill': case 'portrait': {
        const c = ({ ArrowLeft: 1, Minus: 1, ArrowUp: 2, ArrowRight: 3, Equal: 3, ArrowDown: 4, Enter: 5 } as Record<string, number>)[code];
        return c ? { kind: 'cg', op: 'cmd', v: c } : null;
      }
      case 'karma':
        if (code === 'Space' || code === 'KeyR') return { kind: 'cg', op: 'karma', v: 0 };
        if (code === 'Enter') return { kind: 'cg', op: 'karma', v: 1 };
        return null;
      case 'spell': {
        const n = cg.spells.candidates.length;
        if (!n) return null;
        if (code === 'ArrowUp') { this.msel = (this.msel + n - 1) % n; return null; }
        if (code === 'ArrowDown') { this.msel = (this.msel + 1) % n; return null; }
        if (code === 'Enter' || code === 'Space') { const id = cg.spells.candidates[Math.min(this.msel, n - 1)].id; this.msel = 0; return { kind: 'cg', op: 'spell', v: id }; }
        return null;
      }
    }
    return null;
  }
}

const ATTR_NAMES = ['STR', 'INT', 'PIE', 'VIT', 'DEX', 'SPD', 'PER', 'KAR'];

/** the roster screen and creation as text lines */
function createLines(v: W6View, k: W6Keys): string[] {
  const cv = v.create!, out: string[] = [];
  out.push(`ROSTER  party ${v.party.length}/6: ${v.party.map(p => p.name).join(', ') || '(none)'}`);
  cv.roster.forEach((r, i) => out.push(`${!cv.cg && i === k.rsel ? '>' : ' '} ${r.name.padEnd(8)} ${r.race.padEnd(9)} ${r.cls.padEnd(9)} L${r.level}${r.inParty ? '  (in party)' : ''}`));
  const cg = cv.cg;
  if (!cg && cv.screen === 'menu') {
    out.push('party menu: cursor keys + Return, or click. Its training item opens the text roster screen (new characters are made there).');
    return out;
  }
  if (!cg) {
    out.push(k.name !== null ? `name: ${k.name}_   Enter create, Esc cancel` : 'N new character, Up/Down select, P/Enter add to party, X remove last member, Delete delete, B begin, Escape back to the party menu');
    return out;
  }
  out.push(`creating ${cg.name}: ${cg.race || '-'} ${cg.gender ? 'female' : cg.stage === 'race' || cg.stage === 'gender' ? '' : 'male'} ${cg.cls}  stage ${cg.stage.toUpperCase()}`);
  out.push(`  ${cg.attrs.map((a, i) => `${ATTR_NAMES[i]} ${a}`).join(' ')}   bonus ${cg.pool}${cg.hp ? `  HP ${cg.hp} ST ${cg.stamina}` : ''}`);
  const menuLine = (names: readonly string[]) => cg.offered.map((f, i) => (f ? `${i === k.msel ? '>' : ' '}${names[i] ?? i}` : '')).filter(Boolean).join(' ');
  switch (cg.stage) {
    case 'race': out.push(`  race: ${menuLine(RACES)}   Up/Down, Enter`); break;
    case 'gender': out.push(`  gender: ${menuLine(['male', 'female'])}   Up/Down, Enter`); break;
    case 'class': out.push(`  class: ${menuLine(CLASSES)}   Up/Down, Enter`); break;
    case 'confirm': out.push(`  keep this character? ${menuLine(['save', 'discard'])}   Up/Down, Enter`); break;
    case 'attr': out.push(`  attribute ${ATTR_NAMES[cg.cursor]}: Up/Down select, Right/= add, Left/- remove, Enter done (bonus must be spent)`); break;
    case 'karma': out.push(`  karma rolls ${cg.karmaRolls}: Space roll again, Enter keep`); break;
    case 'portrait': out.push(`  portrait ${cg.portrait}: Left/Right, Enter`); break;
    case 'skill': out.push(`  skills page ${cg.skills.page}, ${cg.skills.points} points: ${cg.skills.list.map((s, i) => `${i === cg.cursor ? '>' : ''}${s.id}=${s.value}`).join(' ')}   Up/Down, Right add, Left remove, Enter next page`); break;
    case 'spell': out.push(`  choose a spell (group ${cg.spells.group}): ${cg.spells.candidates.map((s, i) => `${i === k.msel ? '>' : ' '}${s.name}`).join(' ')}   Up/Down, Enter`); break;
  }
  return out;
}

/** the HUD as plain text lines (the shell only prints them) */
export function hudLines(v: W6View, k: W6Keys, log: string[]): string[] {
  if (v.mode === 'create' && v.create) return [...createLines(v, k), '', ...log.slice(-12)];
  const out: string[] = [];
  out.push(`level ${v.levelId} region ${v.region} (${v.local.x},${v.local.y}) ${'NESW'[v.pose.facing]}  clock ${v.clock}  ${v.mode.toUpperCase()}${v.gameOver ? ' - GAME OVER' : ''}  ahead: ${v.ahead.door === 'none' ? ['open', 'doorway', 'wall', 'door'][v.ahead.code] : v.ahead.door + ' door'}`);
  v.party.forEach((p, i) => out.push(`${i === k.sel ? '>' : ' '}${i + 1} ${p.name.padEnd(9)} ${p.cls.padEnd(9)} L${String(p.level).padEnd(2)} ${String(p.hp).padStart(3)}/${String(p.maxHp).padEnd(3)} st${String(p.stamina).padStart(3)} xp${p.xp}${p.cond ? ` cond ${p.cond}` : ''}${p.tired ? ' tired' : ''}`));
  if (v.fight) out.push(`round ${v.fight.round}${v.fight.scripted ? ' (scripted)' : ''}: ${v.fight.groups.map(g => `${g.name} x${g.living}`).join(', ')}   ${v.fight.menu ? 'orders: click the menu or use cursor keys + Return; ' : ''}debug: Space round, 1-6 select, Z attack, C cast, F run, H hide`);
  if (v.loot.length) out.push(`loot: ${v.loot.map(l => `${l.name}${l.qty > 1 ? ` x${l.qty}` : ''}${l.mustTake ? '!' : ''}`).join(', ')}   T take all, L leave`);
  if (v.mode === 'fountain') out.push('a fountain: 1-6 pick a member, Return drinks, L leaves');
  if (v.npc) {
    const k = v.npc.wait?.kind;
    const how = k === 'pick' ? 'which member? click a name or cursor keys + Return' : k === 'line' ? 'type a line, Backspace, Return'
      : k === 'more' ? 'Return or a click goes on' : 'the menu: click an option or cursor keys + Return';
    out.push(`meeting ${v.npc.name}: ${how}`);
    for (const row of v.npc.talk) if (row) out.push(`  ${row}`);
  }
  if (v.chest) out.push(`chest${v.chest.disarmed ? ' (disarmed)' : v.chest.sprung ? ' (sprung)' : ''}: ${v.chest.letters || '?'}   I inspect, D disarm as trap ${k.guess} (N next), O open, L leave`);
  const me = v.party[k.sel];
  if (v.mode === 'explore' && me) {
    const worn = new Map(me.equipped.map(e => [e.row, e.cat]));
    out.push(`${me.name}: ${me.items.slice(0, me.carried).map((n, r) => `${r === k.isel ? '>' : ''}${n}${worn.has(r) ? ` [${worn.get(r)}]` : ''}`).join(', ') || '(nothing carried)'}   armour ${me.armour.join('/')}`);
  }
  out.push('', ...log.slice(-12));
  out.push('', 'W/S/A/D move, Q/E turn, Return options menu, R camp, C cast, T use (debug), U pick lock, I next item, X wear it, V take it off, M wandering fight, K chest (debug)');
  return out;
}
