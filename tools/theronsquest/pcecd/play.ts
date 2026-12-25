/**
 * What a party does in a dungeon: turning, stepping, stairs, pits, teleporters,
 * doors, wall switches and floor plates. Our own code, browser safe, following
 * the program's routines and compared with them by verify-play.ts. The record
 * and event model is Dungeon Master's.
 *
 * Scope: a party carrying nothing except what it takes from a wall with its
 * empty hand, and no creatures. Item sensors on the floor therefore see no
 * item; launchers and champion portraits do nothing, creature generators only
 * switch themselves off, falls and closing doors do no damage. Which objects a
 * wall storage accepts is not known (the object type table is not decoded): the
 * one that came out of it goes back.
 */
import type { QuestMap, Thing } from './dungeon.ts';

export interface Pose {
  map: number;
  x: number;
  y: number;
  /** 0 north, 1 east, 2 south, 3 west. */
  direction: number;
}

export const COMMANDS = { left: 1, right: 2, forward: 3, sidestepRight: 4, back: 5, sidestepLeft: 6 } as const;

const WALL = 0;
const CORRIDOR = 1;
const PIT = 2;
const STAIRS = 3;
const DOOR = 4;
const TELEPORTER = 5;
const FAKEWALL = 6;
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const TEXT = 2;
const SENSOR = 3;
const GROUP = 4;

const SET = 0;
const CLEAR = 1;
const TOGGLE = 2;
const HOLD = 3;

/** The dungeon version the version-checking sensor compares with. */
const VERSION = 20;

export interface Event {
  time: number;
  map: number;
  x: number;
  y: number;
  cell: number;
  effect: number;
  /** Instead of an effect: the generator sensor with this index works again. */
  generator?: number;
  /** A door on its way: the next quarter. */
  moving?: boolean;
}

/** Fields of a sensor record. */
export function sensor(t: Thing) {
  const [w1, w2, w3] = [t.words[0]!, t.words[1]!, t.words[2]!];
  return {
    type: w1 & 0x7f,
    data: w1 >> 7,
    once: (w2 >> 2) & 1,
    effect: (w2 >> 3) & 3,
    revert: (w2 >> 5) & 1,
    audible: (w2 >> 6) & 1,
    value: (w2 >> 7) & 15,
    local: (w2 >> 11) & 1,
    ornament: w2 >> 12,
    localEffect: w3 >> 4,
    targetCell: (w3 >> 4) & 3,
    targetX: (w3 >> 6) & 31,
    targetY: w3 >> 11,
  };
}

export class Play {
  readonly maps: QuestMap[];
  pose: Pose;
  time = 0;
  events: Event[] = [];
  /** The one thing held: taken from a wall, with the sensor's object code. */
  hand: { thing: Thing | undefined; code: number } | undefined;
  /** Index for the next generated group: past any the dungeon stores. */
  private nextGroup = 0x200;
  /** Set when the party changed map and has not yet arrived on its square. */
  private arriving = false;
  /** Things the port met and does not act on, for reports. */
  readonly skipped = new Set<string>();
  private rotation: { effect: number; x: number; y: number; cell: number | undefined } | undefined;

  constructor(maps: readonly QuestMap[], pose: Pose) {
    this.maps = maps.map((m) => ({
      ...m,
      columns: m.columns.map((c) => c.slice()),
      squares: m.squares.map((s) => ({ x: s.x, y: s.y, things: s.things.map((t) => ({ ...t, words: t.words.slice() })) })),
    }));
    this.pose = { ...pose };
  }

  private square(map: number, x: number, y: number): number | undefined {
    return this.maps[map]?.columns[x]?.[y];
  }

  private type(map: number, x: number, y: number): number {
    const v = this.square(map, x, y);
    return v === undefined ? WALL : v >> 5;
  }

  private setSquare(map: number, x: number, y: number, v: number): void {
    this.maps[map]!.columns[x]![y] = v;
  }

