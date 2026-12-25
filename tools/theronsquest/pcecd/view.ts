/**
 * The first-person view, composed from the pieces the program's own view code
 * draws, in its order: ceiling and floor, walls, wall ornaments, alcoves and
 * mirrors, writing further off and at an angle, doors with their ornament and
 * button, stairs, pits, ceiling pits, floor ornaments, things lying on the
 * floor or in alcoves, creatures, and the teleporter field. Not ported: the
 * letters of the writing straight ahead (the text is left undecoded),
 * projectiles and explosions.
 *
 * The draw calls of the program carry their operands in its code. They are read
 * from the user's program block at the addresses the code has them, so no piece
 * address is written here. Browser-safe.
 */
import { draw, drawSprite, fieldPaint, WINDOW_HEIGHT, WINDOW_WIDTH, type Box, type Clip, type Paint, type Placement } from './blit.ts';
import { readPiece, readSprite, type Piece } from './pieces.ts';
import type { Quest, QuestMap, Thing } from './dungeon.ts';

const BANK = 0x2000;
/** The view code is bank 8, at $A000; its tables are in the two data banks. */
const CODE = 8 * BANK - 0xa000;
const DATA_A = 12 * BANK - 0x6000;

/** Ways of the four facings: x and y of one step. */
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const IDENTITY = new Uint8Array(16).map((_, i) => i);
const WALL = 0x00;
const FLOOR = 0x20;
const PIT = 0x40;
const DOOR_SIDE = 0xf0;
const DOOR_FRONT = 0xf1;
const STAIRS_SIDE = 0xf2;
const STAIRS_FRONT = 0xf3;
const TELEPORTER = 0xa0;

export interface ViewPose {
  map: number;
  x: number;
  y: number;
  direction: number;
}

/** What one square looks like from here. */
interface Aspect {
  element: number;
  attributes: number;
  /** Ordinal of the floor ornament. */
  floor: number;
  /** Ordinals of the ornaments on the right, front and left wall faces. */
  walls: [number, number, number];
  /** One more than the portrait number of a mirror on the wall, or 0. */
  portrait: number;
  /** The square's things, empty when the program does not look at them. */
  things: Thing[];
  doorState: number;
  door: Thing | null;
}

/** A creature group as the program's active group record holds it. */
export interface CreatureState {
  /** Two bits of position per creature, or 255 for one in the middle. */
  cells: number;
  /** Two bits of facing per creature. */
  directions: number;
  /** The record from byte 12 on, indexed from there: one pose byte per creature. */
  aspect: (i: number) => number;
}

/** A group as it stands in the dungeon data, facing one way, in its plain pose. */
export function restingCreatures(t: Thing): CreatureState {
  return { cells: t.words[1]! >> 8, directions: ((t.words[6]! >> 8) & 3) * 0x55, aspect: () => 0 };
}

export interface ViewResult {
  pixels: Uint8Array;
  /** Draw calls the program would make that are not ported. */
  missing: Set<string>;
  /** Teleporter fields drawn. */
  fields: number;
  /**
   * The window box a click must fall in to reach the wall or door button
   * straight ahead: the ornament, alcove or button drawn there.
   */
  zone: Box | undefined;
  /** What stands straight ahead is an alcove: a click there is for things, not a switch. */
  alcove: boolean;
  /** By place: 0 and 1 own square, 2 and 3 the square ahead, 4 the alcove. */
  things: (ThingZone | undefined)[];
}

/** A place where a lying thing can be clicked, and the thing a click takes. */
export interface ThingZone {
  box: Box;
  thing: Thing;
}

export type DrawLog = (bank: number, address: number, at: Placement, clip: Clip) => void;

export class ViewRenderer {
  private readonly block: Uint8Array;
  private readonly quest: Pick<Quest, 'maps'>;
  private readonly pieces = new Map<number, Piece>();
  log: DrawLog | null = null;
  /** How each group stands; the dungeon data alone says where and what. */
  creatures: (t: Thing) => CreatureState = restingCreatures;
  /** Creatures drawn in the last frame. */
  drawnCreatures = 0;
  /** The field's animation counter; it carries from one field to the next. */
  phase = 0;
  /** A null control for the checks: walls take the other of their two forms. */
  mirrored = false;
  private fields = 0;
  private zone: Box | undefined;
  private alcove = false;
  private thingZones: (ThingZone | undefined)[] = [];
  /** Where the last draw call landed. */
  private box: Box | undefined;
  /**
   * The sprite drawer's shade variable and the colour table it last built. A
   * full-size wall ornament does not set the variable, and the program ends each
   * frame with 255, which builds no table: the last one stays in use, from the
   * previous frame if need be.
   */
  private shade = 0xff;
  private table: Uint8Array | null = null;

  private window = new Uint8Array(WINDOW_WIDTH * WINDOW_HEIGHT);
  private missing = new Set<string>();
  private parity = 0;
  private map!: QuestMap;
  private mapIndex = 0;
  private pose!: ViewPose;
  private clip: Clip = { left: 0, right: WINDOW_WIDTH - 1, top: 0, trimColumns: 0, trimRows: 0, maxRows: 255 };

  constructor(block: Uint8Array, quest: Pick<Quest, 'maps'>) {
    this.block = block;
    this.quest = quest;
  }

  private code(address: number): number {
    return this.block[CODE + address]!;
  }

  private data(address: number): number {
    return this.block[DATA_A + address]!;
  }

  private word(address: number): number {
    return this.data(address) | (this.data(address + 1) << 8);
  }

  /** The table address the view code's instruction at `site` names. */
  private operandOf(site: number): number {
    return this.code(site + 1) | (this.code(site + 2) << 8);
  }

  /** A byte of the fixed bank, at $4000. */
  private fixed(address: number): number {
    return this.block[address - 0x4000]!;
  }

  private fixedWord(address: number): number {
    return this.fixed(address) | (this.fixed(address + 1) << 8);
  }

  private piece(bank: number, address: number): Piece {
    const key = bank * 0x10000 + address;
    let p = this.pieces.get(key);
    if (!p) this.pieces.set(key, (p = readPiece(this.block, bank, address)));
    return p;
  }

