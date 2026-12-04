/**
 * Keyboard policy for the turn-based Might & Magic II shell: which key becomes which engine command in which mode. Shell policy, not the game's UI (the original party command
 * menu CODE+0x119C2 is not harnessed, game-rules 14.7); pure, no DOM, so it is testable. The engine takes one command per player action; there is no clock.
 */
import type { Mm2Cmd, Mm2View, Order } from './engine';
import { CB_SPELLS } from '../rules4';

export class Mm2Keys {
  /** the party member the digit keys selected */
  sel = 0;
  /** orders queued for the next battle round, by party slot */
  pending: (Order | null)[] = [];

  key(code: string, v: Mm2View): Mm2Cmd | null {
    if (v.gameOver) return null;
    if (v.mode === 'event' || v.mode === 'service' || v.mode === 'chest') return modalKey(code, v);
    const digit = /^Digit([1-6])$/.exec(code);
    if (digit) { this.sel = Math.min(+digit[1] - 1, Math.max(0, v.party.length - 1)); return null; }
    if (v.mode === 'prompt') {
      switch (code) {
        case 'KeyA': return { kind: 'prompt', choice: 'attack' };
        case 'KeyH': return { kind: 'prompt', choice: 'hide' };
        case 'KeyR': return { kind: 'prompt', choice: 'run' };
        case 'KeyB': return { kind: 'prompt', choice: 'bribe', bribe: { what: 'gold', amount: 100 } };
      }
      return null;
    }
    if (v.mode === 'battle') {
      switch (code) {
        case 'Space': case 'Enter': { const orders = this.pending; this.pending = []; return { kind: 'round', orders }; }
        case 'KeyC': {
          const spell = v.party[this.sel]?.spells.find(s => CB_SPELLS.includes(s));
          if (spell !== undefined) this.pending[this.sel] = { kind: 'cast', spell, target: 0 };
          return null;
        }
        case 'KeyF': this.pending[this.sel] = { kind: 'run' }; return null;
        case 'KeyX': this.pending[this.sel] = { kind: 'wait' }; return null;
        case 'KeyV': this.pending[this.sel] = { kind: 'shoot', target: 0 }; return null;
      }
      return null;
    }
    switch (code) {
      case 'KeyW': case 'ArrowUp': return { kind: 'move', dir: 'forward' };
      case 'KeyS': case 'ArrowDown': return { kind: 'move', dir: 'back' };
      case 'KeyQ': case 'ArrowLeft': return { kind: 'turn', by: -1 };
      case 'KeyE': case 'ArrowRight': return { kind: 'turn', by: 1 };
      case 'KeyR': return { kind: 'rest' };
      case 'KeyU': return { kind: 'unlock', char: this.sel };
      case 'KeyB': return { kind: 'bash' };
      case 'KeyM': return { kind: 'encounter' };
      case 'KeyT': return { kind: 'train', char: this.sel };
      case 'KeyL': return { kind: 'takeLoot', char: this.sel };
      case 'KeyG': return { kind: 'search' };
    }
    const f = /^F([1-5])$/.exec(code);
    if (f) return { kind: 'visit', service: VISIT_KEYS[+f[1] - 1] };
    return null;
  }
}

/** debug: F1..F5 open a town service without its event cell */
export const VISIT_KEYS = ['inn', 'training', 'temple', 'guild', 'shop'] as const;

/**
 * An event script or a town service waits for the game's own key read: the key goes to it as the character the game reads (Space, Y / N, a letter, a member digit, Esc).
 * Used by the walker page and by the shell's in-picture surface (it consumes the key before the shell's static map, which cannot know the mode).
 */
export function modalKey(code: string, v: Mm2View): Mm2Cmd | null {
  const d = /^Digit([0-9])$/.exec(code), l = /^Key([A-Z])$/.exec(code);
  const k = code === 'Space' || code === 'Enter' ? 0x20 : code === 'Escape' ? 0x1b : d ? 0x30 + +d[1] : l ? l[1].charCodeAt(0) : -1;
  if (k < 0) return null;
  if (v.mode === 'service') return { kind: 'svcKey', key: k };
  if (v.mode === 'event') return { kind: 'answer', key: k };
  if (v.mode === 'chest') return { kind: 'chestKey', key: k };
  return null;
}

