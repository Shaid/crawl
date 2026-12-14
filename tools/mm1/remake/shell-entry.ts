/**
 * Might & Magic I's registration for the generic shell (tools/remake): data directory, a static key map, HUD and event text. Turn based: the shell
 * calls `step` only when a key produced a command. Arrows walk; every letter / digit / Esc / Enter is sent as the game's own key, which the engine
 * reads in the greeting and the battle (A attack, F fight, S shoot, B block, R run, C cast, U use, D delay, E exchange; target letters; digits) and,
 * while exploring, as R = rest, S = search (a chest after a battle), B = bash. Special cells, shops, the inn and the chest run the game's own code
 * (round 2) and read the same keys; arrows inside them are the game's arrow codes. F1 starts a wandering encounter, F2 goes to the town's inn
 * (debug). Round 3: the picture is the game's own EGA screen (tools/mm-classic/mm1: the engine's run-time draws it with the game's code), keys and clicks go
 * through the MM1 adapter's action list; every explore key other than the arrows and R / S / B runs the game's own command dispatch. The text HUD stays
 * behind `?hud=1`.
 * Registering is ONE line in tools/remake/engines.ts.
 */
import { Mm1Engine, type Mm1Cmd, type Mm1View, type Mm1Event } from './engine';
import type { EngineEntry } from '../../remake/registry';

const k = (cmd: Mm1Cmd, repeat = false) => ({ cmd, repeat });
const key = (c: number) => k({ kind: 'key', key: c });
export const MM1_KEYMAP: Record<string, { cmd: Mm1Cmd; repeat: boolean }> = {
  ArrowUp: k({ kind: 'move', dir: 'forward' }, true), ArrowDown: k({ kind: 'move', dir: 'back' }, true),
  ArrowLeft: k({ kind: 'turn', dir: 'left' }, true), ArrowRight: k({ kind: 'turn', dir: 'right' }, true),
  ...Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(ch => [`Key${ch}`, key(ch.charCodeAt(0))])),
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => [`Digit${d}`, key(0x30 + d)])),
  Escape: key(0x1b), Enter: key(0x0d), Space: key(0x20),
  F1: k({ kind: 'encounter' }), F2: k({ kind: 'inn' }),
};

const COND = (c: number) => (c === 0 ? 'ok' : c >= 0x80 ? 'dead' : c & 0x40 ? 'down' : `0x${c.toString(16)}`);
const FACE = 'NESW';

export function describeEvent(e: Mm1Event): string | null {
  switch (e.what) {
    case 'screen': return `enter screen ${e.screen} (${e.slug})`;
    case 'blocked': return 'blocked';
    case 'special': return `special cell ${e.cell}: ${typeof e.handler === 'number' ? 'handler 0x' + e.handler.toString(16) : e.handler}`;
    case 'encounter': return `encounter: ${e.monsters} monsters`;
    case 'prompt': if (e.kind === 'title') return 'title: any key shows the pages, Esc goes to the main menu';
      return e.mode === 'battle' ? `battle: waiting (${e.site})` : e.mode === 'event' ? (e.kind === 'dead' ? 'death screen: Enter' : e.kind === 'menu' ? 'main menu or a screen it opened (creation, view all): waiting for a key' : `${e.kind}: waiting for a key`) : 'greeting: A attack, R retreat, B bribe, S surrender';
    // a blank printed line (the game clears rows by printing spaces) is not logged (browser audit 2026-12-05: empty numbered lines in the event log)
    case 'text': { const t = e.text.replace(/\n/g, ' / ').trim(); return t || null; }
    case 'unmodelled': return `not modelled: ${e.why}`;
    case 'battle': return `battle ${e.result}`;
    case 'alldead': return 'the party is dead (Enter: main menu)';
    case 'refused': return `refused: ${e.why}`;
    case 'over': return `game over: ${e.why}`;
    default: return null;
  }
}

/**
 * The event log as the game's screen shows it (`mm1-remake-log-noise`, browser audit 2026-12-05): the engine emits each printed piece (`text`, with its row and
 * column) and a `prompt` at every key wait. The log groups pieces into the line the screen shows: a piece on the same row at or right of the line so far joins
 * it (a label, then its number; the echo of each typed character), a piece on another row starts a new line; a line is logged once it is done (another row,
 * another kind of event, or a key wait unless the last key printed only an echo of one or two characters). A line with no letter or digit (the frame's borders and rules) is not logged. A key wait is logged only when it differs from the last one logged since the last
 * other event (a screen, a battle, an encounter...): the same wait after every key is noise. The text of each entry is `describeEvent`'s.
 */