  /** The draw call at `site`; `patch` is what the program writes into it first. */
  private draw(site: number, patch: readonly number[] = [], paint?: Paint): void {
    const at = site + 3;
    const byte = (i: number): number => patch[i] ?? this.code(at + i);
    let y = 0;
    let address = byte(0) | (byte(1) << 8);
    let bank = byte(2);
    const flags = byte(3);
    y = 4;
    let flip = false;
    if (flags & 0x80) {
      flip = !!(flags & 2 ? flags & 1 : flags & 1 ? this.parity : this.parity ^ 1);
    } else if (flags === this.parity) {
      y += 3;
    } else {
      flip = true;
      address = byte(4) | (byte(5) << 8);
      bank = byte(6);
      y += 3;
    }
    const placement: Placement = { flip, dx: 0, dy: 0 };
    if (flags & 8) {
      placement.clip = { skip: byte(y), columns: byte(y + 1) };
      y += 2;
    }
    if (flags & 0x20) {
      placement.dx = (byte(y) << 24) >> 24;
      if (!(flags & 4)) placement.dy = (byte(y + 1) << 24) >> 24;
      if (flags & 0x10) placement.dx *= 8;
    }
    this.log?.(bank, address, placement, this.clip);
    // A table with no entry can name a bank outside the program: nothing shows.
    if (bank >= 32) {
      this.resetTrim();
      return;
    }
    this.box = draw(this.window, this.piece(bank, address), placement, this.clip, paint);
    this.resetTrim();
  }

  /**
   * A call of the scaled drawer. `level` picks the scale (0: full size) and
   * `shade` the colour table, both as the program's variables hold them.
   */
  private sprite(site: number, patch: readonly number[], level: number, shade: number): void {
    const at = site + 3;
    const byte = (i: number): number => patch[i] ?? this.code(at + i);
    const flags = byte(3);
    let y = 4;
    let address = byte(0) | (byte(1) << 8);
    let bank = byte(2);
    let flip = false;
    if (flags & 0x80) {
      flip = !!(flags & 2 ? flags & 1 : flags & 1 ? this.parity : this.parity ^ 1);
    } else if (flags === this.parity) {
      y += 3;
    } else {
      flip = true;
      address = byte(4) | (byte(5) << 8);
      bank = byte(6);
      y += 3;
    }
    if (flags & 8) y += 2;
    const placement: Placement = { flip, dx: 0, dy: 0 };
    let bottom: number | undefined;
    if (flags & 0x20) {
      placement.dx = (byte(y) << 24) >> 24;
      if (flags & 4) bottom = byte(y + 1);
      else placement.dy = (byte(y + 1) << 24) >> 24;
      if (flags & 0x10) placement.dx *= 8;
    }
    const tables = BANK - 0xc000;
    const operand = (a: number): number => this.block[tables + a + 1]! | (this.block[tables + a + 2]! << 8);
    const scale = level ? this.block[tables + operand(0xce2f) + this.block[tables + operand(0xce2b) + level]!]! : 32;
    this.shade = shade;
    if (!(shade & 0x80) || !this.table) {
      const from = tables + operand(0xcfe2) + (shade & 0x80 ? 0 : shade);
      this.table = this.block.subarray(from, from + 16);
    }
    this.box = drawSprite(this.window, readSprite(this.block, bank, address), placement, this.clip, {
      scale,
      shade: level ? this.table : IDENTITY,
      ...(bottom === undefined ? {} : { bottom }),
    });
    this.resetTrim();
  }

  /** A wall ornament, or an alcove: true when things stand in it. */
  private ornament(ordinal: number, cell: number, portrait: number): boolean {
    if (!ordinal) return false;
    if (ordinal === 0xfa) {
      this.inscription(cell);
      return false;
    }
    const list = this.word(this.operandOf(0xaec7) + 2 * this.mapIndex);
    const i = (ordinal - 1) * 2;
    const graphic = this.data(list + i);
    const kind = this.data(list + i + 1);
    const x = ((((kind & 0x3f) + 2) * 2 + this.data(this.operandOf(0xad3d) + cell)) & 0xff) >>> 0;
    const n = (cell + graphic) & 0xff;
    const level = this.data(this.operandOf(0xaf07) + cell);
    this.sprite(
      0xaf40,
      [
        this.data(this.operandOf(0xaeed) + x),
        this.data(this.operandOf(0xaef3) + x),
        this.data(this.operandOf(0xaef9) + x),
        this.data(this.operandOf(0xaf01) + cell),
        this.data(this.operandOf(0xaf13) + n),
        this.data(this.operandOf(0xaf19) + n),
      ],
      level,
      level ? (level === 0x15 ? 0x10 : 0x20) : this.shade,
    );
    if (cell === 12) {
      this.zone = this.box;
      this.alcove = !!(kind & 0x80);
    }
    // The mirror straight ahead shows its portrait.
    if (cell === 12 && portrait) {
      const p = this.tables(this.code(0xaf76), this.operandOf(0xaf7b) + portrait - 1);
      this.draw(0xaf91, [this.tables(this.code(0xaf76), this.operandOf(0xaf7f) + p), this.tables(this.code(0xaf76), this.operandOf(0xaf85) + p), this.tables(this.code(0xaf76), this.operandOf(0xaf8b) + p)]);
    }
    return !!(kind & 0x80);
  }

  /** The things of one square, in the order of its own chain. */
  private chain(x: number, y: number): Thing[] {
    const all = this.things(x, y);
    const out: Thing[] = [];
    let t: Thing | undefined = all[0];
    while (t && out.length < all.length) {
      out.push(t);
      const want: number = t.next;
      t = all.find((o) => ((o.cell << 14) | (o.type << 10) | o.index) === want);
    }
    return out;
  }

