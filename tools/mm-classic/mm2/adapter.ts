/**
 * The MM2 adapter (docs/mm-classic-ui-design.md section 2): `Mm2View` -> `MmClassicView`, plus the list of actions legal now, each with the exact engine command a key
 * and a click both send. Pure apart from its small UI state (the selected member, the right-panel choice, the battle orders being taken): `Mm2Classic.apply(id)`
 * is the one dispatch path. It replaces the shell-policy key map (`tools/mm2/remake/keys.ts`) for the original mode.
 *
 * The keys are the game's own (code-read, game-rules 18.3): the main command loop CODE+0xF1C dispatches the upper-cased key by the subtract chain at CODE+0x1482
 * (B bash, C controls, D dismiss, E exchange, M, O / P right panel, Q quick reference, R rest, S search, U unlock, 1-8 view a member, Ctrl-Q quit) and the key
 * reader CODE+0x22586 turns the cursor keys and keypad 8 / 2 / 4 / 6 into 0xF2 / 0xF3 / 0xF0 / 0xF1 (forward, back: the step handler; left, right: the turn). The
 * encounter prompt takes A / B / H / R, the party command menu CODE+0x119C2 one key per member (game-rules 14.7: A attack, B block, C cast, F fight, R run,
 * S shoot, U use, Q / V view); its per-key dispatch is code-read, not harnessed, so the battle keys map onto the engine's orders (graded in coverage).
 */
import type { Mm2Cmd, Mm2View, Order } from '../../mm2/remake/engine';
import { CB_SPELLS } from '../../mm2/rules4';
import type { MmAction, MmClassicView, MmMember, Mode } from '../model';

export type Panel = 'options' | 'protect';

export interface Mm2Ui {
  /** the member the digit keys picked (the character sheet shows it) */
  selected: number;
  /** a character sheet is open (digits in explore; Esc closes it) */
  sheet: number | null;
  /** the right panel: the options list, or the protection panel (A4-31154 = 0 / 1 in the game) */
  panel: Panel;
  /** battle: orders taken so far this round, by party slot, and the member being asked */
  orders: (Order | null)[];
  actor: number | null;
  /** a line for the status row the game would show for a command the remake does not have yet */
  note: string | null;
  /** encounter prompt: B opened the bribe menu (CODE+0x12FAE: 1 food, 2 gold, 3 gems, Esc back), then the amount is typed (digits, Enter) */
  bribe: { what: 'food' | 'gold' | 'gems' | null; amount: string } | null;
}

const DIGITS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'];
const NUMPAD = (d: number) => [`Digit${d}`, `Numpad${d}`];

export class Mm2Classic {
  ui: Mm2Ui = { selected: 0, sheet: null, panel: 'options', orders: [], actor: null, note: null, bribe: null };

  /** the members a battle order is asked of, in party order: alive and able (the menu skips condition >= 0x10, game-rules 14.7) */
  private askable(v: Mm2View): number[] { return v.party.map((p, i) => (p.able ? i : -1)).filter(i => i >= 0); }

  /** keep the UI state consistent with a new engine view (a mode change resets the battle orders, a member index past the party is reset) */
  sync(v: Mm2View) {
    if (this.ui.selected >= v.party.length) this.ui.selected = 0;
    if (v.mode !== 'prompt') this.ui.bribe = null;
    if (v.mode !== 'battle') { this.ui.orders = []; this.ui.actor = null; }
    else if (this.ui.actor === null || !this.askable(v).includes(this.ui.actor)) this.ui.actor = this.askable(v).find(i => !this.ui.orders[i]) ?? null;
    if (this.ui.sheet !== null && (v.mode !== 'explore' || this.ui.sheet >= v.party.length)) this.ui.sheet = null;
  }

