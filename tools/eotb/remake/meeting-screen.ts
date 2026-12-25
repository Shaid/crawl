/**
 * A meeting on screen: the story is the game's (`../meetings.ts`, harnessed), the texts are `TEXT.DAT`'s and the
 * executable's, the figures are cut from the OUTTAKE page as the game cuts them; the page's layout (where the words
 * and answers stand) is the remake's.
 */
import { MEETINGS, type Scene, type Stop } from '../meetings.ts';
import { dsText, type EotbCmd, type EotbState } from './engine.ts';
import { wrap } from './draw.ts';

export interface Meeting {
  n: number; steps: Scene;
  /** the lines said, and how many of them have been paged past */
  lines: string[]; top: number;
  choices: string[] | null;
  /** the page waits for a key */
  more: boolean;
  /** somebody raised from their bones, shown in place of the usual figures */
  npc: number | null;
  /** what was answered so far and the data segment before it: enough to run it again after a save */
  answers: number[]; before: Uint8Array;
}
export interface MeetingView { n: number; npc: number | null; lines: string[]; choices: string[]; more: boolean; cursor: number }

export const MEETING_TEXT = { x: 4, top: 123, step: 7, columns: 52, rows: 11 } as const;
const capacity = (m: Meeting) => MEETING_TEXT.rows - 1 - (m.choices?.length ?? 0);

function run(st: EotbState, answer: number): void {
  const m = st.meeting!;
  for (;;) {
    const r = m.steps.next(answer);
    answer = 0;
    if (r.done) { st.meeting = null; return; }
    const s: Stop = r.value;
    if (s.at === 'clear') { m.lines = []; m.top = 0; }
    else if (s.at === 'face') m.npc = s.npc;
    else if (s.at === 'wait') { m.more = true; return; }
    else if (s.at === 'say') {
      add(st, st.world.gfx?.meetings.story[s.n - 1] ?? `text ${s.n}`);
      if (s.wait) { m.more = true; return; }
    } else if (s.at === 'print') add(st, dsText(st.g, s.ds, ...(s.name === undefined ? [] : [dsText(st.g, s.name)])));
    else {
      m.choices = s.names ? [...s.names.slice(0, s.count).map(at => dsText(st.g, at)), ...(s.names.length < s.count ? [dsText(st.g, 0x7b9f)] : [])]
        : Array.from({ length: s.count }, (_, i) => dsText(st.g, st.g.u16(s.list! + 4 * i)));
      st.cursor = 0;
      return;
    }
  }
}
function add(st: EotbState, text: string): void {
  for (const part of text.split('\r')) if (part.trim()) st.meeting!.lines.push(...wrap(part.trim(), MEETING_TEXT.columns));
}

export function startMeeting(st: EotbState, n: number): void {
  st.meeting = { n, steps: MEETINGS[n]!(st.g), lines: [], top: 0, choices: null, more: false, npc: null, answers: [], before: st.g.d.slice() };
  st.camp = null;
  st.book = null;
  run(st, 0);
}

export function meetingView(st: EotbState): MeetingView | null {
  const m = st.meeting;
  if (!m) return null;
  const n = capacity(m), paged = m.lines.length - m.top > n;
  return { n: m.n, npc: m.npc, lines: m.lines.slice(m.top, m.top + n), choices: paged ? [] : m.choices ?? [], more: paged || m.more, cursor: st.cursor };
}

/** one command with a meeting on screen */
export function actMeeting(st: EotbState, c: EotbCmd): void {
  const m = st.meeting!, v = meetingView(st)!;
  if (v.more) {
    if (c.kind !== 'click' && c.kind !== 'press' && c.kind !== 'close' && c.kind !== 'camp-line') return;
    const n = capacity(m);
    if (m.lines.length - m.top > n) { m.top += n; return; }
    m.more = false;
    m.lines = [];
    m.top = 0;
    m.answers.push(0);
    run(st, 0);
    return;
  }
  if (!m.choices) return;
  let pick: number | undefined;
  if (c.kind === 'move' && (c.dir === 'forward' || c.dir === 'back')) st.cursor = (st.cursor + (c.dir === 'back' ? 1 : v.choices.length - 1)) % v.choices.length;
  else if (c.kind === 'click') pick = st.cursor;
  else if (c.kind === 'camp-line') pick = c.line;
  else if (c.kind === 'open') pick = c.char;
  else if (c.kind === 'press') {
    const row = Math.floor((c.y - MEETING_TEXT.top) / MEETING_TEXT.step) - v.lines.length;
    if (row >= 0 && row < v.choices.length) pick = row;
  }
  if (pick === undefined || pick >= v.choices.length) return;
  m.choices = null;
  m.answers.push(pick);
  run(st, pick);
}

/** run a saved meeting again up to where it stood */
export function resumeMeeting(st: EotbState, n: number, answers: number[], top: number): void {
  startMeeting(st, n);
  for (const a of answers) {
    const m = st.meeting;
    if (!m) return;
    m.answers.push(a);
    if (m.more) { m.lines = []; m.top = 0; }
    m.more = false;
    m.choices = null;
    run(st, a);
  }
  if (st.meeting) st.meeting.top = top;
}
