/**
 * What a party does in a dungeon: turning, stepping, stairs, pits, teleporters,
 * doors, wall switches and floor plates. Our own code, browser safe, following
 * the program's routines and compared with them by verify-play.ts. The record
 * and event model is Dungeon Master's.
 *
 * Scope: one party with its leader's hand and no creatures: things are taken
 * from and put on the floor and into alcoves, and walls, keyholes and floor
 * plates react to what is held or put down. Not ported: the champions' own
 * carried things, champion mirrors, throwing, what launchers throw, creature
 * generators beyond making a group, damage from falls and closing doors.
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

/** Weapons to junk: what a hand can hold. */
const carried = (t: Thing): boolean => t.type > GROUP && t.type < 11;

export type Place = 0 | 1 | 2 | 3 | 'alcove';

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

/** Everything that changes in play, as plain data. */
export interface PlayState {
  maps: QuestMap[];
  pose: Pose;
  time: number;
  events: Event[];
  hand: Thing | undefined;
  nextGroup: number;
  nextItem: number;
  arriving: boolean;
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

const reference = (t: Thing): number => (t.cell << 14) | (t.type << 10) | t.index;

/** The things a square's list reaches by its `next` words, in order. */
export function ownChain(things: readonly Thing[]): Thing[] {
  const out: Thing[] = [];
  for (let t: Thing | undefined = things[0]; t && out.length < things.length; ) {
    out.push(t);
    const want: number = t.next;
    t = things.find((o) => reference(o) === want);
  }
  return out;
}

/** Rewrite the `next` words after a list changed: the view follows them. */
function relink(list: Thing[]): void {
  list.forEach((t, i) => {
    const next = list[i + 1];
    t.next = next ? reference(next) : 0xfffe;
  });
}

export class Play {
  readonly maps: QuestMap[];
  pose: Pose;
  time = 0;
  events: Event[] = [];
  /** The one thing the leader holds. */
  hand: Thing | undefined;
  /** What kind of object a thing is; without it, object sensors never match. */
  private readonly typeOf: (t: Thing) => number;
  /** Index for the next thing a wall hands out: past any the dungeon stores. */
  private nextItem = 0x300;
  /** Index for the next generated group: past any the dungeon stores. */
  private nextGroup = 0x200;
  /** Set when the party changed map and has not yet arrived on its square. */
  private arriving = false;
  /** Things the port met and does not act on, for reports. */
  readonly skipped = new Set<string>();
  private rotation: { effect: number; x: number; y: number; cell: number | undefined } | undefined;