  actions(v: Mm2View): MmAction[] {
    this.sync(v);
    const out: MmAction[] = [];
    const add = (id: string, cmd: Mm2Cmd | null, keys: string[], label: string, extra: Partial<MmAction> = {}) => out.push({ id, cmd, keys, label, ...extra });
    if (v.gameOver) return out;
    switch (v.mode) {
      case 'explore': {
        if (this.ui.sheet !== null) { add('sheet.close', null, ['Escape', 'Space', 'Enter'], 'close'); break; }
        add('move.forward', { kind: 'move', dir: 'forward' }, ['ArrowUp', 'Numpad8'], 'forward');
        add('move.back', { kind: 'move', dir: 'back' }, ['ArrowDown', 'Numpad2'], 'move back');
        add('turn.left', { kind: 'turn', by: -1 }, ['ArrowLeft', 'Numpad4'], 'turn left');
        add('turn.right', { kind: 'turn', by: 1 }, ['ArrowRight', 'Numpad6'], 'turn right');
        add('bash', { kind: 'bash' }, ['KeyB'], 'bash door');
        add('rest', { kind: 'rest' }, ['KeyR'], 'rest');
        add('unlock', { kind: 'unlock', char: this.ui.selected }, ['KeyU'], 'unlock', { member: this.ui.selected });
        add(this.ui.panel === 'options' ? 'panel.protect' : 'panel.options', null, [this.ui.panel === 'options' ? 'KeyP' : 'KeyO'], this.ui.panel === 'options' ? 'protection' : 'options');
        v.party.forEach((_, i) => add(`view.${i + 1}`, null, NUMPAD(i + 1), `view member ${i + 1}`, { member: i }));
        // the game's commands the remake does not run yet: the key is taken (so it does nothing else) and the status row says so
        add('search', { kind: 'search' }, ['KeyS'], 'search');
        for (const [k, id] of [['KeyC', 'controls'], ['KeyD', 'dismiss'], ['KeyE', 'exchange'], ['KeyQ', 'quickref']] as const) add(`todo.${id}`, null, [k], id);
        if (v.loot.length) add('loot.take', { kind: 'takeLoot', char: this.ui.selected }, ['KeyL'], 'take the loot');
        break;
      }
      case 'prompt': {
        const b = this.ui.bribe;
        if (!b) {
          add('prompt.attack', { kind: 'prompt', choice: 'attack' }, ['KeyA'], 'attack');
          add('prompt.bribe', null, ['KeyB'], 'bribe');
          add('prompt.hide', { kind: 'prompt', choice: 'hide' }, ['KeyH'], 'hide');
          add('prompt.run', { kind: 'prompt', choice: 'run' }, ['KeyR'], 'run');
        } else if (!b.what) {
          (['food', 'gold', 'gems'] as const).forEach((w, i) => add(`bribe.${w}`, null, NUMPAD(i + 1), w));
          add('bribe.back', null, ['Escape'], 'back');
        } else {
          for (let d = 0; d <= 9; d++) add(`bribe.digit.${d}`, null, NUMPAD(d), String(d));
          add('bribe.pay', { kind: 'prompt', choice: 'bribe', bribe: { what: b.what, amount: Number(b.amount || '0') } }, ['Enter', 'NumpadEnter'], 'offer');
          add('bribe.back', null, ['Escape'], 'back');
        }
        break;
      }
      case 'battle': {
        const a = this.ui.actor;
        if (a !== null) {
          const ask = this.askable(v), last = ask.filter(i => i !== a && !this.ui.orders[i]).length === 0;
          const order = (id: string, o: Order, keys: string[], label: string) => {
            const orders = [...this.ui.orders]; orders[a] = o;
            add(id, last ? { kind: 'round', orders } : null, keys, label, { member: a });
          };
          order('order.attack', { kind: 'attack', target: 0 }, ['KeyA'], 'attack');
          order('order.fight', { kind: 'attack', target: 0 }, ['KeyF'], 'fight');
          order('order.shoot', { kind: 'shoot', target: 0 }, ['KeyS'], 'shoot');
          order('order.block', { kind: 'wait' }, ['KeyB'], 'block');
          order('order.run', { kind: 'run' }, ['KeyR'], 'run');
          const spell = v.party[a]?.spells.find(s => CB_SPELLS.includes(s));
          if (spell !== undefined) order('order.cast', { kind: 'cast', spell, target: 0 }, ['KeyC'], `cast ${spell}`);
        }
        // remake convenience: play the round now (members not asked yet attack)
        add('battle.round', { kind: 'round', orders: [...this.ui.orders] }, ['Space', 'Enter'], 'fight the round');
        break;
      }
      case 'chest': {
        // the chest screen CODE+0x1B19C (game-rules 20.5): 1 open, 2 disarm, 3 detect, 4 leave; the member picker takes a digit or Esc; after the hand-over any key
        const scr = v.chest?.screen;
        if (scr === 'chest-pick') {
          v.party.forEach((_, i) => add(`chest.member.${i + 1}`, { kind: 'chestKey', key: 0x31 + i }, NUMPAD(i + 1), `member ${i + 1}`, { member: i }));
          add('chest.cancel', { kind: 'chestKey', key: 0x1b }, ['Escape'], 'cancel');
        } else if (scr === 'chest-open') add('chest.done', { kind: 'chestKey', key: 0x20 }, ['Space', 'Enter', 'Escape'], 'continue');
        else (['open', 'disarm', 'detect', 'leave'] as const).forEach((w, i) => add(`chest.${w}`, { kind: 'chestKey', key: 0x31 + i }, NUMPAD(i + 1), w));
        break;
      }
      case 'event': {
        const keys: [string, number][] = [['Space', 0x20], ['Enter', 0x20], ['Escape', 0x1b], ...DIGITS.map((d, i) => [d, 0x31 + i] as [string, number]),
          ...Array.from({ length: 26 }, (_, i) => [`Key${String.fromCharCode(65 + i)}`, 65 + i] as [string, number])];
        for (const [code, k] of keys) add(`event.key.${code}`, { kind: 'answer', key: k }, [code], `key ${code}`);
        break;
      }
      case 'front': {
        // the title: the six menu items (the menu strip is mouse only in the game; Enter is the remake's shortcut for the town item); a front-end screen:
        // its keys are the raw key reads of the routine (the view sends every key, with Ctrl and Shift, as feKey; Esc / Space / Enter / Backspace are listed here too)
        if (v.front?.screen === 'title') {
          for (const item of ['about', 'town', 'backups', 'ram', 'roster', 'create'] as const) add(`menu.${item}`, { kind: 'menu', item }, item === 'town' ? ['Enter'] : [], item);
        } else for (const [code, k] of [['Escape', 0x1b], ['Space', 0x20], ['Enter', 0x0d], ['Backspace', 0x08]] as [string, number][]) add(`front.key.${code}`, { kind: 'feKey', key: k }, [code], code);
        break;
      }
      case 'service': {
        for (const k of v.service?.keys ?? []) {
          const code = k.key === 'Esc' ? 'Escape' : k.key === 'Space' ? 'Space' : /^[0-9]$/.test(k.key) ? `Digit${k.key}` : `Key${k.key}`;
          const key = k.key === 'Esc' ? 0x1b : k.key === 'Space' ? 0x20 : k.key.charCodeAt(0);
          add(`service.key.${k.key}`, { kind: 'svcKey', key }, code === 'Space' ? ['Space', 'Enter'] : [code], k.label);
        }
        break;
      }
    }
    return out;
  }