export class Mm1LogLines {
  private pend: { text: string; row: number; end: number } | null = null;
  private lastWait: string | null = null;
  /** pieces since the last key wait, and whether the one piece was an echo (one or two characters) */
  private since = 0;
  private short = false;
  private take(): string | null {
    const p = this.pend;
    this.pend = null;
    const t = p ? p.text.replace(/ {3,}/g, '  ').trim() : '';
    // a line with no letter or digit is the screen's frame (borders, rules drawn a piece per row), not a message
    return /[A-Za-z0-9]/.test(t) ? t : null;
  }
  /** the log entry for `e` ('\n' between lines when a finished line and the event's own line come together), or null */
  describe(e: Mm1Event): string | null {
    const out: (string | null)[] = [];
    if (e.what === 'text') {
      if (!e.text.trim()) return null;
      if (e.text.includes('\n')) out.push(this.take(), describeEvent(e));
      else {
        const p = this.pend;
        this.since++; this.short = e.text.trim().length <= 2;
        if (p && p.row === e.row && e.col >= p.end) { p.text += ' '.repeat(e.col - p.end) + e.text; p.end = e.col + e.text.length; return null; }
        out.push(this.take());
        this.pend = { text: e.text, row: e.row, end: e.col + e.text.length };
      }
    } else if (e.what === 'prompt') {
      // a line ends at a key wait unless the key printed one short piece (an echo the next key may continue)
      if (this.pend && !(this.since === 1 && this.short)) out.push(this.take());
      this.since = 0;
      const w = describeEvent(e);
      if (w !== this.lastWait) { out.push(w); this.lastWait = w; }
    } else {
      out.push(this.take(), describeEvent(e));
      this.lastWait = null;
    }
    const lines = out.filter((x): x is string => !!x);
    return lines.length ? lines.join('\n') : null;
  }
}
/** one log per game state object (a new game or a loaded slot is a new state: a fresh log) */
const logs = new WeakMap<object, Mm1LogLines>();
const anyLog = new Mm1LogLines();
export function logFor(state: unknown): Mm1LogLines {
  if (!state || typeof state !== 'object') return anyLog;
  let l = logs.get(state);
  if (!l) { l = new Mm1LogLines(); logs.set(state, l); }
  return l;
}

export function hudLines(v: Mm1View): string[] {
  const out = [`${v.pose.slug} (${v.pose.screen}) x${v.pose.x} y${v.pose.y} ${FACE[v.pose.facing]}  mode ${v.mode}${v.site ? ' / ' + v.site : ''}${v.kind ? ' / ' + v.kind : ''}`];
  v.party.forEach((p, i) => out.push(`${i + 1} ${p.name.padEnd(15)} L${p.level} HP ${p.hp}/${p.maxHp} SP ${p.sp} SPD ${p.speed} ${COND(p.cond)}`));
  if (v.monsters.length) out.push('monsters: ' + v.monsters.map((m, i) => `${String.fromCharCode(65 + i)} L${m.level} HP ${m.hp}${m.cond ? ' c' + m.cond.toString(16) : ''}`).join('  '));
  if (v.over) out.push(`over: ${v.over}`);
  for (const l of v.lines) out.push(`| ${l}`);
  return out;
}

/** the debug text HUD stays behind a page flag (`?hud=1`); the default picture is the original-mode screen */
const flag = (name: string) => typeof location !== 'undefined' && new URLSearchParams(location.search).has(name);
const flagValue = (name: string) => (typeof location !== 'undefined' ? new URLSearchParams(location.search).get(name) : null);

export const mm1Entry: EngineEntry = {
  id: 'mm1',
  title: 'Might and Magic I (DOS)',
  dataDirs: ['mm1/dosega'],
  engine: Mm1Engine,
  hints: {
    keymap: MM1_KEYMAP,
    // round 5 (play audit): a new game starts where the game does after its title, at the main menu (1-5 a town's inn, where the party is formed);
    // `?mm1start=town` starts in Sorpigal with the first six Sorpigal characters (rounds 1-4)
    // `mm1-remake-title-intro`: the game's title and its demo pages before the menu, with its tune (as the game starts); `?intro=0` skips it
    newGameOptions: flagValue('mm1start') === 'town' ? {} : { menu: true, title: flagValue('intro') !== '0' },
    help: 'A new game starts at the game\'s title with its tune: any key shows its pages, Esc goes to the main menu (`?intro=0` skips the title). The game\'s own screen and keys. Arrows walk and turn; R rests, S searches (a chest after a battle), B bashes; the other commands on the right (O order, P protect, U unlock, Q quick reference, 1-6 view a character) run the game\'s own code, and a click on a command row does the same. Signs, shops, temple, tavern, training, the inn and chests use the game\'s own keys (Y / N, letters, digits, Esc; at the inn a letter shows a character, a digit adds or drops that roster line (the game\'s Ctrl+letter), X leaves, Esc goes to the main menu). F2 goes to the inn. At an encounter: A attack, R retreat, B bribe, S surrender. In battle the game\'s keys per member: A attack, F fight (then a letter), S shoot, B block, R run, C cast (level, number), U use, D delay, E exchange; Esc backs out. F1 meets monsters (debug). When the whole party dies the game\'s own death screen waits for Enter, then its main menu (C create, V view all, 1-5 a town\'s inn). Battle messages and pauses play out on real time; any key skips (`?delays=0` turns that off).',
    describeEvent: (e: Mm1Event, state?: unknown) => { const t = logFor(state).describe(e); return t ? `${e.tick} ${t}` : null; },
    hud: (v: Mm1View) => (flag('hud') ? hudLines(v) : []),
    // the clips the extractor wrote (`npm run mm1:sound`) are fetched first: the engine's sound timing and the view's playback both read them; absent = silent
    viewFactory: async ctx => { await (await import('./clip-player')).loadClipBank(ctx.assetBase || '/assets/mm1/dosega'); return (await import('../../mm-classic/mm1/view')).createMm1ClassicView(ctx); },
  },
};
