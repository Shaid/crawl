/** The runtime functions of the screen, the pointer and the grid, for the host (`host.ts` has the rest). */
import type { Interpreter } from '../../aesop/vm.ts';
import type { HostFn } from './host.ts';
import type { Gfx } from './gfx.ts';
import type { Mouse } from './input.ts';
import { loadSoundBlock, playSequence, setSoundStatus, soundEffect, stopMusic, type SoundState } from './sound.ts';

export interface Pointer { table: number; number: number; hx: number; hy: number; hidden: number }
export interface Screen { gfx: Gfx; mouse: Mouse; pointer: Pointer; sound: SoundState; ticks: number; res: (id: number) => Uint8Array }

/** signed steps per movement kind (rows) and facing N E S W (INTERP.EXE's tables at 0x3119a and 0x311b2) */
const DX = [[0, 0, 0, 0], [0, 1, 0, -1], [0, 0, 0, 0], [-1, 0, 1, 0], [0, -1, 0, 1], [1, 0, -1, 0]];
const DY = [[0, 0, 0, 0], [-1, 0, 1, 0], [0, 0, 0, 0], [0, -1, 0, 1], [1, 0, -1, 0], [0, 1, 0, -1]];

/** where the two schools start in a character's spell arrays */
const MAGE_AT = 10, PRIEST_AT = 0x6e;

/** 0x11070: blanks, a sign, then 'c (the character), 0x.. or 0b.. (no sign), or decimal digits; -1 for none */
function numberOf(text: string): number {
  let t = text.replace(/^[\t-\r ]+/, '');
  const minus = t[0] === '-';
  if (minus || t[0] === '+') t = t.slice(1);
  if (t[0] === "'") return (t.charCodeAt(1) << 24) >> 24;
  const base = t.startsWith('0x') ? 16 : t.startsWith('0b') ? 2 : 10;
  if (base === 10) {
    const d = /^[0-9]+/.exec(t);
    return d ? Number(d[0]) * (minus ? -1 : 1) | 0 : -1;
  }
  let v = 0;
  for (const c of t.slice(2).toUpperCase()) {
    const d = '0123456789ABCDEF'.indexOf(c);
    if (d < 0 || d >= base) return -1;
    v = (Math.imul(v, base) + d) | 0;
  }
  return v;
}

function signed(vm: Interpreter, addr: number, length: number): Int8Array {
  const at = vm.resolveAddr(addr);
  if (!at) throw new Error('spells of no memory');
  return new Int8Array(at.buf.buffer, at.buf.byteOffset + at.at, Math.min(length, at.buf.length - at.at));
}

/** 0x17890 / 0x17930: a coordinate after a move of kind 0..9; kinds 7..9 are compound */
function step(t: number[][], v: number, dir: number, kind: number, dist: number): number {
  if (!dist) return v;
  const at = (k: number): number => t[k - 1]?.[dir & 3] ?? 0;
  if (kind === 0) return v & 0x1f;
  const d = kind === 7 ? at(2) + at(4) : kind === 9 ? at(2) + at(6) : kind === 8 ? 2 * at(2) : at(kind) * dist;
  return (v + d) & 0x1f;
}