  /** the action a key code selects now, or null */
  keyAction(v: Mm2View, code: string): MmAction | null { return this.actions(v).find(a => a.keys.includes(code)) ?? null; }

  /**
   * Run an action by id (a key or a click both end here): update the UI state and return the engine command to send (null = UI only, or not legal now).
   */
  apply(v: Mm2View, id: string): Mm2Cmd | null {
    const a = this.actions(v).find(x => x.id === id);
    if (!a) return null;
    this.ui.note = null;
    if (id === 'panel.protect') this.ui.panel = 'protect';
    else if (id === 'panel.options') this.ui.panel = 'options';
    else if (id.startsWith('view.')) { this.ui.selected = a.member!; this.ui.sheet = a.member!; }
    else if (id === 'sheet.close') this.ui.sheet = null;
    else if (id === 'prompt.bribe') this.ui.bribe = { what: null, amount: '' };
    else if (id === 'bribe.back') this.ui.bribe = null;
    else if (id.startsWith('bribe.digit.') && this.ui.bribe) { if (this.ui.bribe.amount.length < 6) this.ui.bribe.amount += id.slice(12); }
    else if (/^bribe\.(food|gold|gems)$/.test(id) && this.ui.bribe) this.ui.bribe.what = id.slice(6) as 'food' | 'gold' | 'gems';
    else if (id === 'bribe.pay') this.ui.bribe = null;
    else if (id.startsWith('todo.')) this.ui.note = id.slice(5);
    else if (id.startsWith('order.') && a.member !== undefined) {
      const cmd = a.cmd as Mm2Cmd | null;
      if (cmd) { this.ui.orders = []; this.ui.actor = null; return cmd; }
      const o = id === 'order.cast' ? { kind: 'cast', spell: v.party[a.member].spells.find(s => CB_SPELLS.includes(s))!, target: 0 } as Order
        : id === 'order.shoot' ? { kind: 'shoot', target: 0 } as Order : id === 'order.block' ? { kind: 'wait' } as Order : id === 'order.run' ? { kind: 'run' } as Order : { kind: 'attack', target: 0 } as Order;
      this.ui.orders[a.member] = o;
      this.ui.actor = this.askable(v).find(i => !this.ui.orders[i]) ?? null;
      return null;
    } else if (id === 'battle.round') { this.ui.orders = []; this.ui.actor = null; }
    return (a.cmd as Mm2Cmd | null) ?? null;
  }