  /** The things of a square, without the possessions of groups and chests. */
  private things(map: number, x: number, y: number): Thing[] {
    return this.maps[map]!.squares.find((s) => s.x === x && s.y === y)?.things ?? [];
  }

  /** The map one level up or down that holds the same place, with its coordinates. */
  private otherLevel(map: number, x: number, y: number, down: number): { map: number; x: number; y: number } | undefined {
    const from = this.maps[map]!;
    const gx = from.offsetX + x;
    const gy = from.offsetY + y;
    for (const [n, m] of this.maps.entries()) {
      const [mx, my] = [gx - m.offsetX, gy - m.offsetY];
      if (m.level === from.level + down && mx >= 0 && my >= 0 && mx < m.width && my < m.height) return { map: n, x: mx, y: my };
    }
    return undefined;
  }

  // ---- commands

  /** Arrive on the square the party is on, at the next pass (a new game). */
  arrive(): void {
    this.arriving = true;
  }

  command(n: number): void {
    const { map, x, y, direction } = this.pose;
    const here = this.square(map, x, y)!;
    const onStairs = here >> 5 === STAIRS;
    if (n === COMMANDS.left || n === COMMANDS.right) {
      if (onStairs) return this.takeStairs((here >> 2) & 1);
      this.floorSensors(map, x, y, false, true);
      this.pose.direction = (direction + (n === COMMANDS.right ? 1 : 3)) & 3;
      this.floorSensors(map, x, y, true, true);
      return;
    }
    if (n === COMMANDS.back && onStairs) return this.takeStairs((here >> 2) & 1);
    const way = (direction + n - COMMANDS.forward) & 3;
    const tx = x + DX[way]!;
    const ty = y + DY[way]!;
    const v = this.square(map, tx, ty);
    if (v === undefined) return;
    const t = v >> 5;
    if (t === WALL) return;
    // A creature group stands in the way.
    if (this.things(map, tx, ty).some((o) => o.type === GROUP)) return;
    if (t === DOOR && ![0, 1, 5].includes(v & 7)) return;
    if (t === FAKEWALL && !(v & 5)) return;
    if (t === STAIRS) {
      if (!onStairs) this.floorSensors(map, x, y, false, false);
      this.pose.x = tx;
      this.pose.y = ty;
      return this.takeStairs((v >> 2) & 1);
    }
    this.moveParty(onStairs ? undefined : { map, x, y }, { map, x: tx, y: ty });
  }

  private takeStairs(up: number): void {
    const { map, x, y } = this.pose;
    const to = this.otherLevel(map, x, y, up ? -1 : 1);
    if (!to) return;
    const v = this.square(to.map, to.x, to.y)!;
    let d = v & 8 ? 0 : 1;
    const ahead = this.type(to.map, to.x + DX[d]!, to.y + DY[d]!);
    if (ahead === WALL || ahead === STAIRS) d += 2;
    this.pose = { ...to, direction: d };
    this.arriving = true;
  }

  /** The button of a door square directly ahead. */
  pressDoorButton(): void {
    const { map, x, y, direction } = this.pose;
    const tx = x + DX[direction]!;
    const ty = y + DY[direction]!;
    if (this.type(map, tx, ty) !== DOOR) return;
    const door = this.things(map, tx, ty).find((t) => t.type === 0);
    if (!door || !((door.words[0]! >> 6) & 1)) return;
    this.addEvent({ time: this.time + 1, map, x: tx, y: ty, cell: 0, effect: TOGGLE });
  }

  /** A click on the wall directly ahead, with an empty hand. */
  clickWall(): void {
    const { map, x, y, direction } = this.pose;
    this.wallSensors(map, x + DX[direction]!, y + DY[direction]!, (direction + 2) & 3);
  }

  // ---- moving the party