  /** The picture number of a thing lying down, or null for one not shown. */
  private graphic(t: Thing): number | null {
    const byte = (n: number): number => (t.words[(n - 2) >> 1]! >> (8 * (n & 1))) & 0xff;
    switch (t.type) {
      case 5:
        return (byte(2) & 0x7f) + 0x17;
      case 6:
        return (byte(2) & 0x7f) + 0x45;
      case 7:
        return 0;
      case 8:
        return (byte(3) & 0x7f) + 2;
      case 9:
        return ((byte(4) >> 1) & 3) + 1;
      case 10:
        return (byte(2) & 0x7f) + 0x7f;
      default:
        return null;
    }
  }

  /**
   * A byte of a table bank. The second table bank is bank 13 or 14 as the
   * dungeon's program has it, so each user takes the number from the code.
   */
  private tables(bank: number, address: number): number {
    return this.block[bank * BANK - 0x6000 + address]!;
  }

  /**
   * The things lying in the square at view cell `cell`. `order` lists the
   * places to draw, a nibble each, lowest first; none means an alcove.
   */
  private lying(a: Aspect, order: number, cell: number): void {
    const list = a.things.filter((t) => t.type >= 4);
    if (!list.length) return;
    let h = order;
    let pile = 0;
    let used = 0;
    // Beside a door the order starts with a marker: the pass behind the leaf or
    // the one before it.
    let pass = 0;
    if (h & 8) {
      pass = (h & 1) + 1;
      h >>= 4;
    }
    const alcove = h === 0;
    const facing = this.pose.direction;
    let group: Thing | undefined;
    const drawn = { group: false };
    for (;;) {
      let place: number;
      let spot: number;
      if (alcove) {
        place = 4;
        spot = (facing + 2) & 3;
        pile = 2;
      } else {
        place = (h & 15) - 1;
        h >>= 4;
        used++;
        spot = (facing + place) & 3;
        pile = 0;
      }
      pile += (spot & 1) * 8;
      for (const t of list) {
        if (t.type === 4) group = t;
        if (cell >= 10 || t.type >= 14 || t.cell !== spot) continue;
        const graphic = this.graphic(t);
        if (graphic === null) continue;
        this.box = undefined;
        pile = this.item(graphic, cell, place, pile);
        // Only the middle column, and of the square ahead only its near places.
        if (this.box && cell % 3 === 0 && (cell === 9 || (cell >= 6 && place >= 2))) this.clickable(place, this.box, t);
      }
      // No later place of this square is behind the middle of it.
      const last = (place < 2 || used === 1) && (!h || (h & 15) >= 3);
      if (group && !drawn.group) drawn.group = this.group(group, cell, place, spot, h, pass, last);
      if (!h || used > 4) return;
    }
  }

  /**
   * The creatures of a group that belong to the place just drawn. True when the
   * whole group is done for this square.
   */
  private group(t: Thing, cell: number, place: number, spot: number, rest: number, pass: number, last: boolean): boolean {
    const kind = t.words[1]! & 0xff;
    // The kind tables' addresses are operands of the fixed bank.
    const infoBase = this.fixed(0x5481) | (this.fixed(0x5486) << 8);
    const info = infoBase + this.kinds(this.fixedWord(0x547d) + kind);
    const k = (i: number): number => this.kinds(info + i);
    const size = k(2) & 3;
    const state = this.creatures(t);
    const count = (t.words[6]! >> 5) & 3;
    const cellOf = (i: number): number => (state.cells >> (2 * i)) & 3;
    // Which creature stands at this spot (ordinal, 0 for none).
    let found = 0;
    if (state.cells === 0xff) found = 1;
    else {
      let want = spot;
      if (size === 1 && !((state.directions ^ want) & 1)) want = (want + 3) & 3;
      for (let i = count; i >= 0 && !found; i--) {
        if (cellOf(i) === want || (size === 1 && cellOf(i) === ((want + 1) & 3))) found = i + 1;
      }
    }
    if (!found && size !== 1) return false;
    let which = found - 1;
    const index = found ? found - 1 : 0;
    const relative = (this.pose.direction - ((state.directions >> (2 * index)) & 3)) & 3;
    const one = (position: number, creature: number): void => {
      this.creature(info, state.aspect(creature), relative, cell, position);
    };
    if (state.cells === 0xff) {
      if (rest || pass === 1) return false;
      one(size === 1 && relative & 1 ? 3 : 4, which);
      return true;
    }
    if (size === 0) {
      one(place, which);
      return false;
    }
    if (size !== 1) return false;
    if (!last && rest && which >= 0) return false;
    if (last && pass !== 2) {
      if (which >= 0 && relative & 1) one(2, which);
      return false;
    }
    if (pass === 1 || rest) return false;
    if (relative & 1) {
      if (which >= 0) one(4, which);
      return false;
    }
    which = Math.max(which, 0);
    const own = cellOf(index);
    const position = own === this.pose.direction || own === ((this.pose.direction + 3) & 3) ? 0 : 1;
    one(position, which);
    if (count) one(position === 1 ? 0 : 1, which === 0 ? 1 : 0);
    return true;
  }

  /**
   * A byte of the creature kind tables, in the bank at $8000 whose number is an
   * immediate of the fixed bank (11 or 12 by dungeon).
   */
  private kinds(address: number): number {
    return this.block[this.fixed(0x5478) * BANK - 0x8000 + address]!;
  }

