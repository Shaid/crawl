/**
 * The end of the game (overlay unit 0x7107): the program's two routines as one list of what they ask the screen and the
 * sound for. The script of the first part, the animation and shape tables, the texts and the positions are read from the
 * user's executable (`remake/ending-data.ts`); what each helper routine does with them is ported here, with the credits'
 * scroller (0x712C5) and the last screen (0x73100 on). The rows equal `START.EXE`'s under Unicorn
 * (`rules_oracle/finale.py`; hashes only); `wait`, `frame` and `beat` carry the timing, and
 * `palette.take` / `palette.black` what the program copies between its own palette buffers (not compared).
 */

/** x, y, width, height of a shape on its picture: x and width in 8-pixel columns */
export type Rect = [number, number, number, number];
export type Step =
  | ['sound', number] | ['sounds', string] | ['wait', number] | ['beat', number] | ['anim', number] | ['picture', number, number]
  | ['narrate', number] | ['clear'] | ['fade.start', number, number] | ['palette.copy', number] | ['view', number] | ['wipe', number]
  | ['palette.take', number] | ['copy', ...number[]];
export interface EndingData {
  steps: Step[];
  /** the animation records (11 bytes each) of every list */
  anims: number[][][];
  /** by picture: the shapes cut from it, [number, rect] */
  cuts: [number, Rect][][];
  pictures: string[];
  /** the narration strings, in the order the steps name them */
  narration: string[];
  credits: string;
  windows: Record<number, Rect>;
  /** where the party's faces stand on the last screen */
  faces: [number, number][];
}
export type Pal = number | 'cur' | 'other';
export type Row =
  | ['sound', number] | ['sounds', string] | ['wait', number] | ['beat', number] | ['frame', number]
  | ['palette.take', number] | ['palette.black', number] | ['text.colour', number] | ['font', number]
  | ['load', string, number, number] | ['shape.cut', ...Rect] | ['copy.page', number, number, number, number]
  | ['palette', Pal] | ['fade', Pal, Pal, number] | ['fade.colour', number, number] | ['fade.start', Pal, number]
  | ['palette.copy', Pal, Pal] | ['colours', number, number] | ['clear', number] | ['print', string, number, number, number]
  | ['copy', ...number[]] | ['copy.wipe', ...number[]] | ['draw', ...number[]];

const s8 = (v: number) => (v << 24) >> 24, u16 = (v: number) => v & 0xffff;
const NONE: Rect = [0, 0, 0, 0];
/** ticks a line of the credits takes per two pixels */
const SCROLL_TICKS = 2, LINES = 35;

