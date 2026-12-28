/**
 * The town services in play: the ported screens (`../services.ts`) answered by the player's keys, with lines of our own.
 * A key, an amount or an answer not yet given is asked for through `SquareIo`, and the command is played again with it.
 */
import type { ServiceSong } from '../sound/tables.ts';
import { INN_LABEL, NAME_LABEL } from './inn.ts';
import { DOOR, leave, runService, serviceName, type ServiceScreen } from '../services.ts';
import { worstCondition, CHAR0, CHAR_SIZE } from '../rules.ts';
import { itemScreen, type ItemMsg, type ItemWait } from '../items.ts';
import { itemPrice } from '../rules4.ts';
import { g } from '../rules-mem.ts';
import type { ImageMem } from '../image-mem.ts';
import { plain, type SquareIo } from './squares.ts';
import type { Box } from './boxes.ts';
import { townShown } from './town-windows.ts';
import { itemScreenPicture, itemWords, shortShown } from './item-boxes.ts';
import { overlayString } from './boxes.ts';
import { cformat } from '../cformat.ts';
import type { ItemMode } from '../items.ts';

const AMOUNT = 'How much? Type a number.', FOOD = 'Buy food? (Y / N)', SMITHY = 'At the smithy.';
const NAMES = { guild: 'the guild', jester: 'the jester', smithy: 'the smithy', bank: 'the bank', inn: 'the inn', tavern: 'the tavern', temple: 'the temple', training: 'the training hall' } as const;
const SAID = {
  closed: 'The door is shut at this hour.', short: 'You do not have enough for that.', blocked: 'That one is in no state to do it.',
  full: 'The food packs are full already.', empty: 'There is nothing there to move.',
};

/** the text blocks and names the screens quote, all from the user's files */
interface Words { tavern(i: number): string; spell(i: number): string; about(i: number): string; joke(i: number): string }

/** what the screen says, newest notes last */
function lines(m: ImageMem, s: ServiceScreen, words: Words, notes: readonly string[]): string[] {
  const c = g(CHAR0) + s.member * CHAR_SIZE;
  let name = '';
  for (let k = 0; k < 16 && m.r8(c + k); k++) name += String.fromCharCode(m.r8(c + k));
  const gold = m.r32(g(-0x1308)), gems = m.r32(g(-0x1304)), food = m.r16(g(-0x1318));
  const purse = `Gold ${gold}   Gems ${gems}`;
  const out: string[] = [];
  if (s.stage === 'door') out.push(`This is ${NAMES[s.service]}. Go in? (Y / N)`);
  else if (s.service === 'jester') out.push(words.joke(s.info!.string!), '(any key)');
  else if (s.service === 'guild') {
    const i = s.info;
    if (s.stage === 'about') out.push(words.about(0x4c + m.r8(g(-0x1665))), '(any key)');
    else if (s.stage === 'menu') {
      const member = m.r8(c + 0x38 + m.r8(g(0xdb8))) !== 0;
      out.push('The guild. F1-F8 or 1-8: who; Esc: leave.', purse, `${name}:`, ...(member ? ['B: buy spells', 'G: about this guild'] : ['Not a member here.']), 'S: read about spells');
    } else if (s.stage === 'spell') {
      out.push(words.about(i!.spell!), i!.browse ? '(any key; Y buys)' : `Buy ${words.spell(i!.spell!)} for ${i!.price} gold? (Y / N)`, `Gold ${gold}`);
    } else {
      const list = i!.spells!;
      out.push(`${i!.browse ? 'Spells' : 'For sale'}: ${name}. Gold ${gold}`);
      if (!list.caster) out.push('Not one who casts spells.');
      else if (!list.total) out.push('Nothing to learn here now.');
      out.push(...list.rows.map((r, k) => `${(k + 1) % 10}  ${words.spell(r.spell)}  ${r.price}`), '1-9, 0 pick   Up / Down scroll   Esc');
    }
  } else if (s.service === 'training') {
    const i = s.info!;
    out.push('Training. F1-F8 or 1-8: who; Esc: leave.', purse, `${name}, level ${m.r8(c + 0x23)}:`,
      i.costs ? `T: train for ${i.costs.train} gold.` : i.capped ? 'This hall can teach no higher level.' : `${i.need} more experience is needed.`);
  } else if (s.service === 'smithy') {
    out.push('The smithy. F1-F8 or 1-8: who; Esc: leave.', purse, `${name}:`, 'B: see what is for sale', 'I: sell, repair or identify');
  } else if (s.service === 'temple') {
    const k = s.info!.costs!;
    const condition = worstCondition(m, c) < 16 ? '' : ' (well)';
    out.push('The temple. F1-F8 or 1-8: who; Esc: leave.', purse, `For ${name}${condition}:`,
      k.heal ? `H: healing, ${k.heal} gold.` : 'H: no healing is needed.',
      `D: a donation, ${k.donate} gold.`,
      k.curse ? `U: lifting curses, ${k.curse} gold.` : 'U: no curse to lift.');
  } else if (s.service === 'bank') {
    if (s.stage === 'menu') out.push('The bank. D: deposit, W: withdraw, Esc: leave.');
    else out.push(`${s.stage === 'deposit' ? 'Deposit' : 'Withdraw'}. O: gold, E: gems, Esc: back.`);
    out.push(`Party: ${purse}`, `Bank: Gold ${m.r32(g(-0x1310))}   Gems ${m.r32(g(-0x130c))}`);
  } else if (s.service === 'tavern') {
    if (s.stage === 'food') out.push(`Food for the road costs ${m.r16(g(-0x3b3c) + 2 * (m.r8(g(-0x1665)) - 1))} gold. Buy it? (Y / N)`);
    else if (s.stage === 'menu') out.push('The tavern. F1-F8 or 1-8: who; Esc: leave.', `${purse}   Food ${food}`, `${name}:`, 'D: a drink (1 gold)   F: food', 'T: tip the barman (1 gold)   R: rumours');
    else {
      const said = s.info!.said!;
      out.push(said === 'good' ? `${name} enjoys the drink.` : said === 'drunk' ? `${name} is too drunk for that.` : said === 'drink' ? 'The barman wants a drink bought first.' : words.tavern(s.info!.string!), '(any key)');
    }
  }
  return [...out, ...notes];
}