  /** One creature: its picture by side and pose, at one of three distances. */
  private creature(info: number, pose: number, relative: number, cell: number, position: number): void {
    const k = (i: number): number => this.kinds(info + i);
    const flags = k(4);
    const look = (this.fixed(0x551a) | (this.fixed(0x5520) << 8)) + 2 * k(0);
    let picture = this.kinds(look);
    const set = this.code(0xa32c + (this.kinds(look + 1) >> 4));
    let side = false;
    let back = false;
    let attack = false;
    let turned = false;
    if (flags & 8 && relative & 1) {
      side = true;
      picture += 1;
    } else if (flags & 0x10 && relative === 0) {
      back = true;
      picture += flags & 8 ? 2 : 1;
    } else if (pose & 0x80 && flags & 0x20) {
      attack = true;
      picture += 1 + (flags & 8 ? 1 : 0) + (flags & 0x10 ? 1 : 0);
    } else if (flags & 4 && pose & 0x40) turned = true;
    let mirror = false;
    if (cell >= 6) {
      if (side) mirror = relative === 1;
      else if (!back && turned) mirror = !!(flags & 4);
      else mirror = attack && !!(pose & 0x40);
    } else {
      const special = cell >= 3 && !!(flags & 0x80) && !side && !back && !attack;
      mirror =
        (side && relative === 1) ||
        (attack && !!(pose & 0x40)) ||
        (special && !!(k(5) & 1)) ||
        (turned && !!(flags & 4));
    }
    const i = (picture * 3 + (cell < 3 ? 2 : cell < 6 ? 1 : 0)) & 0xff;
    const bank = this.code(0xa454);
    const table = (site: number, n: number): number => this.tables(bank, this.operandOf(site) + n);
    const n = (cell * 5 + position + set) & 0xff;
    const y = table(0xa484, n);
    if (y === 0x7f) return;
    this.drawnCreatures++;
    this.draw(0xa493, [table(0xa458, i), table(0xa45e, i), table(0xa464, i), mirror ? 0xb3 : 0xb2, table(0xa47e, n), y]);
  }

  /** Grow a place's click box over what was just drawn there. */
  private clickable(place: number, box: Box, thing: Thing): void {
    const [x0, x1, y0, y1] = box;
    const zone = this.thingZones[place];
    if (!zone) {
      let [top, bottom] = [y0, y1];
      const height = (y1 - y0) & 0xff;
      // A low thing gets a box of at least fourteen rows.
      if (height < 14) {
        const half = height >> 1;
        top = (y0 + half - 7) & 0xff;
        if (half < 4) bottom = (y1 - (half - 3)) & 0xff;
      }
      this.thingZones[place] = { box: [x0, x1, top, bottom], thing };
      return;
    }
    const [a, b, c, d] = zone.box;
    this.thingZones[place] = { box: [Math.min(a, x0), Math.max(b, x1), Math.min(c, y0), Math.max(d, y1)], thing };
  }

  /** Draw one thing and return the next pile offset. */
  private item(graphic: number, cell: number, place: number, pile: number): number {
    // The thing tables: their addresses are operands of the fixed bank.
    const info = this.fixed(0x5454) + (this.fixed(0x545b) << 8) + this.tables(this.fixed(0x5438), this.fixedWord(0x543d) + graphic) * 5;
    const entry = this.fixed(0x5502) + (this.fixed(0x5508) << 8) + this.tables(this.fixed(0x550e), info + 1) * 3;
    const adjust = this.tables(this.fixed(0x550e), entry + 2);
    const sheet = this.tables(this.fixed(0x550e), entry);
    let depth = 2;
    if (cell === 9) depth = 0;
    else if (cell >= 6) depth = place >= 2 ? 0 : 1;
    else if (cell >= 3) depth = place >= 2 ? 1 : 2;
    const shade = depth === 0 ? 0 : depth === 1 ? 0x30 : 0x40;
    const level = this.code(this.operandOf(0xaa06) + (((place >> 1) + this.code(this.operandOf(0xa9fa) + cell)) & 0xff));
    const flags = 0xa6;
    const spot = cell * 5 + place;
    let x = this.tables(this.code(0xab69), this.operandOf(0xab77) + spot);
    let y = this.tables(this.code(0xab69), this.operandOf(0xab7e) + ((spot + adjust) & 0xff));
    if (!y) return pile;
    const i = (depth << 3) & 0xff;
    x = (x + this.code(this.operandOf(0xaa8d) + ((this.code(this.operandOf(0xaa85) + pile) + i) & 0xff))) & 0xff;
    y = (y + this.code(this.operandOf(0xaa9f) + ((this.code(this.operandOf(0xaa97) + pile) + i) & 0xff))) & 0xff;
    pile = (pile + 1) & 15;
    this.sprite(
      0xaac9,
      [this.tables(this.code(0xaa3b), this.operandOf(0xaa3f) + sheet), this.tables(this.code(0xaa3b), this.operandOf(0xaa45) + sheet), this.tables(this.code(0xaa3b), this.operandOf(0xaa4b) + sheet), flags, x, y],
      level,
      shade,
    );
    return pile;
  }

  /** The teleporter field over the shape the call at `site` names. */
  private field(site: number): void {
    // The pattern's address and bank are operands of the field drawer.
    const at = (a: number): number => this.block[BANK - 0xc000 + a]!;
    const pattern = this.piece(at(0xc191), at(0xc189) | (at(0xc18d) << 8));
    this.phase = at((at(0xcb71) | (at(0xcb72) << 8)) + this.phase);
    this.draw(site, [], fieldPaint(pattern, this.phase));
    this.fields++;
  }

  /**
   * Writing on a wall. Straight ahead at one square the program spells out the
   * text; that is not ported (the text is left undecoded). Further off it draws
   * a plate with two outlines, and seen at an angle a picture.
   */
  private inscription(cell: number): void {
    if (cell === 12) {
      this.missing.add('wall text');
      return;
    }
    if (cell >= 7 && cell <= 9) {
      const at = this.operandOf(0xae37) + (cell === 8 ? 0 : cell === 9 ? 3 : 6);
      const [x, x2, w] = [this.code(at), this.code(at + 1), this.code(at + 2)];
      // Operands of the three calls; the program writes the x values into them.
      this.outline(this.code(0xae5e), (x - 1) & 0xff, x2, this.code(0xae64), this.code(0xae65));
      this.outline(this.code(0xae68), (x - 2) & 0xff, x2, this.code(0xae6e), this.code(0xae6f));
      this.fill(this.code(0xae74), x, this.code(0xae76), w, this.code(0xae78));
      return;
    }
    const i = this.data(this.operandOf(0xae8e) + cell);
    this.draw(0xaf40, [
      this.data(this.operandOf(0xae92) + i),
      this.data(this.operandOf(0xae98) + i),
      this.data(this.operandOf(0xae9e) + i),
      this.data(this.operandOf(0xaea6) + cell),
      this.data(this.operandOf(0xaeac) + cell),
      0,
    ]);
  }

