/**
 * The sound effects of AESOP/32 (load_sound_block 0x1a010, sound_effect 0x1a170, set_sound_status 0x1a5e0): which
 * resource is started on which of the four voices, compared with the program by tools/eotb3/vm_oracle/sound.py.
 * The samples are unsigned 8-bit at 8000 Hz (time constant 0x83 given to the driver: code). Plain data, saved as is.
 */
export interface Played { seq: number; voice: number; id: number }
export interface SoundState {
  on: boolean;
  /** slot -> resource number */
  slots: Record<number, number>;
  /** the timer count at which each voice is free again */
  busy: number[];
  seq: number;
  /** the latest requests, for whoever plays them; `id` 0: every voice is stopped */
  played: Played[];
  /** the music asked for last (`id` 0: none) */
  music?: { seq: number; id: number };
}
export const SOUND_RATE = 8000;
const VOICES = 4, KEPT = 16;
/** the second group of slots */
const SECOND = 50;

export const newSound = (): SoundState => ({ on: true, slots: {}, busy: [0, 0, 0, 0], seq: 0, played: [] });

function request(s: SoundState, voice: number, id: number): void {
  s.played.push({ seq: ++s.seq, voice, id });
  if (s.played.length > KEPT) s.played.shift();
}

/** `ids` (the table up to its 0) into the slots from the group's start; `first` picks the group */
export function loadSoundBlock(s: SoundState, first: number, ids: number[]): void {
  const from = first ? SECOND : 0;
  ids.forEach((id, k) => { s.slots[from + k] = id; });
}

/** the first free voice plays slot `n`; with all four busy the request is dropped */
export function soundEffect(s: SoundState, n: number, now: number, length: (id: number) => number): void {
  const id = s.slots[n];
  if (!s.on || !id) return;
  for (let v = 0; v < VOICES; v++) {
    if (s.busy[v]! > now) continue;
    s.busy[v] = now + Math.ceil(length(id) * 30 / SOUND_RATE);
    request(s, v, id);
    return;
  }
}

/** play_sequence (0x1a1e0): the AdLib sequence takes the place of the one before, unless sound is off */
export function playSequence(s: SoundState, id: number): void {
  if (s.on) s.music = { seq: ++s.seq, id };
}
export function stopMusic(s: SoundState): void {
  if (s.music?.id) s.music = { seq: ++s.seq, id: 0 };
}

/** set_sound_status (0x1a5e0): turned off, the sequence and every voice stop */
export function setSoundStatus(s: SoundState, on: number): void {
  s.on = !!on;
  if (s.on) return;
  stopMusic(s);
  s.busy = [0, 0, 0, 0];
  request(s, 0, 0);
}
