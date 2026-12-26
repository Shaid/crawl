// The town services of event opcode 0x11 (overlay 5), as whole screens: each runs its own key loop on the program's memory.
// Compared with the program's routines under Unicorn with scripted keys (rules_oracle/rules14.py). Every table is read from
// the data segment; the drawing and the program's own words are not here.
import { g, type Mem } from './rules-mem.ts';
import { charLevel, maxHp, CHAR0, CHAR_SIZE, randRange } from './rules.ts';
import { castBlocked, pay } from './rules2.ts';
import { levelUp, trainEligibility } from './rules4.ts';

/** service numbers of opcode 0x11; 2 (guild), 7 and 8 are not here */
export const SERVICE = { bank: 0, smithy: 1, inn: 3, tavern: 4, temple: 5, training: 6 } as const;
export type ServiceName = keyof typeof SERVICE;
/** the door kind of each service number: the row of the program's places outside the doors (`OV5+0x266E`; 6 is fixed) */
export const DOOR = [6, 1, 5, 4, 3, 2, 0] as const;
export const serviceName = (n: number) => (Object.keys(SERVICE) as ServiceName[]).find(k => SERVICE[k] === n) ?? null;

/** what the screen shows while it waits */
export interface ServiceScreen {
  service: ServiceName;
  /** 'door': enter? 'menu': the service; 'deposit' / 'withdraw': the bank's second menu; 'text': something said, any key */
  stage: 'door' | 'menu' | 'deposit' | 'withdraw' | 'text';
  /** party position of the member being served */
  member: number;
  info?: { costs?: Record<string, number>; need?: number; capped?: boolean; said?: 'good' | 'drunk' | 'drink' | 'tip' | 'rumour'; string?: number };
}
export interface ServiceHost {
  /** the next key: the program's button numbers, letters in capitals, 27, and 201..208 for a member */
  key(screen: ServiceScreen): number;
  /** an amount typed at the bank (`R+0xB6AA`); 0 leaves */
  amount(screen: ServiceScreen): number;
  /** the tavern's "buy food?" question (`OV4+0x13C2E`) */
  confirm(screen: ServiceScreen): boolean;
  /** the item screen (`OV7+0x0F1C`) from the smithy: buying (1) or one's own things (2); gives back the member it ends on */
  items(member: number, mode: 1 | 2): number;
  say(what: 'closed' | 'short' | 'blocked' | 'full' | 'empty'): void;
  /** `OV4+0xFE5C` */
  time(minutes: number): void;
  /** `OV4+0xB64A` */
  endEffects(mode: number): void;
  /** `OV4+0x14B04` after signing in at the inn: the program's roster screen */
  signedIn(): void;
}
/** switches the comparison turns off to show it can tell */
export interface ServiceOpts { noExitTime?: boolean; noLevelCost?: boolean; swapBank?: boolean; noTurn?: boolean }

const ESC = 27;
const s16 = (v: number) => (v << 16) >> 16;
const chr = (i: number) => g(CHAR0) + i * CHAR_SIZE;
const u8 = (m: Mem, d: number) => m.r8(g(d));
const size = (m: Mem) => u8(m, -0x1672);
const night = (m: Mem) => u8(m, 0x715e) !== 0;
const minute = (m: Mem) => m.r16(g(-0x131a));
/** the town the temple and tavern tables are indexed by, 1-based */
const town = (m: Mem) => u8(m, 0xdb8);
/** the tavern's tables are indexed by the current map instead */
const here = (m: Mem) => u8(m, -0x1665);
const word = (m: Mem, table: number, i: number) => s16(m.r16(g(table) + 2 * i));

/** `OV5+0x266E`: a closed door puts the party at its place outside, per map and door kind */
function putOut(m: Mem, kind: number) {
  if (kind === 6) { m.w8(g(-0x1667), 9); m.w8(g(-0x1666), 11); return; }
  const at = g(-0x3beb) + kind * 10 + u8(m, -0x1665) * 2;
  m.w8(g(-0x1667), m.r8(at - 2)); m.w8(g(-0x1666), m.r8(at - 1));
}
function closed(m: Mem, h: ServiceHost, kind: number) {
  h.say('closed');
  putOut(m, kind);
  m.w8(g(-0x32d8), u8(m, -0x32d8) ^ 1);
}
/** `OV5+0x26C4`: every way out of a service, entered or not, puts the party outside its door and turns it round */
export function leave(m: Mem, kind: number, o: ServiceOpts = {}) {
  putOut(m, kind);
  if (!o.noTurn) m.w8(g(-0x1668), u8(m, -0x1668) ^ 1);
}
/** the question at the door (`OV5+0x206`) */
function enter(h: ServiceHost, service: ServiceName): boolean {
  for (;;) {
    const k = h.key({ service, stage: 'door', member: 0 });
    if (k === 0 || k === 0x59) return true;
    if (k === 1 || k === ESC || k === 0x4e) return false;
  }
}

