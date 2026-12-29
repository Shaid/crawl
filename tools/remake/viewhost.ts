/**
 * Runs an entry's `viewFactory` for a session: DOM-free apart from the two opaque surfaces the page hands in, so it is tested with a fake factory. It owns the surface's
 * lifetime (create lazily and asynchronously, render every frame with the engine's current View, dispose on exit and whenever the session's state is replaced by a slot
 * load / import / new game, then build a fresh one) and the fallback (no factory, or a factory that throws = text HUD only, reason in `error`).
 */
import type { GameSession } from './session';
import type { ViewContext, ViewSurface, SurfacePointer, SurfaceKey, SurfaceSwitch } from './registry';
import { b64decode } from './slots';

/** A client (CSS pixel) position on an element with bounding rect `r` -> the picture's backing-store space (`w` x `h`, 320x200 for the shell canvas). */
export function toSurface(r: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number, w = 320, h = 200): { x: number; y: number } {
  return { x: Math.floor(((clientX - r.left) / (r.width || 1)) * w), y: Math.floor(((clientY - r.top) / (r.height || 1)) * h) };
}
/** DOM `MouseEvent.button` -> the shell's button names (0 left, 1 middle, 2 right; anything else counts as left) */
/** the page's focused element (tag name) is a form control that keeps the keys (`typing`) or turns Space / Enter into a click: a press on the picture takes the focus back */
export const holdsKeys = (tag: string | null | undefined): boolean => !!tag && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag.toUpperCase());
export const buttonName = (b: number): SurfacePointer['button'] => (b === 2 ? 'right' : b === 1 ? 'middle' : 'left');

export class ViewHost {
  /** why there is no picture (factory threw); null = fine or no factory */
  error: string | null = null;
  /** true when a picture is (or is being) built; false = text HUD only */
  readonly wanted: boolean;
  private surface: ViewSurface | null = null;
  private bound: unknown = null;            // the ShellLoop the current surface was built for
  private building = 0;                     // generation counter; a build finishing for an old generation is disposed at once
  private dead = false;
  /** the key event being handled is an OS auto-repeat: the commands it gives are repeats for the loop */
  private repeating = false;
  private readonly session: GameSession; private readonly ctx: Omit<ViewContext, 'state' | 'command' | 'assetBase' | 'saveSlot' | 'loadSlot' | 'gameId' | 'otherSaves'>;
  constructor(session: GameSession, ctx: Omit<ViewContext, 'state' | 'command' | 'assetBase' | 'saveSlot' | 'loadSlot' | 'gameId' | 'otherSaves'>) {
    this.session = session; this.ctx = ctx;
    this.wanted = !!session.found.entry.hints.viewFactory;
  }
  get ready() { return this.surface !== null; }

  private teardown() { const s = this.surface; this.surface = null; this.building++; try { s?.dispose(); } catch { /* a faulty dispose must not break the shell */ } }
  private build() {
    const f = this.session.found.entry.hints.viewFactory!; const gen = ++this.building; const loop = this.session.loop; this.bound = loop;
    const ctx: ViewContext = { ...this.ctx, assetBase: this.session.found.entry.assetBase ?? '', state: () => this.session.state, command: c => this.session.loop.command(c, this.repeating), saveSlot: (name, st, fresh) => { this.session.saveSlot(name, st, fresh); }, gameId: () => this.session.gameId,
      loadSlot: name => this.session.loadSlot(name).then(() => true, () => false),
      otherSaves: engine => this.session.slots.list(engine).map(r => ({ name: r.name, savedAt: r.savedAt, data: b64decode(r.data) })) };
    void (async () => {
      try {
        const s = await f(ctx);
        if (this.dead || gen !== this.building) { try { s.dispose(); } catch { /* ignore */ } return; }
        this.surface = s; this.error = null;
      } catch (e) { if (gen === this.building) this.error = (e as Error).message ?? String(e); }
    })();
  }

  /** call once per animation frame after `session.update`; `ticks` is its return value */
  frame(dtMs: number, ticks: number) {
    if (!this.wanted || this.dead) return;
    // the state was replaced (slot load / import / new game): a fresh surface, and the status line no longer speaks of the old one
    if (this.bound !== this.session.loop) { const again = this.bound !== null; this.teardown(); this.error = null; if (again) this.ctx.setStatus(''); this.build(); return; }
    if (!this.surface) return;
    try { this.surface.render(this.session.view(), { dtMs, ticks, events: ticks ? this.session.lastEvents : [] }); }
    catch (e) { this.error = (e as Error).message ?? String(e); this.teardown(); }
  }
  /** forward a pointer event to the surface (ignored while there is none, or it takes no pointers); a throw is reported like a render throw but keeps the surface */
  pointer(e: SurfacePointer) {
    if (this.dead || !this.surface?.pointer) return;
    try { this.surface.pointer(e); } catch (err) { this.error = (err as Error).message ?? String(err); }
  }
  /** forward a key event; true = the title consumed it and the shell must not also play it through its key map */
  key(e: SurfaceKey): boolean {
    if (this.dead || !this.surface?.key) return false;
    this.repeating = e.repeat;
    try { return this.surface.key(e) === true; } catch (err) { this.error = (err as Error).message ?? String(err); return false; }
    finally { this.repeating = false; }
  }
  /** the surface's hotspot at (x, y), null when there is none or the surface does not say */
  pick(x: number, y: number): unknown { return this.surface?.pick ? this.surface.pick(x, y) ?? null : null; }
  /** the surface's own switches; none while there is no surface or it has none */
  switches(): readonly SurfaceSwitch[] { return this.dead ? [] : this.surface?.switches?.() ?? []; }
  toggle(id: string) {
    if (this.dead || !this.surface?.toggle) return;
    try { this.surface.toggle(id); } catch (err) { this.error = (err as Error).message ?? String(err); }
  }
  /** the session ended */
  dispose() { this.dead = true; this.teardown(); }
}