/** the HUD as plain text lines (the shell only prints them) */
export function hudLines(v: Mm2View, k: Mm2Keys, log: string[]): string[] {
  const out: string[] = [];
  out.push(`screen ${v.pose.screen} (${v.pose.x},${v.pose.y}) ${'NESW'[v.pose.facing]}  day ${v.clock.day} y${v.clock.year}  ${v.mode.toUpperCase()}${v.gameOver ? ' - GAME OVER' : ''}  ahead: ${['open', 'wall', v.ahead.locked ? 'locked door' : 'door', 'wall'][v.ahead.code]}`);
  v.party.forEach((p, i) => out.push(`${i === k.sel ? '>' : ' '}${i + 1} ${p.name.padEnd(11)} ${p.cls.padEnd(8)} L${String(p.level).padEnd(2)} ${String(p.hp).padStart(3)}/${String(p.maxHp).padEnd(3)} SP${String(p.sp).padStart(2)} g${p.gold}${p.cond ? ` cond ${p.cond.toString(16)}` : ''}${p.spells.length ? ` [${p.spells.join(' ')}]` : ''}`));
  if (v.prompt) out.push(`ENCOUNTER${v.prompt.surprise === 2 ? ' (you surprise them)' : ''}: ${v.prompt.count} - ${v.prompt.monsters.map(m => m.name).join(', ')}   A attack  H hide  R run  B bribe 100 gold`);
  if (v.battle) out.push(`round ${v.battle.round}: ${v.battle.monsters.map(m => `${m.name} ${m.hp}${m.status ? '*' : ''}`).join(', ')}${v.battle.queued ? ` (+${v.battle.queued} queued)` : ''}   Space round, 1-6 select, C cast, F run, X wait, V shoot`);
  if (v.loot.length) out.push(`loot: ${v.loot.map(l => l.name).join(', ')} (L takes it)`);
  if (v.found.gold || v.found.gems || v.found.items.length) out.push(`found here: ${v.found.gold} gold, ${v.found.gems} gems${v.found.items.length ? `, ${v.found.items.map(i => i.name).join(', ')}` : ''} (G searches)`);
  if (v.chest) out.push(v.chest.screen === 'chest-pick' ? 'CHEST: which member (1-6, Esc)?' : v.chest.screen === 'chest-open' ? 'CHEST: taken (any key)' :
    `CHEST${v.chest.magic !== undefined ? ` (${v.chest.trapped ? 'trapped' : 'no trap'}${v.chest.magic ? ', magic inside' : ''})` : ''}: 1 open, 2 disarm, 3 detect, 4 leave`);
  if (v.event?.text.length) out.push(...v.event.text.flatMap(t => t.split('\n')));
  if (v.event?.need) out.push(v.event.need === 'line' ? '(the script asks for a typed answer)' : '(the script waits for a key: Space, Y / N, 1-8, Esc)');
  if (v.service) out.push(...serviceLines(v));
  out.push('', ...log.slice(-12));
  out.push('', 'W/S move, Q/E turn, R rest, G search, U unlock, B bash, T train, M meet monsters, F1-F5 inn / training / temple / guild / shop (debug)');
  return out;
}

/** the open town service as text (a HUD menu; the real screens are the next round) */
export function serviceLines(v: Mm2View): string[] {
  const s = v.service!;
  const who = s.member !== null && v.party[s.member] ? ` - ${s.member + 1} ${v.party[s.member].name} (${v.party[s.member].gold} gold)` : '';
  const out = [`${s.name.toUpperCase()}${s.visit ? ' (debug visit)' : ''}: ${s.screen}${who}`];
  if (s.training) out.push(s.training.eligible ? `  level ${s.training.level} -> ${s.training.level + 1}: ${s.training.cost} gold` : `  needs ${s.training.need} experience (has ${s.training.xp})`);
  if (s.temple && 'heal' in s.temple) out.push(`  heal ${s.temple.heal}  alignment ${s.temple.align}  donation ${s.temple.donate}  spells ${s.temple.spells.map(x => `${x.spell}:${x.cost || '-'}`).join(' ')}`);
  if (s.guild) out.push(s.guild.isMember ? `  spells ${s.guild.spells.map(x => `${x.spell}:${x.cost || '-'}`).join(' ')}` : '  not a member of this guild');
  if (s.shop?.list) s.shop.stock.forEach((q, j) => { if (q.id) out.push(`  ${'ABCDEF'[j]}) ${q.name}${q.plus ? ` +${q.plus}` : ''} ${q.price}`); });
  if (s.message) out.push(`  * ${s.message.text}`);
  out.push(`  keys: ${s.keys.map(k => `${k.key} ${k.label}`).join(', ')}`);
  return out;
}