function training(m: Mem, h: ServiceHost, o: ServiceOpts) {
  if (night(m)) { closed(m, h, DOOR[6]); return; }
  if (enter(h, 'training')) hall(m, h, o);
  leave(m, DOOR[6], o);
}
function hall(m: Mem, h: ServiceHost, o: ServiceOpts) {
  const trained = new Uint8Array(8);
  // the hall's flags live on the program's stack; levelUp reads them at a5-0x30
  const SCRATCH = 0x7ff00000;
  const flags: Mem = {
    r8: a => (a >= SCRATCH - 0x30 && a < SCRATCH - 0x28 ? trained[a - SCRATCH + 0x30]! : m.r8(a)),
    r16: a => m.r16(a), r32: a => m.r32(a), w16: (a, v) => m.w16(a, v), w32: (a, v) => m.w32(a, v),
    w8: (a, v) => { if (a >= SCRATCH - 0x30 && a < SCRATCH - 0x28) trained[a - SCRATCH + 0x30] = v; else m.w8(a, v); },
  };
  let member = 0, need = 0;
  const look = () => { need = trainEligibility(m, chr(member)).ret; };
  look();
  for (;;) {
    const screen: ServiceScreen = { service: 'training', stage: 'menu', member, info: need === 0 ? { costs: { train: 10 * m.r8(chr(member) + 0x23) ** 2 } } : need === 1 ? { capped: true } : { need } };
    const k = h.key(screen);
    if (k === 0 || k === ESC) return;
    if ((k === 1 || k === 0x54) && need === 0) {
      const r = levelUp(flags, chr(member), member, need, SCRATCH, { noPay: o.noLevelCost, clock: () => h.time(0x5a0), effects: () => h.endEffects(1) });
      for (const [what] of r.calls) if (what === 'short') h.say('short'); else if (what === 'msg') h.say('blocked');
      if (r.stop === 'ok') look();
    } else if (k >= 201 && k <= 208 && k - 201 < size(m)) { member = k - 201; look(); }
  }
}

/** what the temple asks of one member (`OV5+0x174C`'s sums) */
export function templeCosts(m: Mem, c: number): { heal: number; donate: number; curse: number } {
  const t = town(m) - 1, level = charLevel(m, c);
  let heal = 0;
  if (maxHp(m, c) > s16(m.r16(c + 0x126))) heal = level * 10 + word(m, -0x3b2c, t);
  for (let i = 1; i <= 12; i++) if (m.r8(c + 0x113 + i)) heal += level * 10;
  for (const at of [0x120, 0x121]) if (m.r8(c + at)) heal += m.r8(c + at) * 50 + level * 100 + word(m, -0x3b22, t);
  if (m.r8(c + 0x122)) heal += level * 1000 + m.r8(c + 0x122) * 500 + word(m, -0x3b18, t);
  let cursed = 0;
  for (let i = 0; i < 18; i++) cursed |= m.r8(c + 0x90 + i) & 0x40;
  const curse = cursed || m.r8(c + 0x113) ? level * 20 + word(m, -0x3b0e, t) : 0;
  return { heal: heal | 0, donate: word(m, -0x3b04, t), curse };
}