export function screenFunctions(s: Screen): Record<string, HostFn> {
  const g = (): Gfx => s.gfx;
  const none: HostFn = () => {};
  return {
    // the screen is there from the start
    // the sound driver is there from the start too
    init_sound: none, shutdown_sound: none,
    // the music driver is there too; of play_sequence's three arguments the first is the AdLib one
    load_music: none, unload_music: () => stopMusic(s.sound), play_sequence: (_h, [adlib]) => playSequence(s.sound, adlib!),
    set_sound_status: (_h, [on]) => setSoundStatus(s.sound, on!),
    load_sound_block: (_h, [first, , table], vm) => {
      const at = vm.resolveAddr(table!);
      if (!at) throw new Error('a sound table in no memory');
      const words = new DataView(at.buf.buffer, at.buf.byteOffset + at.at), ids: number[] = [];
      for (let k = 0; 4 * k + 4 <= words.byteLength && words.getUint32(4 * k, true); k++) ids.push(words.getUint32(4 * k, true));
      loadSoundBlock(s.sound, first!, ids);
    },
    sound_effect: (_h, [n]) => soundEffect(s.sound, n!, s.ticks, id => s.res(id).length),
    init_graphics: none, init_interface: none, shutdown_graphics: none, shutdown_interface: none,
    wait_vertical_retrace: none, lock_mouse: none, unlock_mouse: none, set_wait_pointer: none, standby_cursor: none, resume_cursor: none,

    assign_window: (_h, [owner, x0, y0, x1, y1]) => g().assignWindow(owner!, x0!, y0!, x1!, y1!),
    assign_subwindow: (_h, [owner, parent, x0, y0, x1, y1]) => g().assignSubwindow(owner!, parent!, x0!, y0!, x1!, y1!),
    release_window: (_h, [w]) => g().releaseWindow(w!),
    get_x1: (_h, [w]) => g().edge(w!, 'x0'), get_x2: (_h, [w]) => g().edge(w!, 'x1'),
    get_y1: (_h, [w]) => g().edge(w!, 'y0'), get_y2: (_h, [w]) => g().edge(w!, 'y1'),
    set_x1: (_h, [w, v]) => g().setEdge(w!, 'x0', v!), set_x2: (_h, [w, v]) => g().setEdge(w!, 'x1', v!),
    set_y1: (_h, [w, v]) => g().setEdge(w!, 'y0', v!), set_y2: (_h, [w, v]) => g().setEdge(w!, 'y1', v!),
    wipe_window: (_h, [w, c]) => g().wipe(w!, c!),
    fill_rectangle: (_h, a) => g().fillRect(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!),
    draw_rectangle: (_h, a) => g().drawRect(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!),
    hash_rectangle: (_h, a) => g().hashRect(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!),
    draw_line: (_h, a) => g().drawLine(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!),
    draw_dot: (_h, [w, x, y, c]) => g().drawDot(w!, x!, y!, c!),
    solid_bar_graph: (_h, a) => g().barGraph(a),
    refresh_window: (_h, [from, to]) => g().copy(from!, to!),
    // the fades are effects over time; what stays is the copy
    pixel_fade: (_h, [from, to]) => g().copy(from!, to!),
    color_fade: (_h, [from, to]) => g().copy(from!, to!),
    light_fade: (_h, [w, c]) => g().lightFade(w!, c!),
    draw_bitmap: (_h, [page, table, n, x, y, scale, flip, region, level]) =>
      g().drawBitmap(page!, table!, n!, x!, y!, scale ?? 0, flip ?? 0, region ?? 0, level ?? 0),
    get_bitmap_height: (_h, [table, n]) => g().bitmapHeight(table!, n!),
    // 0x168e0: the screen rectangle a picture at (x, y) covers, written as four words; 0 when none of it shows
    visible_bitmap_rect: (_h, [x, y, , table, n, out], vm) => {
      const size = g().bitmapSize(table!, n!);
      if (!size) return 0;
      const r = [Math.max(x!, 0), Math.max(y!, 0), Math.min(x! + size.w - 1, 319), Math.min(y! + size.h - 1, 199)];
      write(vm, out!, new Uint8Array(Int16Array.from(r).buffer));
      return Number(r[2]! >= r[0]! && r[3]! >= r[1]!);
    },
    set_palette: (_h, [region, id]) => g().setPalette(region!, id!),

    text_window: (_h, [t, w]) => g().textWindow(t!, w!),
    text_style: (_h, [t, font, style]) => g().textStyle(t!, font!, style!),
    text_xy: (_h, [t, x, y]) => g().textXY(t!, x!, y!),
    text_color: (_h, [t, from, to]) => g().textColor(t!, from!, to!),
    text_refresh_window: (_h, [t, w]) => g().textRefresh(t!, w!),
    get_text_x: (_h, [t]) => g().textX(t!), get_text_y: (_h, [t]) => g().textY(t!),
    home: (_h, [t]) => g().home(t!),
    // `print` takes a resource number; for a string held by address the scripts call `sprint` (they test > 65535)
    print: (h, [t, fmt, ...args], vm) => g().format(t!, g().stringResource(fmt!), args, a => bytes(h.string(vm, a))),
    sprint: (h, [t, fmt, ...args], vm) => g().format(t!, bytes(h.string(vm, fmt!)), args, a => bytes(h.string(vm, a))),
    crout: (_h, [t]) => g().print(t!, Uint8Array.of(10)),
    dprint: none,
    char_width: (_h, [t, c]) => g().charWidthOf(t!, c!),
    font_height: (_h, [t]) => g().fontHeightOf(t!),

    // strings: copies go into the program's own memory
    load_string: (_h, [dest, id], vm) => write(vm, dest!, Uint8Array.of(...g().stringResource(id!), 0)),
    load_resource: (_h, [dest, id], vm) => write(vm, dest!, g().resource(id!)),
    copy_string: (h, [from, to], vm) => write(vm, to!, Uint8Array.of(...bytes(h.string(vm, from!)), 0)),
    string_len: (h, [a], vm) => h.string(vm, a!).length,
    // 0x27971: capitals folded, the difference of the first two characters that differ
    string_compare: (h, [a, b], vm) => {
      const x = h.string(vm, a!).toLowerCase(), y = h.string(vm, b!).toLowerCase();
      let i = 0;
      while (i < x.length && x[i] === y[i]) i++;
      return (x.charCodeAt(i) || 0) - (y.charCodeAt(i) || 0);
    },
    strval: (h, [a], vm) => (a ? numberOf(h.string(vm, a)) : -1),
    envval: () => -1, // the remake has no environment

    set_mouse_pointer: (_h, [table, number, hx, hy]) => { Object.assign(s.pointer, { table, number, hx, hy }); },
    show_mouse: () => { if (s.pointer.hidden > 0) s.pointer.hidden--; },
    hide_mouse: () => { s.pointer.hidden++; },
    mouse_XY: () => (s.mouse.y << 16) | s.mouse.x,
    mouse_in_window: (_h, [w]) => Number(g().edge(w!, 'x0') <= s.mouse.x && g().edge(w!, 'x1') >= s.mouse.x
      && g().edge(w!, 'y0') <= s.mouse.y && g().edge(w!, 'y1') >= s.mouse.y),

    // 0x17ad0: the smallest whole distance not under the straight one, 31 at most
    distance: (_h, [x0, y0, x1, y1]) => Math.min(31, Math.ceil(Math.sqrt((x0! - x1!) ** 2 + (y0! - y1!) ** 2))),
    // 0x17b20: one of eight directions from the first square to the second (0 north, clockwise), -1 for the same
    seek_direction: (_h, [x0, y0, x1, y1]) => [[7, 6, 5], [0, -1, 4], [1, 2, 3]][Math.sign(x1! - x0!) + 1]![Math.sign(y1! - y0!) + 1]!,
    flush_cache: none, thrash_cache: none,
    step_X: (_h, [v, dir, kind, dist]) => step(DX, v!, dir!, kind!, dist!),
    // 0x17a10 / 0x17a50: a step between the four quarters of a square (0, 1 north; odd ones east) is a kind 2 step
    step_square_X: (_h, [v, quarter, dir]) => (dir === 1 || dir === 3 ? step(DX, v!, dir, 2, (quarter! & 1) ^ Number(dir === 3)) : v!),
    step_square_Y: (_h, [v, quarter, dir]) => (dir === 0 ? step(DY, v!, dir, 2, Number((quarter! >>> 0) < 2))
      : dir === 2 ? step(DY, v!, dir, 2, Number((quarter! >>> 0) >= 2)) : v!),
    // 0x17ab0: the quarter of the next square that a step in `dir` enters
    step_region: (_h, [quarter, dir]) => ((dir! >>> 0) > 3 ? quarter! : quarter! ^ (dir! & 1 ? 1 : 2)),

    // 0x17b80: does a character lack (byte below `full`, and `full` not -1) any of the first `n` spells
    spell_request: (_h, [full, have, priest, n], vm) => {
      const from = priest ? PRIEST_AT : MAGE_AT, a = signed(vm, full!, from + n!), b = signed(vm, have!, from + n!);
      for (let i = from; i < from + n!; i++) if (a[i] !== -1 && b[i]! < a[i]!) return 1;
      return 0;
    },
    // 0x17bf0: the spells of a level (ten each), each as often as it is held, at most `most` of them
    spell_list: (_h, [spells, priest, level, out, most], vm) => {
      const from = priest ? PRIEST_AT : MAGE_AT, base = (level! - 1) * 10, held = signed(vm, spells!, from + base + 10);
      const list: number[] = [];
      for (let j = 0; j < 10 && list.length !== most; j++) {
        for (let k = 0; k < held[from + base + j]! && list.length !== most; k++) list.push(base + j);
      }
      write(vm, out!, Uint8Array.from(list));
      return list.length;
    },
    magic_field: (_h, [slot, red, yellow, sparkle]) => g().magicField(slot!, red!, yellow!, sparkle!),
    // 0x17ef0 / 0x18410: particles flying over the view. The page is as before when they end (harness); the flight
    // itself takes time and is not shown
    do_dots: none,
    do_ice: none,
    step_Y: (_h, [v, dir, kind, dist]) => step(DY, v!, dir!, kind!, dist!),
    step_FDIR: (_h, [dir, kind]) => (kind === 1 ? (dir! + 3) & 3 : kind === 3 ? (dir! + 1) & 3 : dir!),
  };
}

function write(vm: Interpreter, addr: number, data: Uint8Array): void {
  const at = vm.resolveAddr(addr);
  if (!at) throw new Error('a string copied to no memory');
  at.buf.set(data.subarray(0, at.buf.length - at.at), at.at);
}

const bytes = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0) & 0xff);
