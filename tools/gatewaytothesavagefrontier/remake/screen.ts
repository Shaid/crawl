/** Our own screen layout: what the lines under the view say and which key answers what (no DOM, so it is tested). */
import type { Cmd, View } from './engine.ts';

export function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

const DIRECTIONS: Record<string, number> = {
  ArrowUp: 0, ArrowRight: 2, ArrowDown: 4, ArrowLeft: 6, PageUp: 1, PageDown: 3, End: 5, Home: 7,
  8: 0, 9: 1, 6: 2, 3: 3, 2: 4, 1: 5, 4: 6, 7: 7,
};
const ESCAPE = ['Exit', 'Back', 'Nobody', 'No', 'Done'];
const DOOR: Record<string, [string, string]> = { bash: ['B', 'Bash'], pick: ['P', 'Pick'], knock: ['K', 'Knock'], exit: ['E', 'Exit'] };

/** the choices of a wait, each with the letter that takes it */
export function choices(wait: View['wait']): { key: string; label: string }[] {
  const options = wait?.options ?? [];
  if (wait?.kind === 'door') return options.map((o) => ({ key: DOOR[o][0], label: DOOR[o][1] }));
  return options.map((o) => ({ key: (o.trim()[0] ?? '').toUpperCase(), label: o.trim() }));
}

export function prompt(wait: View['wait'], typed: string): string {
  switch (wait?.kind) {
    case 'key':
    case 'ending': return 'Press Return';
    case 'yesno': return 'Yes or No? (Y / N)';
    case 'number':
    case 'string': return `> ${typed}_`;
    case 'door': return 'The door is locked.';
    case 'member': return 'Who?';
    case 'sheet': return '';
    case 'camp': return '';
    case 'party': return '';
    case 'stub': return `Not in the remake yet: ${wait.what}. Press Return to go on.`;
    default: return '';
  }
}

/**
 * A key press while something waits: the command it gives and the typed line
 * after it. `key` is the character typed (DOM `KeyboardEvent.key`).
 */
export function keyWhileWaiting(wait: NonNullable<View['wait']>, key: string, typed: string): { cmd: Cmd | null; typed: string } {
  const only = (cmd: Cmd | null) => ({ cmd, typed: '' });
  const enter = key === 'Enter' || (key === ' ' && wait.kind !== 'string' && wait.kind !== 'number');
  if (wait.kind === 'string' || wait.kind === 'number') {
    if (key === 'Enter') return only({ kind: 'text', value: typed });
    if (key === 'Backspace') return { cmd: null, typed: typed.slice(0, -1) };
    const fits = wait.kind === 'number' ? /^[0-9]$/ : /^[ -~]$/;
    return { cmd: null, typed: fits.test(key) && typed.length < 40 ? typed + key.toUpperCase() : typed };
  }
  if (wait.kind === 'key' || wait.kind === 'stub' || wait.kind === 'ending') return only(enter ? { kind: 'key' } : null);
  if (wait.kind === 'fight') {
    // directions as the game's keypad has them; the choices by their letters
    const dir = DIRECTIONS[key];
    if (dir !== undefined) return only({ kind: 'dir', dir });
    const list = choices(wait);
    if (!list.length) return only(enter ? { kind: 'key' } : null);
    if (key === 'Escape') {
      const out = list.findIndex((c) => c.label === 'Exit' || c.label === 'No' || c.label === 'Done');
      return only(out < 0 ? null : { kind: 'choose', index: out });
    }
    let i = list.findIndex((c) => c.key === key.toUpperCase());
    if (i < 0 && key === 'Enter') i = list.findIndex((c) => c.label === 'Target' || c.label === 'Pick');
    return only(i < 0 ? null : { kind: 'choose', index: i });
  }
  if (wait.kind === 'yesno') {
    const k = key.toUpperCase();
    return only(k === 'Y' || k === 'N' ? { kind: 'answer', yes: k === 'Y' } : null);
  }
  const list = choices(wait);
  // Escape leaves a page as its way out does (the drop question: No); a script's own menu has no such key
  if (key === 'Escape') {
    if (wait.kind === 'menu' || wait.kind === 'door') return only(null);
    const out = list.findIndex((c) => ESCAPE.includes(c.label));
    return only(out < 0 ? null : { kind: 'choose', index: out });
  }
  if (/^[1-9]$/.test(key) && +key <= list.length) return only({ kind: 'choose', index: +key - 1 });
  if (enter && wait.kind === 'menu') return only({ kind: 'choose', index: 0 });
  const i = list.findIndex((c) => c.key === key.toUpperCase());
  return only(i < 0 ? null : { kind: 'choose', index: i });
}