function temple(m: Mem, h: ServiceHost, o: ServiceOpts) {
  let minutes = 0;
  if (enter(h, 'temple')) {
    let member = 0, gifts = 0;
    for (;;) {
      const c = chr(member), cost = templeCosts(m, c);
      const k = h.key({ service: 'temple', stage: 'menu', member, info: { costs: cost } });
      if (k === 0 || k === ESC) break;
      if (k === 1 || k === 0x48) {
        if (!cost.heal) continue;
        if (!pay(m, 0, cost.heal >>> 0, 0).ok) { h.say('short'); continue; }
        for (const at of [0x112, 0x110, 0x10e, 0x10c, 0x10a, 0x108, 0x22, 0x24, 0x21, 0x1f, 0x1d, 0x1b, 0x19, 0x17, 0x15]) m.w8(c + at, 0);
        m.w16(c + 0x126, maxHp(m, c));
        const curse = m.r8(c + 0x113);
        for (let i = 0; i < 16; i++) m.w8(c + 0x113 + i, 0);
        m.w8(c + 0x113, curse);
        minutes += 0x5a0;
      } else if (k === 2 || k === 0x44) {
        if (!cost.donate) continue;
        if (!pay(m, 0, cost.donate >>> 0, 0).ok) { h.say('short'); continue; }
        for (let i = 0; i < size(m); i++) {
          const bit = (town(m) - 1) & 0xffff, at = chr(i) + 0x106 + (bit >> 3);
          m.w8(at, m.r8(at) | (0x80 >> (bit & 7)));
          if ((m.r8(chr(i) + 0x106) & 0xf8) === 0xf8) m.w8(chr(i) + 0x3f, 1);
        }
        gifts = (gifts + 1) % 10;
        if (gifts === u8(m, -0x1327) % 10) for (const at of [0x105, 0x104, 0x103, 0x102]) m.w8(c + at, gifts || 10);
      } else if (k === 3 || k === 0x55) {
        if (!cost.curse) continue;
        if (!pay(m, 0, cost.curse >>> 0, 0).ok) { h.say('short'); continue; }
        m.w8(c + 0x113, 0);
        for (let i = 0; i < 18; i++) if (m.r8(c + 0x90 + i) & 0x40) m.w8(c + 0x90 + i, m.r8(c + 0x90 + i) ^ 0x40);
        minutes += 0x5a0;
      } else if (k >= 201 && k <= 208 && k - 201 < size(m)) { member = k - 201; gifts = 0; }
    }
    if (!o.noExitTime) minutes += 0x5a0;
  }
  h.time(minutes & 0xffff);
  leave(m, DOOR[5], o);
}

/** the pools of one side: party (0) or bank (1) */
const POOL = [[-0x1308, -0x1304], [-0x1310, -0x130c]] as const;

function bankSide(m: Mem, h: ServiceHost, side: 0 | 1, o: ServiceOpts) {
  const screen: ServiceScreen = { service: 'bank', stage: side ? 'withdraw' : 'deposit', member: 0 };
  for (;;) {
    const k = h.key(screen);
    if (k === 2 || k === ESC) return;
    if (k !== 0 && k !== 1 && k !== 0x45 && k !== 0x4f) continue;
    const gems = k === 1 || k === 0x45 ? 1 : 0;
    if (m.r32(g(POOL[side][gems])) === 0) { h.say('empty'); continue; }
    const n = h.amount(screen) >>> 0;
    if (!n) continue;
    if (!pay(m, gems, n, side).ok) { h.say('short'); continue; }
    const to = g(POOL[o.swapBank ? side : 1 - side]![gems]);
    m.w32(to, (m.r32(to) + n) >>> 0);
  }
}

function bank(m: Mem, h: ServiceHost, o: ServiceOpts) {
  if (minute(m) < 0x21c || minute(m) > 0x3fc) { closed(m, h, DOOR[0]); return; }
  if (enter(h, 'bank')) counter(m, h, o);
  leave(m, DOOR[0], o);
}
function counter(m: Mem, h: ServiceHost, o: ServiceOpts) {
  for (;;) {
    const k = h.key({ service: 'bank', stage: 'menu', member: 0 });
    if (k === 2 || k === ESC) break;
    if (k === 0 || k === 0x44) bankSide(m, h, 0, o);
    else if (k === 1 || k === 0x57) bankSide(m, h, 1, o);
  }
  if (!o.noExitTime) h.time(0x3c);
}

function inn(m: Mem, h: ServiceHost, o: ServiceOpts): boolean {
  if (!enter(h, 'inn')) { leave(m, DOOR[3], o); return false; }
  const map = u8(m, -0x1665), at = g(-0x3bc3) + map * 2;
  m.w8(g(-0x1667), m.r8(at - 2)); m.w8(g(-0x1666), m.r8(at - 1));
  m.w8(g(-0x1668), u8(m, -0x1668) ^ 1);
  m.w8(g(-0x1661), map);
  for (let i = 0; i < size(m); i++) m.w16(chr(i) + 0x124, map);
  m.w8(g(-0x1665), 0);
  h.time(0x5a0);
  h.signedIn();
  // with the current map now 0, the way out reads the places before its table: as the program does
  leave(m, DOOR[3], o);
  return true;
}