  constructor(maps: readonly QuestMap[], pose: Pose, typeOf: (t: Thing) => number = () => -1) {
    this.typeOf = typeOf;
    this.maps = maps.map((m) => ({
      ...m,
      columns: m.columns.map((c) => c.slice()),
      // Only each square's own chain: what a chest or group holds is left out.
      squares: m.squares.map((s) => ({ x: s.x, y: s.y, things: ownChain(s.things).map((t) => ({ ...t, words: t.words.slice() })) })),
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

  /** A copy of the game as it is, for saving. */
  snapshot(): PlayState {
    const { maps, pose, time, events, hand, nextGroup, nextItem, arriving } = this;
    return structuredClone({ maps, pose, time, events, hand, nextGroup, nextItem, arriving });
  }

  static restore(state: PlayState, typeOf?: (t: Thing) => number): Play {
    const play = new Play(state.maps, state.pose, typeOf);
    const copy = structuredClone(state);
    play.time = copy.time;
    play.events = copy.events;
    play.hand = copy.hand;
    play.nextGroup = copy.nextGroup;
    play.arriving = copy.arriving;
    play.nextItem = copy.nextItem;
    return play;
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
    this.pose = { ...to, direction: this.stairsExit(to) };
    this.arriving = true;
  }

  /** The way one leaves the stairs at a square. */
  private stairsExit(at: { map: number; x: number; y: number }): number {
    const d = this.square(at.map, at.x, at.y)! & 8 ? 0 : 1;
    const ahead = this.type(at.map, at.x + DX[d]!, at.y + DY[d]!);
    return ahead === WALL || ahead === STAIRS ? d + 2 : d;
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

  // ---- the leader's hand

  /**
   * One of the places a thing can lie: 0 and 1 the near corners of the party's
   * square, 2 and 3 the far corners of the square ahead, 'alcove' the alcove
   * in the wall ahead.
   */
  private spot(place: Place): { map: number; x: number; y: number; cell: number } | undefined {
    const { map, x, y, direction } = this.pose;
    const ahead = place === 'alcove' || place >= 2;
    const at = ahead ? { map, x: x + DX[direction]!, y: y + DY[direction]! } : { map, x, y };
    const type = this.square(at.map, at.x, at.y);
    if (type === undefined) return;
    // The click handler offers the far places only when no wall is ahead.
    if (place === 'alcove' ? type >> 5 !== WALL : ahead && type >> 5 === WALL) return;
    return { ...at, cell: (direction + (place === 'alcove' ? 2 : place)) & 3 };
  }

  /** The thing on top at a place, which an empty hand takes. */
  top(place: Place): Thing | undefined {
    const at = this.spot(place);
    return at && this.things(at.map, at.x, at.y).findLast((t) => carried(t) && t.cell === at.cell);
  }

  pickUp(place: Place): void {
    const at = this.spot(place);
    const thing = this.top(place);
    // Creatures on a square keep what lies there (not compared with the game).
    if (!at || !thing || this.hand || this.things(at.map, at.x, at.y).some((t) => t.type === GROUP)) return;
    this.hand = this.unlink(at.map, at.x, at.y, thing);
  }

  putDown(place: Place): void {
    const at = this.spot(place);
    if (!at || !this.hand) return;
    const thing = { ...this.hand, cell: at.cell };
    this.hand = undefined;
    this.drop(at, thing);
  }

  /** Take a thing off a square, telling its floor sensors. */
  private unlink(map: number, x: number, y: number, thing: Thing): Thing {
    const list = this.things(map, x, y);
    list.splice(list.indexOf(thing), 1);
    relink(list);
    // Bit 4 of a square says that something is there.
    if (!list.length) this.setSquare(map, x, y, this.square(map, x, y)! & ~0x10);
    this.floorSensors(map, x, y, false, false, thing);
    return thing;
  }

  /** Let a thing go on a square: through teleporters and pits, onto the sensors. */
  private drop(to: { map: number; x: number; y: number }, thing: Thing): void {
    const wall = this.type(to.map, to.x, to.y) === WALL;
    const at = wall ? to : this.fall(to, 0, true).at;
    const moved = { ...thing };
    this.floorSensors(at.map, at.x, at.y, true, false, moved);
    this.link(at.map, at.x, at.y, moved);
  }

  private link(map: number, x: number, y: number, thing: Thing): void {
    let square = this.maps[map]!.squares.find((s) => s.x === x && s.y === y);
    if (!square) this.maps[map]!.squares.push((square = { x, y, things: [] }));
    square.things.push(thing);
    relink(square.things);
    this.setSquare(map, x, y, this.square(map, x, y)! | 0x10);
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
      // A thing put on stairs leaves them the way one walks off them; stairs
      // going down take it to the level below first.
      if (object && v >> 5 === STAIRS) {
        const from = v & 4 ? at : this.otherLevel(at.map, at.x, at.y, 1);
        if (from) {
          const way = this.stairsExit(from);
          at = { map: from.map, x: from.x + DX[way]!, y: from.y + DY[way]! };
          continue;
        }
      }
      break;
    }
    // A thing keeps its corner; only the party's facing turns.
    return { at, direction };
  }

  // ---- sensors

  /**
   * The party leaves (`add` false) or enters (`add` true) a floor square;
   * `already` when it was on the square before and stays (a turn). With
   * `object`, a lying thing leaves or arrives instead (it is not in the list).
   */
  private floorSensors(map: number, x: number, y: number, add: boolean, already: boolean, object?: Thing): void {
    const type = this.type(map, x, y);
    if (type === WALL) {
      if (object) this.alcoveSensors(map, x, y, add, object);
      return;
    }
    const list = this.things(map, x, y);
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
        // A plate for one kind of object; a second of that kind changes nothing.
        const kind = this.typeOf(object);
        if (s.type !== 4 || s.data !== kind || list.some((o) => carried(o) && this.typeOf(o) === kind)) continue;
      } else if (s.type === 2) {
        if (already || group) continue;
      } else if (s.type === 3) {
        if (s.data === 0) {
          if (already) continue;
        } else on = add && this.pose.direction + 1 === s.data;
      } else if (s.type === 5) {
        if (type !== STAIRS) continue;
      } else if (s.type === 4) {
        continue;
      } else if (s.type === 8) {
        on = add && !!this.hand && this.typeOf(this.hand) === s.data;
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

  /**
   * A thing put into or taken from an alcove. The sensor types mean something
   * else than on a floor: 1 any object, 2 one kind, 3 any other kind.
   */
  private alcoveSensors(map: number, x: number, y: number, add: boolean, object: Thing): void {
    const kind = this.typeOf(object);
    const list = this.things(map, x, y);
    const there = list.filter((t) => t.type > GROUP && t.cell === object.cell);
    const another = there.some((o) => this.typeOf(o) === kind);
    // Once one sensor has fired the program has forgotten which face this is,
    // and reads the rest as floor sensors, of any face.
    let forgotten = false;
    for (const t of list) {
      if (t.type !== SENSOR || (!forgotten && t.cell !== object.cell)) continue;
      const s = sensor(t);
      if (s.type === 1) {
        if (there.length) continue;
      } else if (forgotten ? s.type === 4 : s.type === 2) {
        if (s.data !== kind || another) continue;
      } else if (!forgotten && s.type === 3) {
        if (s.data === kind || there.some((o) => this.typeOf(o) !== kind)) continue;
      } else continue;
      const triggered = Number(add) ^ s.revert;
      let effect = s.effect;
      if (effect === HOLD) effect = triggered ? SET : CLEAR;
      else if (!triggered) continue;
      this.trigger(t, map, x, y, effect, undefined);
      forgotten = true;
    }
    this.rotate(map);
  }

  /** A click on a wall face, with whatever the leader holds. */
  private wallSensors(map: number, x: number, y: number, cell: number): void {
    if (this.type(map, x, y) !== WALL) return;
    const list = [...this.things(map, x, y)];
    let remaining = list.filter((t) => t.type === SENSOR && t.cell === cell).length;
    for (const t of list) {
      if (t.type !== SENSOR || t.cell !== cell) continue;
      remaining--;
      const s = sensor(t);
      if (!s.type) continue;
      const empty = !this.hand;
      const held = this.hand ? this.typeOf(this.hand) : -1;
      // Whether the sensor's test fails; a held effect turns that into set or clear.
      let skip = false;
      let turns = false;
      if (s.type === 1) {
        if (s.effect === HOLD) continue;
      } else if (s.type === 2) skip = Number(empty) !== s.revert;
      else if (s.type === 3 || s.type === 4) skip = Number(held === s.data) === s.revert;
      else if (s.type === 11 || s.type === 17) {
        if (remaining) continue;
        skip = Number(held === s.data) === s.revert;
        if (!skip) {
          const live = this.things(map, x, y);
          // Type 17 takes its sensor away, unless it heads the list.
          if (s.type === 17 && live.indexOf(t) > 0) {
            live.splice(live.indexOf(t), 1);
            relink(live);
          }
          turns = s.type === 11;
        }
      } else if (s.type === 12) {
        // Hands out a new object.
        if (remaining) continue;
        skip = !empty;
        turns = !skip;
      } else if (s.type === 13) {
        // A store for one object of one kind: a torch holder, a lock that keeps.
        const stored = this.things(map, x, y).find((o) => carried(o) && o.cell === cell && this.typeOf(o) === s.data);
        if (empty) {
          if (!stored) continue;
          this.hand = this.unlink(map, x, y, stored);
          skip = s.effect === HOLD;
        } else {
          if (held !== s.data || stored) continue;
          const thing = { ...this.hand!, cell };
          this.hand = undefined;
          this.link(map, x, y, thing);
        }
        turns = true;
      } else if (s.type === 16) {
        // Exchanges the object lying there for the held one of the wanted kind.
        if (remaining) continue;
        const there = this.things(map, x, y).find(carried);
        if (!there || held !== s.data) continue;
        const given = { ...this.hand!, cell };
        this.hand = this.unlink(map, x, y, there);
        this.link(map, x, y, given);
      } else {
        // 127 is a champion's mirror.
        this.skipped.add(`wall sensor ${s.type}`);
        continue;
      }
      let effect = s.effect;
      if (effect === HOLD) {
        effect = skip ? CLEAR : SET;
        skip = false;
      }
      if (turns) this.rotation = { effect: TOGGLE, x, y, cell };
      if (skip) continue;
      // Keys and coins that are used up, and the object a wall hands out.
      if (this.hand && (s.type === 4 || s.type === 11 || s.type === 17)) this.hand = undefined;
      else if (!this.hand && s.type === 12) this.hand = this.made(s.data);
      this.trigger(t, map, x, y, effect, cell);
    }
    this.rotate(map);
  }

  /** The object a wall makes for a kind number, as the program chooses it. */
  private made(kind: number): Thing | undefined {
    // [thing type, number within it]; torches stand for all their charge states.
    const torch = kind >= 4 && kind < 8;
    const choice: Record<number, [number, number]> = {
      4: [5, 2], 16: [5, 8], 23: [5, 28], 24: [5, 30], 25: [5, 32], 57: [10, 25], 250: [5, 27],
    };
    const pick = choice[torch ? 4 : kind];
    if (!pick) return undefined;
    const [type, number] = pick;
    // A new torch is fully charged.
    return { type, index: this.nextItem++, cell: 0, next: 0xfffe, words: [number | (torch ? 0x3c00 : 0)] };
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
    relink(list);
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
      const { at } = this.fall({ map, x, y }, 0, true);
      if (at.map === map && at.x === x && at.y === y) return;
      if (!this.things(map, x, y).includes(t)) continue;
      this.drop({ map, x, y }, this.unlink(map, x, y, t));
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
    relink(square.things);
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
        relink(list);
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