export function playEnding(d: EndingData, present: (member: number) => boolean): Row[] {
  const rows: Row[] = [], shapes = new Map<number, Rect>();
  const shape = (n: number): Rect => shapes.get(n) ?? NONE;
  const picture = (n: number, page: number) => {
    rows.push(['load', d.pictures[n]!, page | 1, page | 1]);
    for (const [k, r] of d.cuts[n] ?? []) { shapes.set(k, r); rows.push(['shape.cut', ...r]); }
    rows.push(['copy.page', page | 1, page, 0, 0]);
  };
  /** 0x71B5B: an animation list */
  const anim = (list: number) => {
    for (const a of d.anims[list]!) {
      const type = s8(a[0]!), idx = s8(a[1]!), y = a[4]!, delay = a[5]!, pal = a[6]!;
      let x = ((a[2]! | (a[3]! << 8)) << 16) >> 16;
      const upload = () => { if (pal) rows.push(['palette', pal]); };
      const [, , w, h] = shape(idx);
      if (type === 6) { rows.push(['sound', idx & 0xff]); continue; }
      if (type === 3 || type === 4) continue;
      if (type === 1) {                                          // a shape over the picture, then the picture again
        x -= 8;
        const dy = y - 8, dx = x;
        let cols = w;
        if (x < 0) { cols -= (-x >> 3) + 1; x = 0; }
        rows.push(['draw', 0, ...shape(idx), u16(dx), u16(dy), 0x12]);
        upload();
        rows.push(['wait', delay], ['copy', x >> 3, u16(dy), (x >> 3) + 1, u16(dy + 8), u16(cols + 1), h, 2, 0]);
        continue;
      }
      if (type === 7) {
        rows.push(['wait', delay], ['copy', u16((x >> 3) - 1), u16(y - 8), x >> 3, y, w + 1, h, 2, 0]);
        continue;
      }
      if (type === 2) rows.push(['draw', 0, ...shape(idx), u16(x), y, 0]);
      upload();
      if (type === 5) rows.push(['copy', a[7]!, a[8]!, x >> 3, y, a[9]!, a[10]!, idx ? 6 : 2, 0]);
      rows.push(['wait', delay]);
    }
  };
  /** 0x71EC9 and 0x7202C: a narration line in its window */
  let said = 0;
  const narrate = (colour: number) => {
    const [wx, wy, ww] = d.windows[0x11]!;
    rows.push(['clear', 0x11], ['text.colour', colour], ['colours', 0xff, 0xff]);   // the entry is copied to colour 255
    d.narration[said++]!.split('\r').forEach((line, i, all) => {
      if (i === all.length - 1 && !line) return;
      rows.push(['print', line, u16((Math.trunc((ww - line.length) / 2) + wx) << 3), wy + 9 * i, 0xff]);
    });
  };

  for (const s of d.steps) {
    switch (s[0]) {
      case 'sound': case 'sounds': case 'wait': case 'beat': case 'palette.take': rows.push(s); break;
      case 'anim': anim(s[1]); break;
      case 'picture': picture(s[1], s[2]); break;
      case 'narrate': narrate(s[1]); break;
      case 'clear': rows.push(['fade.colour', 0xff, 2], ['clear', 0x11]); break;
      case 'fade.start': rows.push(['fade.start', s[1], s[2]]); break;
      case 'palette.copy': rows.push(['palette.copy', s[1], 'cur']); break;
      case 'view': rows.push(['palette', 'cur'], ['copy', 0, 0, 1, 8, 38, 128, s[1], 0]); break;
      case 'wipe': rows.push(['palette', 'cur'], ['copy.wipe', 0, 0, 8, 8, 304, 128, s[1], 0]); break;
      case 'copy': rows.push(['copy', ...s.slice(1) as number[]]); break;
    }
  }
  scroll(d, rows, shape);
  // the last screen
  rows.push(['wait', 0x5a], ['palette.copy', 'other', 'cur'], ['palette.black', 0], ['fade', 'cur', 0, 10]);
  picture(11, 2);
  for (let i = 0; i < 6; i++) {
    if (!present(i)) continue;
    const [x, y] = d.faces[i]!;
    if (i > 3) rows.push(['draw', 2, ...shape(6 + i), x - 16, y - 16, 0]);   // the frame behind a fifth and sixth face
    rows.push(['draw', 2, ...NONE, x, y, 0]);                                // the member's face
  }
  rows.push(['copy', 0, 0, 0, 0, 40, 200, 2, 0], ['fade', 0, 'cur', 18], ['sound', 0]);
  return rows;
}

interface Line { x: number; y: number; text: string; shape: Rect | null; h: number }

/** 0x712C5: the credits roll up through the picture's window, two pixels a frame */
function scroll(d: EndingData, rows: Row[], shape: (n: number) => Rect): void {
  const [wx, wy, ww, wh] = d.windows[0x12]!;
  rows.push(['copy', wx, wy, wx, wy, ww, wh, 0, 2]);
  const lines: Line[] = [], text = d.credits;
  let at = 0;
  for (let first = true; ; first = false) {
    if (!first) rows.push(['frame', SCROLL_TICKS]);
    while (lines.length < LINES && at < text.length) {
      const before = lines[lines.length - 1];
      const y = before ? before.y + before.h + (before.h >> 2) : wh;
      let end = text.indexOf('\r', at);
      if (end < 0) end = text.length;
      if (text.charCodeAt(at) === 2) {
        const r = shape(text.charCodeAt(at + 1) - 1);                  // the marker names them from 1
        lines.push({ x: ((ww - r[2]) << 2) & 0xffff, y, text: '', shape: r, h: r[3] });
      } else {
        let h = 8, from = at;
        if (text.charCodeAt(at) === 1) { from++; h = 6; }
        const t = text.slice(from, end);
        lines.push({ x: (((ww << 3) - t.length * h) >> 1) + 1, y, text: t, shape: null, h });
      }
      at = end + 1;
    }
    rows.push(['copy', wx, wy, wx, wy, ww, wh, 2, 6]);
    for (const l of lines) {
      if (l.y < wh) {
        if (l.shape) rows.push(['draw', 6, ...l.shape, u16(l.x), u16(l.y), 0x12]);
        else {
          const x = wx * 8 + l.x, y = wy + l.y;
          rows.push(['font', l.h]);
          rows.push(['print', l.text, u16(x - 1), u16(y + 1), 12], ['print', l.text, u16(x), u16(y), 240]);
        }
      }
      l.y -= 2;
    }
    rows.push(['copy', wx, wy, wx, wy, ww, wh, 6, 0]);
    if (lines[0] && lines[0].y < -lines[0].h) lines.shift();
    if (lines.length < LINES) {
      const last = lines[lines.length - 1];
      if (!last || last.y + last.h < wy + wh) return;
    }
  }
}