  private fill(colour: number, x: number, y: number, width: number, height: number): void {
    for (let j = y; j < Math.min(y + height, WINDOW_HEIGHT); j++) {
      for (let i = x; i < Math.min(x + width, WINDOW_WIDTH); i++) this.window[j * WINDOW_WIDTH + i] = colour & 15;
    }
  }

  private outline(colour: number, x1: number, x2: number, y1: number, y2: number): void {
    const w = x2 - x1 + 1;
    const h = y2 - y1 + 1;
    if (w < 1 || h < 1) return;
    this.fill(colour, x1, y1, w, 1);
    this.fill(colour, x1, y2, w, 1);
    this.fill(colour, x1, y1, 1, h);
    this.fill(colour, x2, y1, 1, h);
  }

  private resetTrim(): void {
    this.clip.trimColumns = 0;
    this.clip.trimRows = 0;
    this.clip.maxRows = 255;
  }

  private square(x: number, y: number): number {
    return this.map.columns[x]?.[y] ?? 0;
  }

  /** The square `ahead` and `right` of the party. */
  private at(ahead: number, right: number): [number, number] {
    const d = this.pose.direction;
    return [
      this.pose.x + DX[d]! * ahead + DX[(d + 1) & 3]! * right,
      this.pose.y + DY[d]! * ahead + DY[(d + 1) & 3]! * right,
    ];
  }

  private open(ahead: number, right: number): boolean {
    const [x, y] = this.at(ahead, right);
    return (this.square(x, y) & 0xe0) !== WALL;
  }

  private things(x: number, y: number): Thing[] {
    return this.map.squares.find((s) => s.x === x && s.y === y)?.things ?? [];
  }

  /** The program's choice of a random ornament: its ordinal, or 0 for none. */
  private random(count: number, x: number, y: number): number {
    const v1 = (((x & 0xff) << 5) + (y & 0xff) + 0x7d0) & 0xffff;
    const v2 = ((this.mapIndex << 5) + this.map.width + this.map.height + 0xbb8) & 0xffff;
    const r = ((((v1 * 0x7ab9) & 0xffff) >>> 1) + ((v2 * 11) & 0xffff)) & 0xffff;
    // The dungeon's seed is an operand of the routine.
    const n = (((r + this.fixed(0x574d)) & 0xffff) >>> 2) % 30;
    return n < count ? n + 1 : 0;
  }

  private aspect(x: number, y: number): Aspect {
    const sq = this.square(x, y);
    const facing = (((sq >> 3) & 1) ^ this.pose.direction) & 1;
    const out: Aspect = {
      element: sq & 0xe0,
      attributes: sq & 0x1f,
      floor: 0,
      walls: [0, 0, 0],
      portrait: 0,
      things: this.chain(x, y),
      doorState: 0,
      door: null,
    };
    const floorOrnament = (): void => {
      if (out.attributes & 8) out.floor = this.random(this.map.floorRandomCount, x, y);
    };
    const things = this.things(x, y);
    const sensors = (): void => {
      for (const t of things) {
        if (t.type > 3) return;
        if (t.type === 3) out.floor = (t.words[1]! >> 12) & 15;
      }
    };
    switch (out.element) {
      case WALL:
        this.wallAspect(out, x, y);
        break;
      case PIT:
        if (!(out.attributes & 8)) out.element = FLOOR;
        sensors();
        break;
      case 0xc0:
        if (!(out.attributes & 4)) {
          out.element = WALL;
          const bit = (out.attributes >> 3) & 1;
          this.wallAspect(out, x, y, [bit, bit, bit]);
        }
        else {
          out.element = FLOOR;
          floorOrnament();
          sensors();
        }
        break;
      case FLOOR:
        floorOrnament();
        sensors();
        break;
      case TELEPORTER:
        sensors();
        break;
      case 0x60:
        out.element = facing ? STAIRS_FRONT : STAIRS_SIDE;
        break;
      case 0x80:
        out.element = facing ? DOOR_FRONT : DOOR_SIDE;
        out.doorState = facing ? out.attributes & 7 : 0;
        out.door = facing ? (things.find((t) => t.type === 0) ?? null) : null;
        break;
    }
    return out;
  }

  /**
   * The ornaments of a wall seen from the party: random ones on the faces the
   * square allows, then those of its sensors and inscriptions.
   */
  private wallAspect(out: Aspect, x: number, y: number, allowed?: [number, number, number]): void {
    const d = this.pose.direction;
    const bit = (b: number): number => (out.attributes >> b) & 1;
    // Right, front, left faces for each facing.
    const faces = [
      [2, 1, 0],
      [1, 0, 3],
      [0, 3, 2],
      [3, 2, 1],
    ] as const;
    const use = allowed ?? (faces[d]!.map(bit) as [number, number, number]);
    if ((allowed?.[0] || use.some((u) => u)) && x !== this.pose.x && y !== this.pose.y) {
      if (allowed || this.map.wallRandomCount) out.things = [];
    }
    for (let i = 0; i < 3; i++) {
      if (!use[i]) continue;
      const row = ((((d + 1 + i) & 3) + 1) * (y + 1)) & 0xff;
      out.walls[i] = this.random(this.map.wallRandomCount, x, row);
    }
    for (const t of this.things(x, y)) {
      if (t.type > 3) break;
      const rel = (t.cell - d) & 3;
      if (!rel) continue;
      if (t.type === 2) {
        if (t.words[0]! & 1) out.walls[rel - 1] = 0xfa;
      } else if (t.type === 3) {
        out.walls[rel - 1] = (t.words[1]! >> 12) & 15;
        if ((t.words[0]! & 0x7f) === 0x7f) out.portrait = ((t.words[0]! >> 7) + 1) & 0xff;
      }
    }
  }