  private moveParty(from: { map: number; x: number; y: number } | undefined, to: { map: number; x: number; y: number }): void {
    const { at, direction } = this.fall(to, this.pose.direction, false);
    const still = from !== undefined && from.map === at.map && from.x === at.x && from.y === at.y;
    if (still && direction === this.pose.direction) return;
    if (from) this.floorSensors(from.map, from.x, from.y, false, still);
    const changedMap = at.map !== this.pose.map;
    this.pose = { ...at, direction };
    if (changedMap) this.arriving = true;
    else this.floorSensors(at.map, at.x, at.y, true, false);
  }

  /** Where something entering `to` ends up: through open teleporters and pits. */
  private fall(to: { map: number; x: number; y: number }, facing: number, object: boolean) {
    let at = { ...to };
    let direction = facing;
    let turn = 0;
    for (let hop = 0; hop < 100; hop++) {
      const v = this.square(at.map, at.x, at.y)!;
      if (v >> 5 === TELEPORTER && v & 8) {
        const t = this.things(at.map, at.x, at.y).find((o) => o.type === 1);
        if (!t) break;
        const [w0, w1] = [t.words[0]!, t.words[1]!];
        // Scope: 1 takes creatures only; the party needs bit 1.
        const scope = (w0 >> 13) & 3;
        if (object ? scope === 1 : !(scope & 2)) break;
        const dest = { map: w1 >> 8, x: w0 & 31, y: (w0 >> 5) & 31 };
        const rotate = (w0 >> 10) & 3;
        const absolute = (w0 >> 12) & 1;
        direction = absolute ? rotate : (direction + rotate) & 3;
        if (!absolute) turn = (turn + rotate) & 3;
        const self = dest.map === at.map && dest.x === at.x && dest.y === at.y;
        at = dest;
        if (self) break;
        continue;
      }
      if (v >> 5 === PIT && v & 8 && !(v & 1)) {
        const below = this.otherLevel(at.map, at.x, at.y, 1);
        if (!below) break;
        at = below;
        continue;
      }
      break;
    }
    return { at, direction, turn };
  }

  // ---- sensors

  /**
   * The party leaves (`add` false) or enters (`add` true) a floor square;
   * `already` when it was on the square before and stays (a turn). With
   * `object`, a lying thing leaves or arrives instead (it is not in the list).
   */
  private floorSensors(map: number, x: number, y: number, add: boolean, already: boolean, object?: Thing): void {
    const list = this.things(map, x, y);
    const type = this.type(map, x, y);
    const group = list.some((t) => t.type === GROUP);
    const item = list.some((t) => t.type > GROUP && t.type < 14);
    for (const t of list) {
      if (t.type !== SENSOR) continue;
      const s = sensor(t);
      let on = add;
      if (s.type === 0) continue;
      const party = !!object && this.pose.map === map && this.pose.x === x && this.pose.y === y;
      if (s.type === 1) {
        if (already || group || item || party) continue;
      } else if (object) {
        // Item-type plates need the object type table, which is not decoded.
        if (s.type === 4) this.skipped.add('floor sensor 4');
        continue;
      } else if (s.type === 2) {
        if (already || group) continue;
      } else if (s.type === 3) {
        if (s.data === 0) {
          if (already) continue;
        } else on = add && this.pose.direction + 1 === s.data;
      } else if (s.type === 5) {
        if (type !== STAIRS) continue;
      } else if (s.type === 8) {
        on = false; // nothing is carried
      } else if (s.type === 9) {
        if (!add || already) continue;
        on = VERSION >= s.data;
      } else continue;
      const triggered = Number(on) ^ s.revert;
      let effect = s.effect;
      if (effect === HOLD) effect = triggered ? SET : CLEAR;
      else if (!triggered) continue;
      this.trigger(t, map, x, y, effect, undefined);
    }
    this.rotate(map);
  }