const SHELVES = ['Weapons', 'Armour', 'Other things'];
const WORN = ['', 'held', 'worn', 'worn', 'worn', 'worn', 'worn', 'ring', 'medal', 'worn', 'worn', 'worn', 'worn', 'held'];
const DEALS = ['sell', 'repair', 'identify'];
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const memberName = (m: ImageMem, i: number) => {
  let name = '';
  for (let k = 0; k < 16 && m.r8(chr(i) + k); k++) name += String.fromCharCode(m.r8(chr(i) + k));
  return name;
};

/** what a deal would cost or bring, as the program works it out (`OV7+0x03CC`) */
function price(m: ImageMem, c: number, slot: number, mode: 1 | 2, deal: string): number {
  if (mode === 1) return itemPrice(m, c, slot, 1, 0);
  if (deal === 'sell') return itemPrice(m, c, slot, 2, 0x80 | (m.r8(c + 0x2f) === 0 ? 1 : 0));
  return itemPrice(m, c, slot, 2, deal === 'repair' ? 1 : 2);
}

/** the smithy's item screen: the shelves (buying) or a member's own things */
function itemLines(m: ImageMem, w: ItemWait, mode: 1 | 2, item: (id: number) => string, notes: readonly string[]): string[] {
  const who = memberName(m, w.member), gold = m.r32(g(-0x1308));
  if (w.want === 'message') return [...notes, 'Press Enter.'];
  const c = mode === 1 ? g(-0x2f8) : chr(w.member);
  if (w.want === 'confirm') {
    const deal = w.deal ?? 'discard', name = item(m.r8(c + 0xdc + w.slot));
    return [deal === 'discard' ? `Throw away ${name}?` : `${deal[0]!.toUpperCase()}${deal.slice(1)} ${name} for ${price(m, c, w.slot, mode, deal)} gold?`, `Gold ${gold}   (Y / N)`];
  }
  const rows = Array.from({ length: 9 }, (_, i) => {
    const slot = w.page + i, id = m.r8(c + 0xdc + slot);
    if (!id) return null;
    const flags = m.r8(c + 0x90 + slot), state = [mode === 2 ? WORN[m.r8(c + 0x7d + slot)] : '', flags & 0x80 ? 'broken' : '', flags & 0x40 ? 'cursed' : ''].filter(Boolean).join(', ');
    return `${i + 1}${w.want === 'command' && w.selected === slot ? '>' : ' '}${item(id)}${state ? ` (${state})` : ''}${mode === 1 ? `  ${price(m, c, slot, 1, 'buy')}` : ''}`;
  }).filter((r): r is string => r !== null);
  const head = mode === 1 ? `${SHELVES[(w.want === 'command' ? w.category : 0) ?? 0]} for ${who}. Gold ${gold}` : `${who}'s things${w.page ? ', page 2' : ''}. Gold ${gold}`;
  const foot = w.want === 'row' ? [`Which to ${DEALS[w.command]}? 1-9, Esc`]
    : mode === 1 ? ['1-9 buy   W weapons A armour M other', 'F1-F8 who buys   Esc'] : ['S sell  F repair  I identify', 'F1-F8 give / who   Esc'];
  return [head, ...(rows.length ? rows : ['nothing']), ...foot, ...notes];
}