  /** Is the square one map up, over `x, y`, an open pit? */
  private pitAbove(x: number, y: number): boolean {
    const here = this.map;
    const gx = x + here.offsetX;
    const gy = y + here.offsetY;
    // The program's bounds include one column and one row past the map, and
    // then reads on into the column data that follows.
    const at = this.quest.maps.findIndex(
      (m) =>
        m.level === here.level - 1 &&
        gx >= m.offsetX &&
        gx <= m.offsetX + m.width &&
        gy >= m.offsetY &&
        gy <= m.offsetY + m.height,
    );
    if (at < 0) return false;
    const above = this.quest.maps[at]!;
    let column = gx - above.offsetX;
    let m = at;
    while (m < this.quest.maps.length && column >= this.quest.maps[m]!.width) column -= this.quest.maps[m++]!.width;
    let row = gy - above.offsetY;
    if (row >= above.height) {
      row = 0;
      if (++column >= (this.quest.maps[m]?.width ?? 0)) {
        column = 0;
        m++;
      }
    }
    const sq = this.quest.maps[m]?.columns[column]?.[row] ?? 0;
    return (sq & 0xe0) === PIT && !!(sq & 8);
  }

  /** The floor ornament of an aspect at view cell `cell`. */
  private floorOrnament(a: Aspect, cell: number): void {
    if (!a.floor) return;
    const list = this.word(this.operandOf(0xac41) + 2 * this.mapIndex);
    const graphic = this.data(list + a.floor - 1);
    const x = (this.data(this.operandOf(0xac5e) + cell) + 6 * graphic) & 0xff;
    this.draw(0xac83, [this.data(this.operandOf(0xac65) + x), this.data(this.operandOf(0xac6b) + x), this.data(this.operandOf(0xac71) + x), this.data(this.operandOf(0xac78) + cell)]);
  }

  /** The door leaf, its ornament, at view cell `cell`. */
  private door(a: Aspect, cell: number): void {
    if (!a.doorState || !a.door) {
      this.resetTrim();
      return;
    }
    const bit = a.door.words[0]! & 1;
    const ornament = (a.door.words[0]! >> 1) & 15;
    const set = this.data(this.operandOf(0xacbd) + ((this.mapIndex << 1) | bit));
    const view = this.data(this.operandOf(0xaccf) + cell);
    const x = (set * 3 + view) & 0xff;
    const dx = this.data(this.operandOf(0xace7) + cell);
    const dy = this.data(this.operandOf(0xad63) + ((view * 4 + a.doorState - 1) & 0xff));
    this.clip.top = this.data(this.operandOf(0xacf0) + cell);
    this.draw(0xad03, [this.data(this.operandOf(0xacd3) + x), this.data(this.operandOf(0xacd9) + x), this.data(this.operandOf(0xacdf) + x), this.code(0xad09), dx, dy]);
    this.clip.top = 0;
    if (!ornament) return;
    const list = this.word(this.operandOf(0xad1d) + 2 * this.mapIndex);
    const i = (this.data(list + ornament - 1) * 3 + view) & 0xff;
    const same = this.data(this.operandOf(0xad3d) + i);
    this.draw(0xad4f, [same, same, same, this.code(0xad55), dx, dy]);
  }

  private doorButton(a: Aspect, cell: number): void {
    if (!a.door || !(a.door.words[0]! & 0x40)) return;
    const view = this.data(this.operandOf(0xaccf) + cell);
    this.draw(0xada9, [
      this.data(this.operandOf(0xad8a) + view),
      this.data(this.operandOf(0xad90) + view),
      this.data(this.operandOf(0xad96) + view),
      this.code(0xadaf),
      this.data(this.operandOf(0xad9e) + cell),
    ]);
    // The program keeps the button's box from one view cell only.
    if (cell === 7) this.zone = this.box;
  }

  /** The inline records at these sites, in order. */
  private all(...sites: number[]): void {
    for (const s of sites) this.draw(s);
  }

  /**
   * One cell in front of the party. `spec` says what each element draws; the
   * numbers are the sites of the draw calls.
   */
  private cell(a: Aspect, x: number, y: number, c: CellSpec): void {
    this.clip.left = 0;
    this.clip.right = WINDOW_WIDTH - 1;
    if (c.left !== undefined) {
      this.clip.left = this.data0(0x270f + c.left);
      this.clip.right = this.data0(0x2715 + c.left);
    }
    const above = (): void => {
      if (c.ceiling && this.pitAbove(x, y)) this.all(...c.ceiling);
    };
    if (c.ceilingFirst) above();
    if (a.element === WALL) {
      if (c.wall) this.draw(c.wall);
      let alcove = false;
      for (const [face, cell] of c.ornaments ?? []) alcove = this.ornament(a.walls[face]!, cell, a.portrait);
      if (alcove && c.things) this.lying(a, 0, c.things.index);
      return;
    }
    if (c.floorCell !== undefined) this.floorOrnament(a, c.floorCell);
    if (!c.ceilingFirst) above();
    // Whether a handler has drawn the things itself, around what it drew.
    let drawn = false;
    switch (a.element) {
      case DOOR_FRONT:
        if (c.door && c.things?.door) {
          this.lying(a, c.things.door[0]!, c.things.index);
          this.all(...c.door.frame);
          if (c.door.button !== undefined) this.doorButton(a, c.door.button);
          if (c.door.rows !== undefined) this.clip.maxRows = c.door.rows;
          this.door(a, c.door.leaf);
          this.lying(a, c.things.door[1]!, c.things.index);
          drawn = true;
        }
        break;
      case PIT:
        // An invisible pit has its own piece or none.
        this.all(...((a.attributes & 4 ? c.hiddenPit : c.pit) ?? []));
        break;
      case STAIRS_FRONT:
        this.all(...(a.attributes & 4 ? (c.stairsFrontUp ?? []) : (c.stairsFrontDown ?? [])));
        break;
      case STAIRS_SIDE:
        this.all(...((a.attributes & 4 ? c.stairsSideUp : c.stairsSideDown) ?? []));
        // One pair of cells draws the stairs and stops; the others go on to
        // the things, as beside a door.
        if (c.things?.side !== undefined && !(c.stairsSideEnds && a.attributes & 4)) {
          this.lying(a, c.things.side, c.things.index);
          drawn = true;
        }
        break;
      case DOOR_SIDE:
        this.all(...(c.doorSide ?? []));
        if (c.things?.side !== undefined) {
          this.lying(a, c.things.side, c.things.index);
          drawn = true;
        }
        break;
      case TELEPORTER:
        break;
    }
    if (!drawn && c.things) this.lying(a, c.things.floor, c.things.index);
    if (a.element === TELEPORTER && (a.attributes & 0x0c) === 0x0c && c.field !== undefined) this.field(c.field);
  }