  private wallSensors(map: number, x: number, y: number, cell: number): void {
    if (this.type(map, x, y) !== WALL) return;
    const list = this.things(map, x, y);
    let remaining = list.filter((t) => t.type === SENSOR && t.cell === cell).length;
    for (const t of [...list]) {
      if (t.type !== SENSOR || t.cell !== cell) continue;
      remaining--;
      const s = sensor(t);
      let effect = s.effect;
      let skip: boolean;
      const empty = !this.hand;
      let turns = false;
      if (s.type === 1) {
        if (effect === HOLD) continue;
        skip = false;
      } else if (s.type === 2) skip = Number(empty) !== s.revert;
      else if (s.type === 3 || s.type === 4) skip = !s.revert; // the held object's code is not known
      else if (s.type === 11 || s.type === 17) {
        if (remaining) continue;
        skip = !s.revert;
        turns = s.type === 11;
      } else if (s.type === 12) {
        // Hands out a new object.
        if (remaining || !empty) continue;
        this.hand = { thing: undefined, code: s.data };
        skip = false;
        turns = true;
      } else if (s.type === 13) {
        if (this.hand) {
          if (this.hand.code !== s.data) continue;
          if (this.hand.thing) list.push({ ...this.hand.thing, cell });
          this.hand = undefined;
          this.things(map, x, y).splice(0, this.things(map, x, y).length, ...list);
        } else {
          const live = this.things(map, x, y);
          const i = live.findIndex((o) => o.type > GROUP && o.type < 14 && o.cell === cell);
          if (i < 0) continue;
          this.hand = { thing: live.splice(i, 1)[0]!, code: s.data };
        }
        skip = false;
        turns = true;
      } else {
        // 16 swaps items, 127 is a champion.
        if (s.type) this.skipped.add(`wall sensor ${s.type}`);
        continue;
      }
      if (effect === HOLD) {
        effect = skip ? CLEAR : SET;
        skip = false;
      }
      if (skip) continue;
      if (turns) this.rotation = { effect: TOGGLE, x, y, cell };
      this.trigger(t, map, x, y, effect, cell);
    }
    this.rotate(map);
  }

  private trigger(t: Thing, map: number, x: number, y: number, effect: number, cell: number | undefined): void {
    const s = sensor(t);
    if (s.once) t.words[0] = t.words[0]! & ~0x7f;
    if (s.local) {
      if (s.localEffect !== 10) this.rotation = { effect: s.localEffect, x, y, cell };
      return;
    }
    const target = this.type(map, s.targetX, s.targetY);
    this.addEvent({ time: this.time + s.value, map, x: s.targetX, y: s.targetY, cell: target === WALL ? s.targetCell : 0, effect });
  }

  /** Move the first sensor (of the cell, on a wall) behind the last one. */
  private rotate(map: number): void {
    const r = this.rotation;
    this.rotation = undefined;
    if (!r || (r.effect !== CLEAR && r.effect !== TOGGLE)) return;
    const list = this.things(map, r.x, r.y);
    const mine = list.filter((t) => t.type === SENSOR && (r.cell === undefined || t.cell === r.cell));
    if (mine.length < 2) return;
    const first = mine[0]!;
    list.splice(list.indexOf(first), 1);
    list.splice(list.indexOf(mine[mine.length - 1]!) + 1, 0, first);
  }

  // ---- time

  private addEvent(e: Event): void {
    this.events.push(e);
  }

  /** One pass of the game's loop. */
  tick(): void {
    this.land();
    for (let guard = 0; guard < 256; guard++) {
      const i = this.events.findIndex((e) => e.time <= this.time);
      if (i < 0) break;
      const [e] = this.events.splice(i, 1);
      this.process(e!);
      // A teleport to another map by an effect lands within the same pass.
      this.land();
    }
    this.time++;
  }

  /** The destination square's own effects, after a change of map. */
  private land(): void {
    if (!this.arriving) return;
    this.arriving = false;
    this.moveParty(undefined, this.pose);
  }

  private partyOn(e: Event): boolean {
    return this.pose.map === e.map && this.pose.x === e.x && this.pose.y === e.y;
  }

