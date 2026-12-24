/**
 * Keyboard policy for the step-based Wizardry 6 shell and walker-page hook: which key becomes which engine command in which mode. Shell policy, except in a fight, where the
 * game's order menu (combat-menu.ts) takes the cursor keys, Return and Esc; pure, no DOM, so it is testable. One command per player action; there is no clock.
 */
import type { W6Cmd, W6View } from './engine';
import { EQUIP_CATEGORIES } from '../equip';
import { MENU_KEYS } from './menu';

export class W6Keys {
  /** the engine's stand-ins and test entries (a fight or a chest out of nothing, a round without orders, a rest or an equip without its screen) are keys only then */
  readonly debug: boolean;
  constructor(debug = false) { this.debug = debug; }
  /** the party member the digit keys selected */
  sel = 0;
  /** explore: the carried row of the selected member that X wears and V takes off */
  isel = 0;

  /** an NPC meeting: the option menu (LAB_17BB) and the member pick (LAB_17D9) take the game's keys through the same reader (LAB_178E);
   *  the talk unit's line reader (LAB_1781) takes the typed character `ch` (a..z are upper-cased by the game's getkey), Backspace and Return */
  npcKey(code: string, v: W6View, ch?: string): W6Cmd | null {
    const wait = v.npc?.wait?.kind;
    if (wait === 'line') {
      if (code === 'Enter' || code === 'NumpadEnter') return { kind: 'menuKey', key: 13 };
      if (code === 'Backspace') return { kind: 'menuKey', key: 8 };
      if (code === 'Escape') return { kind: 'npcLeave' };   // remake addition: the game ends a talk only by words of leave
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
    // an in-game puzzle (puzzles.ts): its list takes the menus' keys, its typed line (LAB_058B) the typed character (a..z are upper-cased by the game's getkey), Backspace and Return
    if (v.mode === 'puzzle' && v.puzzle?.wait?.kind === 'line') {
      if (code === 'Enter' || code === 'NumpadEnter') return { kind: 'menuKey', key: 13 };
      if (code === 'Backspace') return { kind: 'menuKey', key: 8 };
      const k = ch && ch.length === 1 ? ch.charCodeAt(0) : 0;
      return k >= 0x20 && k < 0x7f ? { kind: 'menuKey', key: k >= 0x61 && k <= 0x7a ? k - 32 : k } : null;
    }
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
    // the chest screen (chest-screen.ts): its menu and picks take the game's keys through LAB_1B89 (key string message 0x13ec)
    if (v.mode === 'chest' && v.chest?.stuck && code === 'Escape') return { kind: 'lootLeave' };   // remake addition: the game has no way out here
    if (v.mode === 'options' || v.mode === 'levelup' || v.mode === 'chest' || v.mode === 'puzzle') return MENU_KEYS[code] !== undefined ? { kind: 'menuKey', key: MENU_KEYS[code]! } : null;
    const digit = /^Digit([1-6])$/.exec(code);
    if (digit) { this.sel = Math.min(+digit[1] - 1, Math.max(0, v.party.length - 1)); return null; }
    switch (v.mode) {
      case 'combat':
        // the game's order menu (LAB_0C05) is waiting: its keys as the game's getkey returns them (menu.ts MENU_KEYS: cursor keys, Return, Esc)
        if (v.fight?.menu && MENU_KEYS[code] !== undefined) return { kind: 'menuKey', key: MENU_KEYS[code]! };
        if (this.debug) switch (code) {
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
      case 'fountain':
        // the member pick (LAB_0768) takes the menus' keys; Esc ends it (engine choice: the game has only the cell on row 18)
        if (code === 'Escape' || code === 'KeyL') return { kind: 'fountainLeave' };
        return MENU_KEYS[code] !== undefined ? { kind: 'menuKey', key: MENU_KEYS[code]! } : null;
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
      case 'KeyC': return { kind: 'cast', who: this.sel };
      case 'KeyT': return { kind: 'use', who: this.sel };
    }
    if (this.debug) switch (code) {
      case 'KeyR': return { kind: 'camp' };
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

  /** a new game: the party menu, the roster menu and the creation screens take the game's keys (a name line: the typed character, a..z
   *  upper-cased by the game's getkey). The karma roll is stopped by Return (Space too: shell policy) */
  private createKey(code: string, v: W6View, ch?: string): W6Cmd | null {
    const wait = v.create!.wait;
    const enter = code === 'Enter' || code === 'NumpadEnter', key = (k: number): W6Cmd => ({ kind: 'menuKey', key: k });
    if (wait?.kind === 'line') {
      if (enter) return key(13);
      if (code === 'Backspace') return key(8);
      const c = ch ?? (/^Key([A-Z])$|^Digit([0-9])$/.exec(code)?.slice(1).join('') ?? '');
      if (c.length !== 1) return null;
      const k = c.charCodeAt(0);
      return k >= 0x20 && k < 0x7f ? key(k >= 0x61 && k <= 0x7a ? k - 32 : k) : null;
    }
    // the timed pause takes any of these
    if (wait?.kind === 'delay') return enter || code === 'Space' || code === 'Escape' ? key(13) : null;
    if (wait?.kind === 'karma' && code === 'Space') return key(13);
    return MENU_KEYS[code] !== undefined ? key(MENU_KEYS[code]!) : null;
  }
}

/** what each wait of the party menus and the creation screens takes, for the text HUD */
const CREATE_HINT: Record<string, string> = {
  name: 'type a name (7 characters), Return; an empty line leaves', record: 'Return goes on',
  race: 'race: cursor keys + Return, or click', gender: 'gender: cursor keys + Return, or click', class: 'profession: cursor keys + Return, or click',
  attr: 'attributes: Up/Down choose, Right adds, Left takes back, Return once the points are spent',
  karma: 'karma: Return (or a click) stops the roll', portrait: 'portrait: Left/Right, Return', skill: 'skills: Up/Down choose, Right adds, Left takes back, Return turns the page',
  realm: 'spell: choose a realm (cursor keys, Return)', list: 'spell: Up/Down, Return; Left goes back', confirm: 'keep this character? cursor keys + Return, or click',
};

/** the party and roster menus and the creation screens as text lines */
function createLines(v: W6View): string[] {
  const cv = v.create!, out: string[] = [];
  out.push(`ROSTER  party ${v.party.length}/6: ${v.party.map(p => p.name).join(', ') || '(none)'}`);
  cv.roster.forEach(r => out.push(`  ${r.name.padEnd(8)} ${r.race.padEnd(9)} ${r.cls.padEnd(9)} L${r.level}${r.inParty ? '  (in party)' : ''}`));
  out.push(CREATE_HINT[cv.wait?.prompt ?? ''] ?? (cv.screen === 'menu' ? 'party menu: cursor keys + Return, or click. Its training item opens the roster menu (new characters are made there).'
    : 'roster menu: cursor keys + Return, or click.'));
  return out;
}

/** the HUD as plain text lines (the shell only prints them) */
export function hudLines(v: W6View, k: W6Keys, log: string[]): string[] {
  if (v.mode === 'create' && v.create) return [...createLines(v), '', ...log.slice(-12)];
  const out: string[] = [];
  out.push(`level ${v.levelId} region ${v.region} (${v.local.x},${v.local.y}) ${'NESW'[v.pose.facing]}  clock ${v.clock}  ${v.mode.toUpperCase()}${v.gameOver ? ' - GAME OVER' : ''}  ahead: ${v.ahead.door === 'none' ? ['open', 'doorway', 'wall', 'door'][v.ahead.code] : v.ahead.door + ' door'}`);
  v.party.forEach((p, i) => out.push(`${i === k.sel ? '>' : ' '}${i + 1} ${p.name.padEnd(9)} ${p.cls.padEnd(9)} L${String(p.level).padEnd(2)} ${String(p.hp).padStart(3)}/${String(p.maxHp).padEnd(3)} st${String(p.stamina).padStart(3)} xp${p.xp}${p.cond ? ` cond ${p.cond}` : ''}${p.tired ? ' tired' : ''}`));
  if (v.fight) out.push(`round ${v.fight.round}${v.fight.scripted ? ' (scripted)' : ''}: ${v.fight.groups.map(g => `${g.name} x${g.living}`).join(', ')}   ${v.fight.menu ? 'orders: click the menu or use cursor keys + Return' : ''}${k.debug ? '; debug: Space round, 1-6 select, Z attack, C cast, F run, H hide' : ''}`);
  if (v.loot.length) out.push(`loot: ${v.loot.map(l => `${l.name}${l.qty > 1 ? ` x${l.qty}` : ''}${l.mustTake ? '!' : ''}`).join(', ')}   cursor keys + Return, or click`);
  if (v.chest?.stuck) out.push('nobody has room for an item that must be taken: Esc puts everything back; make room, step away and come back');
  if (v.mode === 'fountain') out.push('a fountain: who drinks? click a name, or cursor keys + Return; Esc leaves');
  if (v.npc) {
    const k = v.npc.wait?.kind;
    const how = k === 'pick' ? 'which member? click a name or cursor keys + Return' : k === 'line' ? 'type a line, Backspace, Return; Esc ends the talk'
      : k === 'more' ? 'Return or a click goes on' : 'the menu: click an option or cursor keys + Return';
    out.push(`meeting ${v.npc.name}: ${how}`);
    for (const row of v.npc.talk) if (row) out.push(`  ${row}`);
  }
  if (v.chest?.wait?.prompt === 'page') out.push('Return, or click');
  else if (v.chest && !v.loot.length) out.push(`a chest${v.chest.letters ? `, letters ${v.chest.letters}` : ''}: cursor keys + Return, or click`);
  if (v.puzzle) out.push(v.puzzle.wait?.kind === 'line' ? 'a puzzle: type a line, Backspace, Return' : 'a puzzle: click an entry, or cursor keys + Return');
  if (v.camp?.wait?.prompt === 'eye') out.push('the wizard eye: Return or a click closes the map');
  const me = v.party[k.sel];
  if (v.mode === 'explore' && me) {
    const worn = new Map(me.equipped.map(e => [e.row, e.cat]));
    out.push(`${me.name}: ${me.items.slice(0, me.carried).map((n, r) => `${r === k.isel ? '>' : ''}${n}${worn.has(r) ? ` [${worn.get(r)}]` : ''}`).join(', ') || '(nothing carried)'}   armour ${me.armour.join('/')}`);
  }
  out.push('', ...log.slice(-12));
  out.push('', `W/S/A/D or cursor keys move and turn (Q/E), Return options menu, 1-6 select a member, C cast, T use${k.debug ? '; debug: R camp, U pick lock, I next item, X wear it, V take it off, M wandering fight, K chest' : ''}`);
  return out;
}