  /** The clip tables the set-up writes, read back by the cells. */
  private zeroPage = new Uint8Array(12);

  private data0(address: number): number {
    return this.zeroPage[address - 0x270f]!;
  }

  render(pose: ViewPose): ViewResult {
    this.pose = pose;
    this.mapIndex = pose.map;
    this.map = this.quest.maps[pose.map]!;
    this.window = new Uint8Array(WINDOW_WIDTH * WINDOW_HEIGHT);
    this.missing = new Set();
    this.drawnCreatures = 0;
    this.parity = (pose.x + pose.y + pose.direction + (this.mirrored ? 1 : 0)) & 1;
    this.fields = 0;
    this.zone = undefined;
    this.alcove = false;
    this.thingZones = [];
    this.box = undefined;
    this.shade = 0xff;
    this.clip = { left: 0, right: WINDOW_WIDTH - 1, top: 0, trimColumns: 0, trimRows: 0, maxRows: 255 };

    // How far left and right each distance can show, from which squares are open.
    const left = [0, 0, 0, 0, 0, 0];
    const right = [0xdf, 0xdf, 0xdf, 0xdf, 0xdf, 0xdf];
    const set = (a: number[], from: number, values: number[]): void => values.forEach((v, i) => (a[from + i] = v));
    if (!this.open(3, 0)) {
      right[2] = 0x4f;
      left[5] = 0x90;
    }
    if (!this.open(2, 0)) {
      set(right, 1, [0x3f, 0x3f]);
      set(left, 4, [0xa0, 0xa0]);
    }
    if (!this.open(1, 0)) {
      set(right, 0, [0x1f, 0x1f, 0x1f]);
      set(left, 3, [0xc0, 0xc0, 0xc0]);
    }
    if (!this.open(0, -1)) set(left, 0, [0x20, 0x20, 0x20]);
    if (!this.open(1, -1)) set(left, 1, [0x38, 0x38]);
    if (!this.open(2, -1)) left[2] = 0x48;
    if (!this.open(0, 1)) set(right, 3, [0xbf, 0xbf, 0xbf]);
    if (!this.open(1, 1)) set(right, 4, [0xa7, 0xa7]);
    if (!this.open(2, 1)) right[5] = 0x97;
    this.zeroPage.set([...left, ...right]);

    this.all(0xa1d1, 0xa1d8, 0xa1df, 0xa1e6);

    for (const c of CELLS) {
      const [x, y] = this.at(c.ahead, c.side);
      const a = this.aspect(x, y);
      if (c.visible && !c.visible(this.open.bind(this))) continue;
      this.cell(a, x, y, c);
    }
    return { pixels: this.window, missing: this.missing, fields: this.fields, zone: this.zone, alcove: this.alcove, things: this.thingZones };
  }
}

interface CellSpec {
  ahead: number;
  side: number;
  /** Which of the set-up's clip pairs bounds this cell. */
  left?: number;
  visible?: (open: (ahead: number, right: number) => boolean) => boolean;
  wall?: number;
  /** Wall face (0 right, 1 front, 2 left) and view cell of each ornament. */
  ornaments?: [number, number][];
  floorCell?: number;
  ceiling?: number[];
  door?: { frame: number[]; button?: number; rows?: number; leaf: number };
  things?: { index: number; floor: number; door?: [number, number]; side?: number };
  stairsSideEnds?: boolean;
  /** The site of the teleporter field call. */
  field?: number;
  /** The ceiling is drawn before the element is looked at, walls included. */
  ceilingFirst?: boolean;
  pit?: number[];
  hiddenPit?: number[];
  stairsFrontUp?: number[];
  stairsFrontDown?: number[];
  stairsSideUp?: number[];
  stairsSideDown?: number[];
  doorSide?: number[];
}