  private process(e: Event): void {
    if (e.generator !== undefined) {
      const t = this.things(e.map, e.x, e.y).find((o) => o.type === SENSOR && o.index === e.generator);
      if (t) t.words[0] = t.words[0]! | 6;
      return;
    }
    const v = this.square(e.map, e.x, e.y);
    if (v === undefined) return;
    switch (v >> 5) {
      case WALL:
        this.wallEvent(e);
        break;
      case CORRIDOR:
        this.textEvent(e);
        break;
      case PIT:
      case TELEPORTER: {
        const open = e.effect === TOGGLE ? (v & 8 ? CLEAR : SET) : e.effect;
        this.setSquare(e.map, e.x, e.y, open === SET ? v | 8 : v & ~8);
        if (open !== SET) break;
        if (this.partyOn(e)) this.moveParty({ map: e.map, x: e.x, y: e.y }, this.pose);
        this.moveThings(e.map, e.x, e.y);
        break;
      }
      case FAKEWALL: {
        const open = e.effect === TOGGLE ? (v & 4 ? CLEAR : SET) : e.effect;
        if (open === SET) this.setSquare(e.map, e.x, e.y, v | 4);
        else if (this.partyOn(e)) this.addEvent({ ...e, effect: CLEAR, time: this.time + 1 });
        else this.setSquare(e.map, e.x, e.y, v & ~4);
        break;
      }
      case DOOR:
        this.doorEvent(e, v);
        break;
    }
  }

  /** What lies on a square whose pit or teleporter opens goes through it. */
  private moveThings(map: number, x: number, y: number): void {
    for (const t of this.things(map, x, y).filter((o) => o.type > GROUP && o.type < 14)) {
      const { at, turn } = this.fall({ map, x, y }, 0, true);
      if (at.map === map && at.x === x && at.y === y) return;
      const from = this.things(map, x, y);
      if (!from.includes(t)) continue;
      from.splice(from.indexOf(t), 1);
      // Bit 4 of a square says that something is there.
      if (!from.length) this.setSquare(map, x, y, this.square(map, x, y)! & ~0x10);
      this.floorSensors(map, x, y, false, false, t);
      const moved = { ...t, cell: (t.cell + turn) & 3 };
      this.floorSensors(at.map, at.x, at.y, true, false, moved);
      let square = this.maps[at.map]!.squares.find((s) => s.x === at.x && s.y === at.y);
      if (!square) this.maps[at.map]!.squares.push((square = { x: at.x, y: at.y, things: [] }));
      square.things.push(moved);
      this.setSquare(at.map, at.x, at.y, this.square(at.map, at.x, at.y)! | 0x10);
    }
  }

  /** A door moves one quarter a pass until it is open or closed. */
  private doorEvent(e: Event, v: number): void {
    const state = v & 7;
    if (state === 5) return;
    let effect = e.effect;
    // A new order replaces the movement under way; a toggle then reverses it.
    let was: number | undefined;
    if (!e.moving) {
      const under = (o: Event): boolean => !!o.moving && o.map === e.map && o.x === e.x && o.y === e.y;
      was = this.events.find(under)?.effect;
      this.events = this.events.filter((o) => !under(o));
    }
    if (effect === TOGGLE) effect = was !== undefined ? was ^ 1 : state === 0 ? CLEAR : SET;
    let next = effect === SET ? state - 1 : state + 1;
    if (effect === CLEAR && this.partyOn(e)) next = state > 0 ? state - 1 : 0;
    if (next < 0 || next > 4) return;
    this.setSquare(e.map, e.x, e.y, (v & ~7) | next);
    if (next !== (effect === SET ? 0 : 4)) this.addEvent({ ...e, effect, moving: true, time: this.time + 1 });
  }