function tavern(m: Mem, h: ServiceHost, o: ServiceOpts) {
  // the tavern keeps night hours
  if (minute(m) < 0x438 && minute(m) > 0x12c) { closed(m, h, DOOR[4]); return; }
  if (enter(h, 'tavern')) bar(m, h, o);
  leave(m, DOOR[4], o);
}
function bar(m: Mem, h: ServiceHost, o: ServiceOpts) {
  const mode = u8(m, -0x104a);
  m.w8(g(-0x104a), 0x0b);
  h.time(0x78);
  let member = 0, drank = false;
  const screen = (): ServiceScreen => ({ service: 'tavern', stage: 'menu', member });
  const told = (said: NonNullable<ServiceScreen['info']>['said'], string?: number) => h.key({ service: 'tavern', stage: 'text', member, info: { said, ...(string === undefined ? {} : { string }) } });
  for (;;) {
    const k = h.key(screen()), c = chr(member);
    if (k === 0 || k === ESC) break;
    if (k === 1 || k === 0x44) {
      if (castBlocked(m, c).blocked) { h.say('blocked'); continue; }
      if (!pay(m, 0, 1, 0).ok) { h.say('short'); continue; }
      drank = true;
      if (randRange(m, 1, 100) < 26) m.w8(c + 0x11a, m.r8(c + 0x11a) + 1);
      told('good');
    } else if (k === 2 || k === 0x46) {
      if (!h.confirm({ service: 'tavern', stage: 'menu', member })) continue;
      const stock = u8(m, -0x3b42 + here(m) - 1) * size(m) * 3;
      if (m.r16(g(-0x1318)) >= stock) h.say('full');
      else if (pay(m, 0, m.r16(g(-0x3b3c) + 2 * (here(m) - 1)), 0).ok) m.w16(g(-0x1318), stock);
      else h.say('short');
    } else if (k === 3 || k === 0x54) {
      if (castBlocked(m, c).blocked) { h.say('blocked'); continue; }
      if (!drank) { told('drink'); continue; }
      drank = false;
      if (m.r8(c + 0x11a)) { told('drunk'); continue; }
      if (!pay(m, 0, 1, 0).ok) { h.say('short'); continue; }
      // the counter of the tips given out lives in the map's header
      const count = g(-0xde) + ((u8(m, 0xdb9) << 24) >> 24) * 0x340 + 0x310;
      const base = u8(m, -0x3b32 + here(m) - 1), n = m.r8(count) + base;
      m.w8(count, m.r8(count) + 1);
      if (m.r8(count) + base > u8(m, -0x3b32 + here(m)) - 1) m.w8(count, m.r8(count) + 0xff);
      told('tip', n);
    } else if (k === 4 || k === 0x52) {
      told('rumour', u8(m, -0x1327) % 10 + here(m) * 10 - 10);
    } else if (k >= 201 && k <= 208 && k - 201 < size(m)) { member = k - 201; drank = false; }
  }
  m.w8(g(-0x104a), mode);
  if (!o.noExitTime) h.time(0x3c);
}

function smithy(m: Mem, h: ServiceHost, o: ServiceOpts) {
  if (night(m)) { closed(m, h, DOOR[1]); return; }
  if (enter(h, 'smithy')) {
    let member = 0;
    for (;;) {
      const k = h.key({ service: 'smithy', stage: 'menu', member });
      if (k === 0 || k === ESC) break;
      if (k === 2 || k === 0x42) member = h.items(member, 1);
      else if (k === 3 || k === 0x49) member = h.items(member, 2);
      else if (k >= 201 && k <= 208 && k - 201 < size(m)) member = k - 201;
    }
    if (!o.noExitTime) h.time(0x3c);
  }
  leave(m, DOOR[1], o);
}

/** the service of event opcode 0x11; the value is what the event script looks at (the inn: the party signed in) */
export function runService(m: Mem, service: ServiceName, h: ServiceHost, o: ServiceOpts = {}): boolean {
  if (service === 'training') training(m, h, o);
  else if (service === 'temple') temple(m, h, o);
  else if (service === 'bank') bank(m, h, o);
  else if (service === 'smithy') smithy(m, h, o);
  else if (service === 'tavern') tavern(m, h, o);
  else return inn(m, h, o);
  return false;
}
