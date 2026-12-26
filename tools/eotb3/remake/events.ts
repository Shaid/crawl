/**
 * The AESOP/16 event queue and notification lists (runtime functions notify, cancel, post_event, flush_event_queue,
 * dispatch_event), as INTERP.EXE does them; compared with its own code in tools/eotb3/vm_oracle/events.py.
 * Plain data, so it goes into a save as it is.
 */
export interface Event { type: number; owner: number; param: number }
export interface Listener { id: number; client: number; msg: number; param: number; flags?: number }
export interface Delivery { client: number; msg: number; args: [number, number] }

export const QUEUE_SIZE = 128;
export const LISTENERS = 768;
export const EV_TIMER = 1, EV_MOUSE_MOVE = 2, EV_KEY = 0x11;
/** types with a game meaning (32..255) go before the machine's own (1..31) */
const APP_FIRST = 32;

export interface EventState {
  queue: Event[];
  /** per event type, in the order they were asked for */
  lists: Record<number, Listener[]>;
  current: Event;
  nextId: number;
}

export const newEvents = (): EventState => ({ queue: [], lists: {}, current: { type: 0, owner: 0, param: 0 }, nextId: 1 });

/** one dispatch in progress: the listener to look at next */
export interface Dispatch { type: number; param: number; next: number }

const matches = (type: number, have: number, want: number): boolean =>
  type !== 0 && (want === -1 || (type === EV_TIMER ? have >= want : have === want));

export class Events {
  s: EventState;
  constructor(state: EventState = newEvents()) { this.s = state; }

  post(owner: number, type: number, param: number): void {
    const q = this.s.queue;
    q.push({ type, owner, param });
    if (q.length >= QUEUE_SIZE) q.shift(); // the ring holds 127; the oldest is lost
  }

  notify(client: number, msg: number, type: number, param: number): void {
    let used = 0;
    for (const l of Object.values(this.s.lists)) used += l.length;
    if (used >= LISTENERS) throw new Error('No notification slots left');
    (this.s.lists[type] ??= []).push({ id: this.s.nextId++, client, msg, param });
  }

  cancel(client: number, msg: number, type: number, param: number): void {
    const types = type === -1 ? Object.keys(this.s.lists).map(Number).filter(t => t > 0) : [type];
    for (const t of types) {
      const list = this.s.lists[t];
      if (!list) continue;
      this.s.lists[t] = list.filter(l => !(l.client === client && (msg === -1 || l.msg === msg)
        && (t !== 0 && (param === -1 || (t === EV_TIMER ? l.param >= param : l.param === param)))));
    }
  }

  /** an object goes: its notifications with it; -1: those of every object below the programs */
  drop(client: number): void {
    for (const [t, list] of Object.entries(this.s.lists)) {
      this.s.lists[Number(t)] = list.filter(l => !(client === -1 ? l.client < 0x7d0 : l.client === client));
    }
  }

  /** remove pending events; -1 is "any" for each of the three (a timer event matches from `param` on) */
  flush(owner: number, type: number, param: number): void {
    for (const e of this.s.queue) {
      if ((owner === -1 || e.owner === owner) && (type === -1 || e.type === type) && matches(e.type, e.param, param)) e.type = 0;
    }
  }

  flushInput(): void {
    for (let t = 2; t <= 0x11; t++) this.flush(-1, t, -1);
    if (this.s.current.type >= 2 && this.s.current.type <= 0x11) this.s.current.type = 0;
  }

  pending(): boolean { return this.s.queue.length > 0; }

  /** like `post`, but a pending event of the type takes the new value instead (timer, pointer movement) */
  postOver(type: number, param: number): void {
    const e = this.s.queue.find(q => q.type === type);
    if (e) e.param = param;
    else this.post(-1, type, param);
  }

  /** take the oldest event; null when nothing is to be delivered */
  begin(): Dispatch | null {
    const e = this.s.queue.shift();
    if (!e || e.type === 0) return null;
    if (e.type >= 1 && e.type < APP_FIRST && this.s.queue.some(q => q.type >= APP_FIRST && q.type <= 0xff)) {
      this.post(e.owner, e.type, e.param);
      return null;
    }
    this.s.current = { ...e };
    const first = this.s.lists[e.type]?.[0];
    return first ? { type: e.type, param: e.param, next: first.id } : null;
  }

  /** the next message of a dispatch, or null when it is over */
  next(d: Dispatch): Delivery | null {
    while (d.next) {
      const list = this.s.lists[d.type] ?? [];
      const at = list.findIndex(l => l.id === d.next);
      if (at < 0) return null; // the next one was cancelled: the walk ends
      const l = list[at]!;
      d.next = list[at + 1]?.id ?? 0;
      // the test uses this dispatch's own parameter, but `current` is shared: after a nested dispatch of another
      // type the rest of this one is skipped, and after one of the same type the newer values are passed on
      const cur = this.s.current;
      if (cur.type !== d.type || !matches(d.type, d.param, l.param)) continue;
      return { client: l.client, msg: l.msg, args: [cur.param, cur.owner] };
    }
    return null;
  }
}