  /**
   * A new creature group on a free square. Its kind and number are the
   * sensor's; where each stands, facing and health are drawn by lot in the
   * program and are fixed values here. A number drawn by lot (value bit 3) is
   * taken as the middle of its range.
   */
  private generate(e: Event, kind: number, value: number): void {
    const list = this.things(e.map, e.x, e.y);
    if (list.some((t) => t.type === GROUP) || this.partyOn(e)) return;
    const count = Math.max(0, value & 8 ? (value & 7) >> 1 : value - 1) & 3;
    const cells = count ? 0xe4 : 0xff;
    let square = this.maps[e.map]!.squares.find((s) => s.x === e.x && s.y === e.y);
    if (!square) this.maps[e.map]!.squares.push((square = { x: e.x, y: e.y, things: [] }));
    const index = this.nextGroup++;
    square.things.push({ type: GROUP, index, cell: 0, next: 0xfffe, words: [0xfffe, kind | (cells << 8), 0, 0, 0, 0, count << 5] });
    this.setSquare(e.map, e.x, e.y, this.square(e.map, e.x, e.y)! | 0x10);
  }

  /**
   * A projectile launcher. Kinds 14 and 15 throw one or two of the things lying
   * on their own wall square; the others make what they throw. The flight,
   * what it hits and where it comes down are not ported.
   */
  private launch(t: Thing, e: Event): void {
    const s = sensor(t);
    this.skipped.add('projectile');
    if (s.type === 14 || s.type === 15) {
      const list = this.things(e.map, e.x, e.y);
      for (let n = s.type === 15 ? 2 : 1; n > 0; n--) {
        const i = list.findIndex((o) => o.type > GROUP && o.type < 14 && (o.cell === e.cell || o.cell === ((e.cell + 1) & 3)));
        if (i < 0) return;
        list.splice(i, 1);
      }
    }
    if (s.once) t.words[0] = s.data << 7;
  }

  private textEvent(e: Event): void {
    for (const t of this.things(e.map, e.x, e.y)) {
      if (t.type === SENSOR) {
        const s = sensor(t);
        // A creature generator. It switches off, for good when used once, or
        // for the time it names.
        if (s.type === 6) this.generate(e, s.data, s.value);
        const ticks = s.localEffect >> 4;
        if (s.type === 6 && (s.once || ticks)) {
          t.words[0] = s.data << 7;
          if (!s.once) this.addEvent({ ...e, time: this.time + (ticks < 127 ? ticks : (ticks - 126) << 6), generator: t.index });
        }
      }
      if (t.type !== TEXT) continue;
      const shown = t.words[0]! & 1;
      const on = e.effect === TOGGLE ? shown ^ 1 : e.effect === SET ? 1 : 0;
      t.words[0] = (t.words[0]! & ~1) | on;
    }
  }

  private wallEvent(e: Event): void {
    for (const t of this.things(e.map, e.x, e.y)) {
      if (t.type === TEXT && t.cell === e.cell) {
        const shown = t.words[0]! & 1;
        const on = e.effect === TOGGLE ? shown ^ 1 : e.effect === SET ? 1 : 0;
        t.words[0] = (t.words[0]! & ~1) | on;
      }
      if (t.type !== SENSOR) continue;
      const s = sensor(t);
      let data = s.data;
      let fire: boolean;
      if (s.type === 6) {
        // countdown
        if (!data) continue;
        if (e.effect === SET) data = Math.min(511, data + 1);
        else data--;
        fire = data === 0;
      } else if (s.type === 5) {
        // and / or gate: four wanted bits (4-7) against four current bits (0-3)
        if (t.cell !== e.cell && s.type !== 5) continue;
        const bit = 1 << e.cell;
        if (e.effect === TOGGLE) data ^= bit;
        else if (e.effect === CLEAR) data &= ~bit;
        else data |= bit;
        fire = (data & 15) === ((data >> 4) & 15);
      } else if ([7, 8, 9, 10, 14, 15].includes(s.type)) {
        this.launch(t, e);
        continue;
      } else {
        if (s.type) this.skipped.add(`wall event sensor ${s.type}`);
        continue;
      }
      t.words[0] = s.type | (data << 7);
      if (s.effect === HOLD) this.trigger(t, e.map, e.x, e.y, fire !== !!s.revert ? SET : CLEAR, t.cell);
      else if (s.type === 6 ? fire : fire !== !!s.revert) this.trigger(t, e.map, e.x, e.y, s.effect, t.cell);
      this.rotate(e.map);
    }
  }
}
