/**
 * The MM2 adapter (docs/mm-classic-ui-design.md section 2): `Mm2View` -> `MmClassicView`, plus the list of actions legal now, each with the exact engine command a key
 * and a click both send. Pure apart from its small UI state (the selected member, the right-panel choice, the battle orders being taken): `Mm2Classic.apply(id)`
 * is the one dispatch path. It replaces the shell-policy key map (`tools/mm2/remake/keys.ts`) for the original mode.
 *
 * The keys are the game's own (code-read, game-rules 18.3): the main command loop CODE+0xF1C dispatches the upper-cased key by the subtract chain at CODE+0x1482
 * (B bash, C controls, D dismiss, E exchange, M, O / P right panel, Q quick reference, R rest, S search, U unlock, 1-8 view a member, Ctrl-Q quit) and the key
 * reader CODE+0x22586 turns the cursor keys and keypad 8 / 2 / 4 / 6 into 0xF2 / 0xF3 / 0xF0 / 0xF1 (forward, back: the step handler; left, right: the turn). The
 * encounter prompt takes A / B / H / R, and in battle every key goes to the party command menu CODE+0x119C2 (game-rules 21, harness) through the engine's
 * `battleKey`.
 */
import type { Mm2Cmd, Mm2View, Order } from '../../mm2/remake/engine';
import type { MmAction, MmClassicView, MmMember, Mode } from '../model';

export type Panel = 'options' | 'protect';

export interface Mm2Ui {
  /** the member the digit keys picked (the character sheet shows it) */
  selected: number;
  /** a character sheet is open (digits in explore; Esc closes it) */
  sheet: number | null;
  /** the right panel: the options list, or the protection panel (A4-31154 = 0 / 1 in the game) */
  panel: Panel;
  /** battle: kept for the view model (always empty now: the game's menu takes the orders, game-rules 21) and the member the menu asks */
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

  /** keep the UI state consistent with a new engine view (a mode change resets the battle orders, a member index past the party is reset) */
  sync(v: Mm2View) {
    if (this.ui.selected >= v.party.length) this.ui.selected = 0;
    if (v.mode !== 'prompt' && !(v.mode === 'service' && v.service?.need === 'line')) this.ui.bribe = null;
    // battle: the member the game's menu asks (the engine's replay of the round); the remake takes no orders of its own any more
    this.ui.orders = [];
    this.ui.actor = v.mode === 'battle' ? v.battle?.menu?.member ?? null : null;
    if (this.ui.sheet !== null && (v.mode !== 'explore' || this.ui.sheet >= v.party.length)) this.ui.sheet = null;
  }