function dealt(msg: ItemMsg, item: (id: number) => string): string {
  switch (msg.what) {
    case 'full': return 'That pack is full.';
    case 'noNeed': return `No one here wants the ${item(msg.item)}.`;
    case 'notBroken': return 'That is not broken.';
    case 'identified': return `It is looked over: ${item(msg.item)}.`;
    case 'short': return 'You do not have enough for that.';
    case 'cursed': return 'It is cursed and will not come off.';
    default: return 'That cannot be done here.';
  }
}

/** the service a question of ours belongs to (its song plays while it is up), from the question's label */
export function serviceOfAsk(label: string): ServiceSong | null {
  if (label === AMOUNT) return 'bank';
  if (label === FOOD) return 'tavern';
  if (label === INN_LABEL || label === NAME_LABEL) return 'roster';
  if (label === SMITHY) return 'smithy';
  const name = (Object.keys(NAMES) as (keyof typeof NAMES)[]).find(k => label === `In ${NAMES[k]}.`);
  return name && name !== 'jester' ? name : null;
}

export interface TownHost {
  /** the user's executable, for the program's windows */
  exe?: Uint8Array | undefined;
  /** a sound of the item screen's deals */
  sound?(n: number): void;
  itemName(id: number): string;
  time(minutes: number): void;
  endEffects(mode: number): void;
  spellName(id: number): string;
}

/** `OV5`'s strings for a shut door, by service, and for full food packs */
const SHUT: Partial<Record<string, number>> = { bank: 0x9ce, tavern: 0x1588, guild: 0xe98, training: 0x203a, smithy: 0x2360 };
const FOOD_FULL = 0x15fc;

/** the program's window for a notice of a service; null where its words are not established */
function notice(exe: Uint8Array, service: string, what: keyof typeof SAID, pool?: [number, number], who = ''): Box | null {
  if ((what === 'short' || what === 'empty') && pool) return shortShown(exe, pool[0], pool[1], what === 'empty' ? 1 : 0).boxes[0]!;
  const words = itemWords(exe);
  // `R+0xBEF6`
  const box = (text: string): Box => ({ x: 0x2a, y: 0x4c, w: 0xe0, h: 0x30, pen: 1, style: 4, frame: true, texts: [words.string(0, 0xbf76), text] });
  // `OV4+0xB840`: the refusal names the member
  if (what === 'blocked') return box(cformat(words.name(-0x52aa), [who]));
  const at = what === 'closed' ? SHUT[service] : what === 'full' ? FOOD_FULL : undefined;
  return at === undefined ? null : box(overlayString(exe, 5, at));
}

