/**
 * Live UI calls for the rule ports (`rt-port-mm1-battle`, docs/mm1/remake-plan.md "Run-time ports, P3 control flow").
 *
 * The rule ports (rules.ts, after.ts, spells.ts, round.ts, world.ts) log the screen / sound / timing routines they would call as `[name, args]` entries, which the
 * recorded vectors compare strictly; they never run those routines. The battle driver (remake/battle-driver.ts) wants the game's screen layer (screen.ts ports) to run
 * at the moment of each call, over the same memory, so the ports allocate their call lists through `newCalls(m)`: for a memory with a live sink registered the list
 * is a `LiveCalls` whose `push` hands each new entry to the sink at once (and keeps it, so every vector comparison is unchanged); for any other memory it is a plain
 * array. An entry that already went to the sink (a sub-port's list pushed into its caller's) is not handed over twice.
 *
 * Effects the ports model for a routine they stub (`ph2Model`'s cursor move) must be skipped when live (`isLive(m)`): the real routine makes them.
 * `hint(m, ...)` carries register values the stub log does not hold (the character, column and row of a `puttoscr`, the argument of a `noises`) to the sink, ahead
 * of the call it belongs to; it is a no-op without a sink, so the call logs, and with them every vector, stay as recorded.
 */
export type Call = [string, number[]];
export interface LiveSink {
  /** a call, in order, with the hint registered for it (if any) */
  call(name: string, args: number[], hint?: number[]): void;
}
const sinks = new WeakMap<object, LiveSink>();
const hints = new WeakMap<object, number[]>();
const done = new WeakSet<Call>();

export function setLive(m: object, sink: LiveSink | undefined): void { if (sink) sinks.set(m, sink); else { sinks.delete(m); hints.delete(m); } }
export const isLive = (m: object): boolean => sinks.has(m);
/** registers for the next call of this memory's sink (see the header) */
export function hint(m: object, regs: number[]): void { if (sinks.has(m)) hints.set(m, regs); }

class LiveCalls extends Array<Call> {
  private m!: object;
  static get [Symbol.species]() { return Array; }
  static make(m: object): LiveCalls { const a = new LiveCalls(); a.m = m; return a; }
  override push(...items: Call[]): number {
    const sink = sinks.get(this.m);
    for (const c of items) {
      if (sink && !done.has(c)) {
        done.add(c);
        const h = hints.get(this.m); hints.delete(this.m);
        sink.call(c[0], c[1], h);
      }
    }
    return super.push(...items);
  }
}

/** a new call list for memory `m` (live when a sink is registered for it) */
export function newCalls(m: object): Call[] { return sinks.has(m) ? LiveCalls.make(m) : []; }