  actions(v: Mm2View): MmAction[] {
    this.sync(v);
    const out: MmAction[] = [];
    const add = (id: string, cmd: Mm2Cmd | null, keys: string[], label: string, extra: Partial<MmAction> = {}) => out.push({ id, cmd, keys, label, ...extra });
    // the game-over routine CODE+0x14106 waits for Enter (code), then the home town's inn
    if (v.gameOver) { add('over.enter', { kind: 'answer', key: 0x0d }, ['Enter', 'NumpadEnter'], 'continue'); return out; }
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
        // a member's digit: the character sheet CODE+0x907A run by the game's own routine (game-rules 24.3)
        v.party.forEach((_, i) => add(`view.${i + 1}`, { kind: 'command', key: 0x31 + i }, NUMPAD(i + 1), `view member ${i + 1}`, { member: i }));
        add('search', { kind: 'search' }, ['KeyS'], 'search');
        // C controls, D dismiss, E exchange, M the auto-map (CODE+0x223A, game-rules 25.5; not on the options panel: its tiles are `command.blits`), Q quick reference:
        // the dispatch's routines on the 68000 interpreter (game-rules 24.3). The entry's debug 'meet monsters' that M was before is F6 in the shell key map (26.2)
        for (const [k, id, c] of [['KeyC', 'controls', 0x43], ['KeyD', 'dismiss', 0x44], ['KeyE', 'exchange', 0x45], ['KeyM', 'automap', 0x4d], ['KeyQ', 'quickref', 0x51]] as const) add(`cmd.${id}`, { kind: 'command', key: c }, [k], id);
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
        // the party command menu CODE+0x119C2 (game-rules 21, harness): every key goes to the engine (`battleKey`), which replays the round with the keys so far;
        // the menu asks member `menu.member` at prompt `menu.ctx` and its key filter CODE+0x1175C takes B D E P Q R U V (and Ctrl-A) always, A / F in the front
        // rank, S with a missile weapon (Archer or back rank), C with spell levels, spell points and no silence
        const mn = v.battle?.menu;
        const key = (id: string, k: number, codes: string[], label: string) => add(id, { kind: 'battleKey', key: k }, codes, label, mn ? { member: mn.member } : {});
        if (mn) {
          if (mn.ctx === 'menu') {
            if (mn.allowed.melee) { key('order.attack', 0x41, ['KeyA'], 'attack'); key('order.fight', 0x46, ['KeyF'], 'fight'); }
            if (mn.allowed.shoot) key('order.shoot', 0x53, ['KeyS'], 'shoot');
            if (mn.allowed.cast) key('order.cast', 0x43, ['KeyC'], 'cast');
            key('order.block', 0x42, ['KeyB'], 'block');
            key('order.run', 0x52, ['KeyR'], 'run');
            key('order.use', 0x55, ['KeyU'], 'use');
            key('order.exchange', 0x45, ['KeyE'], 'exchange');
            key('order.protection', 0x50, ['KeyP'], 'protection');
            key('order.view', 0x56, ['KeyV'], 'view');
            key('order.quickref', 0x51, ['KeyQ'], 'quick reference');
            key('order.options', 0x44, ['KeyD'], 'options');
            key('order.quick', 0x01, [], 'quick attack');
          } else if (mn.ctx === 'sheet') {
            // the character sheet CODE+0x907A (game-rules 23.4): a member's digit, V the spell book, Q the quick reference, Esc back to the menu
            for (let d = 1; d <= v.party.length; d++) key(`sheet.member.${d}`, 0x30 + d, NUMPAD(d), `member ${d}`);
            key('sheet.book', 0x56, ['KeyV'], 'spell book');
            key('sheet.quickref', 0x51, ['KeyQ'], 'quick reference');
          } else if (mn.ctx === 'options') {
            // the options screen CODE+0x13CCE: 1 sounds, 2 step sound, 3 encounter difficulty, 4 delay
            (['sounds', 'step', 'difficulty', 'delay'] as const).forEach((w, i) => key(`options.${w}`, 0x31 + i, NUMPAD(i + 1), w));
          } else if (mn.ctx !== 'book') {
            const letters = mn.ctx === 'target' ? Math.max(1, Math.min(v.battle!.monsters.length, 10)) : mn.ctx === 'item' ? 6 : mn.ctx === 'cast' ? 10 : 0;
            for (let i = 0; i < letters; i++) key(`menu.letter.${i}`, 0x41 + i, [`Key${String.fromCharCode(65 + i)}`], String.fromCharCode(65 + i));
            const digits = mn.ctx === 'level' ? 9 : mn.ctx === 'spell' ? 7 : mn.ctx === 'item' ? 6 : mn.ctx === 'place' || mn.ctx === 'cast' ? 8 : 0;
            for (let d = 1; d <= digits; d++) key(`menu.digit.${d}`, 0x30 + d, NUMPAD(d), String(d));
          }
          key('menu.esc', 0x1b, ['Escape'], 'back');
        }
        // remake convenience: play the rest of the round now (each member not asked yet attacks, or blocks where it may not)
        add('battle.round', { kind: 'round' }, ['Space', 'Enter'], 'fight the round');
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
      case 'control': {
        // the control room CODE+0x14EA4 (game-rules 22.1): its line editors read raw keys; letters go as capitals, the clock is the view's (ctlWait)
        const keys: [string, number][] = [['Enter', 0x0d], ['NumpadEnter', 0x0d], ['Escape', 0x1b], ['Backspace', 0x08], ['Space', 0x20],
          ...Array.from({ length: 10 }, (_, d) => [`Digit${d}`, 0x30 + d] as [string, number]), ...Array.from({ length: 26 }, (_, i) => [`Key${String.fromCharCode(65 + i)}`, 65 + i] as [string, number])];
        for (const [code, k] of keys) add(`ctl.key.${code}`, { kind: 'ctlKey', key: k }, [code], code);
        break;
      }
      case 'command': {
        // an explore command's routine reads raw keys: letters as capitals, digits, Space, Enter, Esc, Backspace; the sheet's typed amount (trade of gold, gems,
        // food) is the game's own reader CODE+0x3EE0 taking the same raw keys (digits, Backspace 0x08, Enter, Esc; game-rules 27), so it needs no entry line here
        const keys: [string, number][] = [['Enter', 0x0d], ['NumpadEnter', 0x0d], ['Escape', 0x1b], ['Backspace', 0x08], ['Space', 0x20],
          ...Array.from({ length: 10 }, (_, d) => [`Digit${d}`, 0x30 + d] as [string, number]), ...Array.from({ length: 10 }, (_, d) => [`Numpad${d}`, 0x30 + d] as [string, number]),
          ...Array.from({ length: 26 }, (_, i) => [`Key${String.fromCharCode(65 + i)}`, 65 + i] as [string, number])];
        for (const [code, k] of keys) add(`cmd.key.${code}`, { kind: 'cmdKey', key: k }, [code], code);
        break;
      }
      case 'service': {
        if (v.service?.need === 'line') {
          // a typed number (service 126): the remake's own entry line (digits, Enter), sent as the typed answer
          const t = this.ui.bribe?.amount ?? '';
          for (let d = 0; d <= 9; d++) add(`line.digit.${d}`, null, NUMPAD(d), String(d));
          add('line.back', null, ['Backspace'], 'delete');
          add('line.enter', { kind: 'answerLine', text: t || '0' }, ['Enter', 'NumpadEnter'], 'enter');
          break;
        }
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
    else if (id.startsWith('view.')) this.ui.selected = a.member!;
    else if (id === 'sheet.close') this.ui.sheet = null;
    else if (id === 'prompt.bribe') this.ui.bribe = { what: null, amount: '' };
    else if (id === 'bribe.back') this.ui.bribe = null;
    else if (id.startsWith('line.digit.')) { this.ui.bribe = { what: null, amount: ((this.ui.bribe?.amount ?? '') + id.slice(11)).slice(0, 3) }; }
    else if (id === 'line.back') { this.ui.bribe = { what: null, amount: (this.ui.bribe?.amount ?? '').slice(0, -1) }; }
    else if (id === 'line.enter') this.ui.bribe = null;
    else if (id.startsWith('bribe.digit.') && this.ui.bribe) { if (this.ui.bribe.amount.length < 6) this.ui.bribe.amount += id.slice(12); }
    else if (/^bribe\.(food|gold|gems)$/.test(id) && this.ui.bribe) this.ui.bribe.what = id.slice(6) as 'food' | 'gold' | 'gems';
    else if (id === 'bribe.pay') this.ui.bribe = null;
    else if (id.startsWith('todo.')) this.ui.note = id.slice(5);

    return (a.cmd as Mm2Cmd | null) ?? null;
  }

  /** the layer's view model */
  view(v: Mm2View): MmClassicView {
    const actions = this.actions(v);
    const mode: Mode = v.gameOver ? 'over' : v.mode === 'event' || v.mode === 'control' || v.mode === 'command' ? 'message' : v.mode;
    const member = (p: Mm2View['party'][number]): MmMember => ({
      slot: p.slot, name: p.name, cls: p.clsId, race: p.race, sex: p.sex, align: p.align, level: p.level, xp: p.xp, age: p.age,
      stats: { cur: p.stats.cur, base: p.stats.base }, hp: p.hp, maxHp: p.maxHp, sp: p.sp, maxSp: p.maxSp, spellLevel: p.spellLevel,
      gold: p.gold, gems: p.gems, food: p.food, ac: p.ac, cond: { raw: p.cond, flags: p.conds },
      equipped: p.equippedItems.map(i => ({ id: i.id, name: i.name, charges: i.charges, flags: i.flags, cursed: i.cursed, slot: i.slot })),
      pack: p.packItems.map(i => ({ id: i.id, name: i.name, charges: i.charges, flags: i.flags, cursed: i.cursed, slot: i.slot })),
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
      service: s ? { kind: s.name === 'shop' ? 'smith' : (['inn', 'training', 'temple', 'guild', 'tavern'] as string[]).includes(s.name) ? s.name as 'inn' : 'other', screen: s.screen, member: s.member, message: s.message?.text ?? null,
        stock: s.shop?.stock.filter(q => q.id).map(q => ({ id: q.id, name: q.name, price: q.price })),
        offers: s.keys.map(k => ({ id: k.key, label: k.label })) } : null,
      loot: v.loot.map(l => ({ id: l.id, name: l.name })),
      messages: v.messages, actions, gameOver: v.gameOver,
    };
  }
}