/** the value the square's script looks at */
export function runTown(m: ImageMem, io: SquareIo, n: number, host: TownHost): number {
  const service = serviceName(n);
  if (!service) {
    io.say('Not in the remake yet: what lies behind this door.');
    if (n < DOOR.length) leave(m, DOOR[n]!);
    else m.w16(g(0x334a), 0);                             // no place outside is known: the script stops here
    return 0;
  }
  let notes: string[] = [];
  const block = (bytes: Uint8Array) => { let parts: string[] | null = null; return (i: number) => (parts ??= new TextDecoder('latin1').decode(bytes).split('\0'))[i] ?? ''; };
  /** the texts as they stand, with their line breaks and codes: what the program's windows print */
  const raw: Words = { tavern: block(io.tavern), spell: host.spellName, about: block(io.spldesc), joke: block(io.jester) };
  const words: Words = { tavern: i => plain(raw.tavern(i)), spell: host.spellName, about: i => plain(raw.about(i)), joke: i => plain(raw.joke(i)) };
  // the program's windows where they are ported; a word of ours stays beside them in our own panel
  let current: ServiceScreen | null = null;
  const show = (s: ServiceScreen) => {
    current = s;
    io.screen(lines(m, s, words, notes));
    const shown = io.boxes && townShown(m, s, io.boxes, raw);
    if (shown) io.boxes!.service(shown, notes.length === 0);
  };
  const key = (s: ServiceScreen) => {
    show(s);
    // the guild's lists take digits as rows, not as members
    const k = Number(io.ask(s.stage === 'spells' || s.stage === 'spell' ? 'shop' : 'svc', `In ${NAMES[service]}.`));
    notes = [];
    return k;
  };
  // the inn writes its place outside before the party is signed out to the roster; its screen follows the service
  let signed: { x: number; y: number } | null = null;
  const home = m.r8(g(-0x1665)), facing = m.r8(g(-0x1668));
  runService(m, service, {
    key,
    amount: s => {
      show(s);
      // the prompt goes into the side window, and the typed number after it
      if (io.boxes) { io.boxes.print(io.boxes.string(5, 0x757)); io.boxes.prompt(); }
      const v = Math.max(0, Math.trunc(Number(io.ask('text', AMOUNT)) || 0)); notes = []; return v >>> 0; },
    confirm: s => {
      show(s);
      // `OV4+0x13C2E(0)`: the two buttons in the panel
      io.boxes?.prompt();
      const v = Number(io.ask('yesno', FOOD));
      notes = [];
      return v !== 0;
    },
    items: (member, mode) => {
      let ended = false, told: ItemMsg | null = null;
      const picture = host.exe && itemScreenPicture(host.exe), pages = io.boxes?.pages();
      const r = itemScreen(m, chr(member), mode, {
        key: w => {
          const page = picture?.(m, mode as ItemMode, w, told);
          // our lines are kept for a host without the program's windows
          io.screen(itemLines(m, w, mode, host.itemName, notes));
          if (page && pages) pages.show(page);
          const k = Number(io.ask('shop', SMITHY));
          if (w.want === 'message') notes = [];
          return k;
        },
        note: msg => { notes = [dealt(msg, host.itemName)]; told = msg; },
        use: () => { ended = true; },                      // nothing is used at the smithy
        sound: n => io.sound(n),
      });
      notes = [];
      pages?.done();
      return ended ? member : r.member;
    },
    // the program's notices wait for a key: those whose words are its own do so here
    say: (what, pool) => {
      const over = host.exe && notice(host.exe, service, what, pool, memberName(m, current?.member ?? 0));
      io.say(SAID[what], !!over);
      if (!over) { notes.push(SAID[what]); return; }
      if (current) show(current);
      io.boxes?.over(over);
      io.ask('svc', `In ${NAMES[service]}.`);
    },
    time: host.time,
    endEffects: host.endEffects,
    signedIn: () => { signed = { x: m.r8(g(-0x1667)), y: m.r8(g(-0x1666)) }; io.say('The party is signed in here. A day passes.', !!host.exe); },
  });
  if (signed) {
    const at: { x: number; y: number } = signed;
    // the roster screen (the program sets the map to 0 first, and the screen's exit names the map again)
    if (io.inn) { m.w8(g(-0x1665), 0); io.screen([]); io.inn(); }
    // ours: the party then stands where it came in, turned from the door
    if (!m.r8(g(-0x1665))) m.w8(g(-0x1665), home);
    m.w8(g(-0x1667), at.x); m.w8(g(-0x1666), at.y); m.w8(g(-0x1668), facing ^ 1);
  }
  io.screen([]);
  return service === 'inn' && signed ? 1 : 0;
}