  /** the layer's view model */
  view(v: Mm2View): MmClassicView {
    const actions = this.actions(v);
    const mode: Mode = v.gameOver ? 'over' : v.mode === 'event' ? 'message' : v.mode;
    const member = (p: Mm2View['party'][number]): MmMember => ({
      slot: p.slot, name: p.name, cls: p.clsId, race: p.race, sex: p.sex, align: p.align, level: p.level, xp: p.xp, age: p.age,
      stats: { cur: p.stats.cur, base: p.stats.base }, hp: p.hp, maxHp: p.maxHp, sp: p.sp, maxSp: p.maxSp, spellLevel: p.spellLevel,
      gold: p.gold, gems: p.gems, food: p.food, ac: p.ac, cond: { raw: p.cond, flags: p.conds },
      equipped: p.equippedItems.map(i => ({ id: i.id, name: i.name, charges: i.charges, flags: i.flags, cursed: i.cursed })),
      pack: p.packItems.map(i => ({ id: i.id, name: i.name, charges: i.charges, flags: i.flags, cursed: i.cursed })),
      spells: p.spells, hireling: p.hireling,
    });
    const s = v.service;
    return {
      title: 'mm2', tick: v.tick, mode,
      pose: { screen: v.pose.screen, x: v.pose.x, y: v.pose.y, facing: (v.pose.facing & 3) as 0 | 1 | 2 | 3 },
      area: { outdoor: v.outdoor }, ahead: v.ahead, clock: v.clock,
      party: v.party.map(member), selected: this.ui.selected,
      prompt: v.prompt ? { kind: 'encounter', text: [], encounter: { surprise: v.prompt.surprise, count: v.prompt.count, monsters: v.prompt.monsters.map(q => ({ id: q.id, name: q.name, art: { title: 'mm2', picture: -1 } })) } }
        : v.event?.need ? { kind: v.event.need === 'line' ? 'text' : 'key', text: v.event.text } : null,
      battle: v.battle ? { round: v.battle.round, queued: v.battle.queued, actor: this.ui.actor, orders: this.ui.orders,
        monsters: v.battle.monsters.map(q => ({ id: q.id, name: q.name, slot: q.slot, hp: q.hp, status: q.status, art: { title: 'mm2', picture: -1 } })) } : null,
      service: s ? { kind: s.name === 'shop' ? 'smith' : s.name === 'training' ? 'training' : s.name, screen: s.screen, member: s.member, message: s.message?.text ?? null,
        stock: s.shop?.stock.filter(q => q.id).map(q => ({ id: q.id, name: q.name, price: q.price })),
        offers: s.keys.map(k => ({ id: k.key, label: k.label })) } : null,
      loot: v.loot.map(l => ({ id: l.id, name: l.name })),
      messages: v.messages, actions, gameOver: v.gameOver,
    };
  }
}