/** The cells, back to front, with the sites of their draw calls. */
const CELLS: CellSpec[] = [
  { ahead: 3, side: -2, visible: (o) => o(3, -1) && o(2, -1) && o(0, -1), wall: 0xb10b },
  { ahead: 3, side: 2, visible: (o) => o(3, 1) && o(2, 1) && o(1, 1) && o(0, 1), wall: 0xb119 },
  {
    ahead: 3,
    side: -1,
    left: 2,
    visible: (o) =>
      (o(2, -1) || (o(2, 0) && o(3, 0))) && (o(1, -1) || (o(1, 0) && o(2, 0))) && (o(0, -1) || o(1, 0)),
    wall: 0xb133,
    ornaments: [[0, 0], [1, 2]],
    floorCell: 0,
    door: { frame: [0xb18d], leaf: 0 },
    pit: [0xb1a3],
    stairsFrontUp: [0xb1b1],
    stairsFrontDown: [0xb1b9],
    things: { index: 1, floor: 0x3421, door: [0x0218, 0x0349], side: 0x0321 },
    field: 0xb17f,
  },
  {
    ahead: 3,
    side: 1,
    left: 5,
    visible: (o) =>
      (o(2, 1) || (o(2, 0) && o(3, 0))) && (o(1, 1) || (o(1, 0) && o(2, 0))) && (o(0, 1) || o(1, 0)),
    wall: 0xb1dd,
    ornaments: [[2, 1], [1, 4]],
    floorCell: 2,
    door: { frame: [0xb237], button: 2, leaf: 2 },
    pit: [0xb252],
    stairsFrontUp: [0xb260],
    stairsFrontDown: [0xb268],
    things: { index: 2, floor: 0x4312, door: [0x0128, 0x0128], side: 0x0412 },
    field: 0xb229,
  },
  {
    ahead: 3,
    side: 0,
    visible: (o) => o(2, 0) && o(1, 0),
    wall: 0xb280,
    ornaments: [[1, 3]],
    floorCell: 1,
    door: { frame: [0xb2ca, 0xb2d1], button: 1, leaf: 1 },
    pit: [0xb2ec, 0xb2f3],
    stairsFrontUp: [0xb301, 0xb308],
    stairsFrontDown: [0xb310, 0xb317],
    things: { index: 0, floor: 0x3421, door: [0x0218, 0x0349] },
    field: 0xb2bc,
  },
  {
    ahead: 2,
    side: -1,
    left: 1,
    visible: (o) => (o(1, -1) || (o(1, 0) && o(2, 0))) && (o(0, -1) || o(1, 0)),
    wall: 0xb334,
    ornaments: [[0, 5], [1, 7]],
    floorCell: 3,
    ceiling: [0xb35f],
    door: { frame: [0xb3ab], leaf: 3 },
    hiddenPit: [0xb3db],
    pit: [0xb3e3],
    stairsFrontUp: [0xb3c9],
    stairsFrontDown: [0xb3d1],
    stairsSideUp: [0xb394],
    stairsSideDown: [0xb394],
    things: { index: 4, floor: 0x3421, door: [0x0218, 0x0349], side: 0x0342 },
    field: 0xb38c,
  },
  {
    ahead: 2,
    side: 1,
    left: 4,
    visible: (o) => (o(1, 1) || (o(1, 0) && o(2, 0))) && (o(0, 1) || o(1, 0)),
    wall: 0xb3fd,
    ornaments: [[2, 6], [1, 9]],
    floorCell: 5,
    ceiling: [0xb428],
    door: { frame: [0xb474], leaf: 5 },
    hiddenPit: [0xb4a4],
    pit: [0xb4ac],
    stairsFrontUp: [0xb492],
    stairsFrontDown: [0xb49a],
    stairsSideUp: [0xb45d],
    stairsSideDown: [0xb45d],
    things: { index: 5, floor: 0x4312, door: [0x0128, 0x0439], side: 0x0431 },
    field: 0xb455,
  },
  {
    ahead: 2,
    side: 0,
    visible: (o) => o(1, 0),
    wall: 0xb4ba,
    ornaments: [[1, 8]],
    floorCell: 4,
    ceiling: [0xb4db, 0xb4e2],
    door: { frame: [0xb517, 0xb51e, 0xb525], button: 4, leaf: 4 },
    hiddenPit: [0xb542, 0xb549],
    pit: [0xb551, 0xb558],
    stairsFrontUp: [0xb566, 0xb56d],
    stairsFrontDown: [0xb575, 0xb57c],
    things: { index: 3, floor: 0x3421, door: [0x0218, 0x0349] },
    field: 0xb509,
  },
  {
    ahead: 1,
    side: -1,
    left: 0,
    visible: (o) => o(0, -1) || o(1, 0),
    wall: 0xb596,
    ornaments: [[0, 10]],
    floorCell: 6,
    ceiling: [0xb5b2],
    door: { frame: [0xb5ed], leaf: 6, rows: 11 },
    hiddenPit: [0xb60c],
    pit: [0xb614],
    stairsFrontUp: [0xb641],
    stairsFrontDown: [0xb649],
    stairsSideUp: [0xb622],
    stairsSideDown: [0xb62a],
    things: { index: 7, floor: 0x0032, door: [0x0028, 0x0039], side: 0x0032 },
    stairsSideEnds: true,
    field: 0xb5df,
  },
  {
    ahead: 1,
    side: 1,
    left: 3,
    visible: (o) => o(0, 1) || o(1, 0),
    wall: 0xb663,
    ornaments: [[2, 11]],
    floorCell: 8,
    ceiling: [0xb67f],
    door: { frame: [0xb6ba], leaf: 8, rows: 11 },
    hiddenPit: [0xb6d9],
    pit: [0xb6e1],
    stairsFrontUp: [0xb70e],
    stairsFrontDown: [0xb716],
    stairsSideUp: [0xb6ef],
    stairsSideDown: [0xb6f7],
    things: { index: 8, floor: 0x0041, door: [0x0018, 0x0049], side: 0x0041 },
    stairsSideEnds: true,
    field: 0xb6ac,
  },
  {
    ahead: 1,
    side: 0,
    wall: 0xb729,
    ornaments: [[1, 12]],
    floorCell: 7,
    ceiling: [0xb74a, 0xb751],
    door: { frame: [0xb786, 0xb78d, 0xb794], button: 7, leaf: 7, rows: 11 },
    hiddenPit: [0xb7da, 0xb7e1],
    pit: [0xb7e9, 0xb7f0],
    stairsFrontUp: [0xb7ba, 0xb7c1],
    stairsFrontDown: [0xb7c9, 0xb7d0],
    things: { index: 6, floor: 0x3421, door: [0x0218, 0x0349] },
    field: 0xb778,
  },
  {
    ahead: 0,
    side: -1,
    ceiling: [0xb7fd],
    ceilingFirst: true,
    wall: 0xb82c,
    hiddenPit: [0xb841],
    pit: [0xb849],
    stairsSideUp: [0xb837],
    stairsSideDown: [0xb837],
    things: { index: 10, floor: 0x0002 },
    field: 0xb824,
  },
  {
    ahead: 0,
    side: 1,
    ceiling: [0xb856],
    ceilingFirst: true,
    wall: 0xb885,
    hiddenPit: [0xb89a],
    pit: [0xb8a2],
    stairsSideUp: [0xb890],
    stairsSideDown: [0xb890],
    things: { index: 11, floor: 0x0001 },
    field: 0xb87d,
  },
  {
    ahead: 0,
    side: 0,
    ceiling: [0xb8af, 0xb8b6],
    ceilingFirst: true,
    doorSide: [0xb8e0],
    hiddenPit: [0xb90e, 0xb915],
    pit: [0xb91d, 0xb924],
    stairsFrontUp: [0xb8ee, 0xb8f5],
    stairsFrontDown: [0xb8fd, 0xb904],
    things: { index: 9, floor: 0x0021 },
    field: 0xb8d8,
  },
];
