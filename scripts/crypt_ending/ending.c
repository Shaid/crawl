/*
 * Black Crypt's Amiga epilogue for the Windows demo: a C port of tools/blackcrypt/remake/ending.ts, which is itself the port of the bcdfu overlay's main
 * routine, harness-verified wait by wait (docs/blackcrypt/amiga/game-rules.md section 24). scripts/patch_crypt_exe_add_ending.py links it into a new section of
 * a copy of crypt.exe; it reads the pictures, text and tables from the user's own `bcdfu` and `bcdfv` beside the program and the songs from ending-*.pcm,
 * rendered from the same bcdfu by scripts/crypt_ending/render-music.ts. No game text, art or music is in this file.
 *
 * Two builds: the section (freestanding, 32 bit; talks to the game's own routines by address) and -DTRACE, a host program that prints the same trace of waits
 * and screen / palette hashes as the oracle (scripts/crypt_ending/verify.py compares it with vectors_ending.json.gz).
 */
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef signed short s16; typedef signed int s32;

#define BCDFU_SIZE 141388
#define BCDFV_SIZE 191917
#define H0 0x24
enum { P_CONGRATS = 0x388, P_A = 0x3c8, P_B = 0x408, P_C = 0x448, P_D = 0x488, P_E = 0x4c8, P_CRYPT = 0x508, P_FLASH = 0x548, P_RUIN = 0x588 };
enum { S_READ = 0xbb80, S_PANEL = 0xea60, S_SAVE = 0x11940, S_FRAME = 0x17700, S_FONT = 0x1a5e0 };
static const u16 TEXTS[10] = { 0x5c8, 0x64a, 0x6bb, 0x708, 0x723, 0x743, 0x75e, 0x77b, 0x809, 0x853 };
static const u16 PAGES[9][2] = { { P_A, 0x2a6b }, { P_A, 0x26e5 }, { P_A, 0x279c }, { P_C, 0x1ad2 }, { P_C, 0x2074 }, { P_E, 0x1d80 }, { P_C, 0x2688 }, { P_B, 0x266e }, { P_D, 0x267d } };

static u8 U[BCDFU_SIZE], V[BCDFV_SIZE];
static u8 buf[0x20000 + 0x1000];
static u16 pal[32], work[32];
static u32 timer, click_, shown, vbn, vpos, rev, unit;

/* the platform: one vertical blank, the dissolve's beam wait, the music calls, the crypt's music cue, a mouse button held at blank n */
static void p_vblank(void); static void p_beam(void); static void p_music(int n); static void p_musicfade(int i); static void p_cue(void); static int p_button(u32 n);

static u32 w16(const u8 *p) { return ((u32)p[0] << 8) | p[1]; }
static void irq(void) { if (p_button(vbn)) click_ = 1; vbn++; if (timer) timer = (timer - 1) & 0xffff; }
static void tof(void) { p_vblank(); irq(); }
static void set_timer(u32 n) { timer = (n * unit) & 0xffff; }
static void wait_timer(void) { while (timer) tof(); }
static void wait_timer_click(void) { while (timer && !click_) tof(); }
static void music_fade(void) { int i; for (i = 0; i < 106; i++) { tof(); p_musicfade(i); } }

/* files and unpacking */
static void rd(u32 n, u32 at) { u32 i; if (n > BCDFV_SIZE - vpos) n = BCDFV_SIZE - vpos; for (i = 0; i < n; i++) buf[at + i] = V[vpos + i]; vpos += n; rev++; }
static void clear(u32 at, u32 n) { u32 i; for (i = 0; i < n; i++) buf[at + i] = 0; rev++; }
static void rle(u32 src, u32 dst) {
  rev++;
  for (;;) {
    u32 c = buf[src++], n, i; if (!c) return;
    n = (((c >> 1) - 1) & 0xffff) + 1;
    if (c & 1) { for (i = 0; i < n; i++) buf[dst++] = buf[src++]; }
    else { u8 v = buf[src++]; for (i = 0; i < n; i++) buf[dst++] = v; }
  }
}

/* palette */
static u32 colour(u32 off, int i) { return w16(U + H0 + off + 2 * i); }
static void show_work(void) { int i; for (i = 0; i < 32; i++) pal[i] = work[i]; rev++; }
static void load(u32 off) { int i; for (i = 0; i < 32; i++) pal[i] = (u16)colour(off, i); rev++; }
static void step(u32 off, int d) {
  int i;
  for (i = 0; i < 32; i++) {
    u32 w = work[i], v = colour(off, i), r = w & 0xf00, g = w & 0xf0, b = w & 0xf;
    if (r != (v & 0xf00)) r = (r + d * 0x100) & 0xffff;
    if (g != (v & 0xf0)) g = (g + d * 0x10) & 0xffff;
    if (b != (v & 0xf)) b = (b + d) & 0xff;
    work[i] = (u16)(r | g | b);
  }
}
static void fade_to(u32 off, int d) { int s; for (s = 0; s < 16; s++) { tof(); tof(); step(off, d); show_work(); } shown = 1; }
static void fade_out(void) {
  int s, i;
  for (s = 0; s < 16; s++) {
    tof(); tof();
    for (i = 0; i < 32; i++) { u32 w = work[i], r = w & 0xf00, g = w & 0xf0, b = w & 0xf; if (r) r -= 0x100; if (g) g -= 0x10; if (b) b--; work[i] = (u16)(r | g | b); }
    show_work();
  }
  shown = 0;
}

/* the blitter, ascending mode; the registers keep their values between blits like the chip's */
static struct { u32 con0, con1, adat; s32 amod, bmod, cmod, dmod; } bl;
static u32 rdw(u32 o) { return w16(buf + o); }
static void blit(u32 ap, u32 bp, u32 cp, u32 dp, u32 size) {
  u32 h = size >> 6, w = size & 63, x, y, ash = bl.con0 >> 12, bsh = bl.con1 >> 12, aold = 0, bold = 0; int m;
  if (!h) h = 1024;
  if (!w) w = 64;
  rev++;
  for (y = 0; y < h; y++) {
    for (x = 0; x < w; x++) {
      u32 a = bl.adat, b = 0, c = 0, as, bs, d = 0;
      if (bl.con0 & 0x800) { a = rdw(ap); ap += 2; }
      if (bl.con0 & 0x400) { b = rdw(bp); bp += 2; }
      if (bl.con0 & 0x200) { c = rdw(cp); cp += 2; }
      as = (((aold << 16) | a) >> ash) & 0xffff; aold = a;
      bs = (((bold << 16) | b) >> bsh) & 0xffff; bold = b;
      for (m = 0; m < 8; m++) if (bl.con0 & (1u << m)) d |= ((m & 4) ? as : ~as) & ((m & 2) ? bs : ~bs) & ((m & 1) ? c : ~c);
      if (bl.con0 & 0x100) { buf[dp] = (u8)(d >> 8); buf[dp + 1] = (u8)d; }
      dp += 2;
    }
    if (bl.con0 & 0x800) ap += bl.amod;
    if (bl.con0 & 0x400) bp += bl.bmod;
    if (bl.con0 & 0x200) cp += bl.cmod;
    dp += bl.dmod;
  }
}

/* text and transitions */
static void glyph(u32 col, u32 row, u32 ch) {
  s32 at = (s16)(row * 40 + col), g = S_FONT + (s16)(((ch - 0x20) & 0xffff) * 0x30); int p, r;
  rev++;
  for (p = 0; p < 6; p++) for (r = 0; r < 8; r++) buf[p * 8000 + at + 40 * r] = buf[g + p * 8 + r];
}
static void type(u32 off) {
  const u8 *p = U + H0 + off;
  for (;;) {
    u32 col = *p++, row, ch;
    if (col & 0x80) return;
    row = *p++;
    while ((ch = *p++) != 0) { glyph(col, row, ch); col = (col + 1) & 0xffff; tof(); tof(); tof(); }
  }
}
static void save_text(void) { int p, r, i; rev++; for (p = 0; p < 6; p++) for (r = 0; r < 55; r++) for (i = 0; i < 32; i++) buf[S_SAVE + p * 1760 + r * 32 + i] = buf[p * 8000 + 5404 + r * 40 + i]; }
static void slide(void) {
  const u8 *p = U + H0 + 0x109a; int pl;
  for (;; p += 2) {
    u32 row, h; tof(); row = w16(p); if (!row) return;
    h = ((55 - (row - 0x87)) << 6) + 0x10;
    bl.con0 = 0x09f0; bl.con1 = 0; bl.amod = 0; bl.dmod = 8;
    for (pl = 0; pl < 6; pl++) blit(S_SAVE + pl * 1760, 0, 0, pl * 8000 + ((row * 40 + 4) & 0xffff), h & 0xffff);
  }
}
static void dissolve(u32 src) {
  int s, p;
  for (s = 0; s < 16; s++) {
    u32 size, dst, so; p_beam();
    size = w16(U + H0 + 0x104c + 2 * s); dst = w16(U + H0 + 0xfec + 4 * s); so = w16(U + H0 + 0xfec + 4 * s + 2);
    bl.con0 = 0x07ca; bl.con1 = 0; bl.amod = 0; bl.bmod = 60; bl.cmod = 140; bl.dmod = 140; bl.adat = w16(U + H0 + 0x102c + 2 * s);
    for (p = 0; p < 6; p++) blit(0, src + p * 1980 + so, p * 8000 + dst, p * 8000 + dst, size);
  }
}
static void credit_blit(s32 y) {
  u32 src = 0, dst, size;
  if (y < 0) { src = -y * 30; size = (((0x99 + y) << 6) + 0xf) & 0xffff; dst = 4; }
  else { size = y >= 0x30 ? (((0x99 - (y - 0x2f)) << 6) + 0xf) & 0xffff : 0x264f; dst = (y * 40 + 4) & 0xffff; }
  bl.con0 = 0x59f0; bl.con1 = 0x5000; bl.amod = 0; bl.dmod = 10;
  blit(S_READ + src, 0, 0, 0x7d00 + dst, size);
}
static void credits(void) {
  s32 y = 199; int i; click_ = 0;
  for (;;) { for (i = 0; i < 6; i++) tof(); credit_blit(y); y--; if (click_) return; if (y == -153) break; }
  while (!click_) tof();
}
static void flash(void) { load(P_FLASH); set_timer(2); wait_timer(); load(P_CRYPT); set_timer(5); wait_timer(); }
static void ruin(void) { int i; for (i = 0; i < 32; i++) work[i] = 0xfff; show_work(); rle(S_READ, 0); clear(0x7d00, 8000); fade_to(P_RUIN, -1); }

static void epilogue(void) {
  u32 i;
  clear(0, 96000);
  rd(0x4eb0, S_READ); rle(S_READ, 0);
  fade_to(P_CONGRATS, 1);
  p_music(1);
  set_timer(200);
  rd(0x5067, S_FRAME); rle(S_FRAME, S_READ);
  click_ = 0; wait_timer_click();
  fade_out();
  for (i = 0; i < 48000; i++) buf[i] = buf[S_READ + i];
  rev++;
  clear(S_FRAME, 0x555 * 16);
  rd(0xb10, S_FONT);
  rd(0x2500, S_PANEL); rle(S_PANEL, S_READ);
  fade_to(P_A, 1);
  for (i = 0; i < 10; i++) {
    load(i < 9 ? PAGES[i][0] : P_D);
    dissolve(S_READ); type(TEXTS[i]); save_text();
    set_timer(120);
    if (i < 9) { rd(PAGES[i][1], S_PANEL); rle(S_PANEL, S_READ); }
    click_ = 0; wait_timer_click();
    dissolve(S_FRAME); slide();
  }
  fade_out(); music_fade(); p_music(5);
  clear(0, 96000);
  rd(0x6754, S_READ); rle(S_READ, 0);
  rd(0x678c, S_READ);
  p_music(4);
  fade_to(P_CRYPT, 1);
  p_cue(); flash(); p_cue(); flash(); p_cue(); ruin(); p_cue();
  p_music(5);
  set_timer(5); wait_timer();
  p_music(3);
  rd(0xa81, S_PANEL); rle(S_PANEL, S_READ);
  credits();
  if (shown) fade_out();
  music_fade(); p_music(5);
}

#ifdef TRACE
/* ------------------------------------------------------------------------------------------- the oracle's trace */
#include <stdio.h>
#include <stdlib.h>
static int np; static u32 press[64][2]; static char runk; static u32 runn, seen = ~0u, s_, q_, ls, lq; static int first = 1;
static u32 fnv(const u8 *b, u32 n) { u32 h = 0x811c9dc5, i; for (i = 0; i < n; i++) { h ^= b[i]; h *= 16777619u; } return h; }
static void sep(void) { if (!first) putchar(' '); first = 0; }
static void flush_(void) { if (runn) { sep(); printf("%c%u", runk, runn); runn = 0; } }
static void wait_(char w) {
  if (rev != seen) { u8 pb[64]; int i; seen = rev; for (i = 0; i < 32; i++) { pb[2 * i] = pal[i] >> 8; pb[2 * i + 1] = (u8)pal[i]; } s_ = fnv(buf, 48000); q_ = fnv(pb, 64); }
  if (s_ != ls || q_ != lq) { flush_(); sep(); printf("%c%08x.%08x", w - 32, s_, q_); ls = s_; lq = q_; }
  else { if (runn && runk != w) flush_(); runk = w; runn++; }
}
static void p_vblank(void) { wait_('t'); }
static void p_beam(void) { wait_('b'); }
static void p_music(int n) { flush_(); sep(); printf("m%d", n); }
static void p_musicfade(int i) { (void)i; }
static void p_cue(void) { flush_(); sep(); printf("c"); }
static int p_button(u32 n) { int i; for (i = 0; i < np; i++) if (n >= press[i][0] && n < press[i][1]) return 1; return 0; }
int main(int c, char **v) {
  FILE *f; int i;
  if (!(f = fopen(v[1], "rb")) || fread(U, 1, BCDFU_SIZE, f) != BCDFU_SIZE) return 2;
  if (!(f = fopen(v[2], "rb")) || fread(V, 1, BCDFV_SIZE, f) != BCDFV_SIZE) return 2;
  unit = atoi(v[3]) / 10;
  for (i = 4; i + 1 < c && np < 64; i += 2, np++) { press[np][0] = strtoul(v[i], 0, 10); press[np][1] = strtoul(v[i + 1], 0, 10); }
  epilogue(); flush_(); sep(); printf("x%u\n", vbn);
  return 0;
}
#else
/* ------------------------------------------------------------------------------------------- inside crypt.exe */
#define FN(a, t) (*(t)(a))
#define G16(a) (*(volatile s16 *)(a))
#define STD __attribute__((stdcall))
#define g_fopen FN(0x427357, void *(*)(const char *, const char *))
#define g_fread FN(0x4273bc, u32 (*)(void *, u32, u32, void *))
#define g_malloc FN(0x42709c, void *(*)(u32))
#define g_button FN(0x403310, s16 (*)(u32))
#define g_lock FN(0x403bc0, void (*)(void))
#define g_unlock FN(0x403bd0, void (*)(void))
#define g_flip FN(0x403d20, void (*)(void))
#define g_blit240 FN(0x403be0, void (*)(s32, s32))
#define g_fill FN(0x40cc10, void (*)(u32, u32, u32, u32, u32))
#define g_palette FN(0x403220, void (*)(const u8 *, s32, s32, s32, s32, s32))
#define SURFACE(i) (((void ***)0x469998)[i])
typedef void STD sleep_t(u32); typedef void *STD loadlib_t(const char *); typedef void *STD getproc_t(void *, const char *); typedef u32 STD time_fn(void);
typedef s32 STD lock_t(void *, void *, void *, u32, void *); typedef s32 STD unlock_t(void *, void *);
typedef u32 STD wopen_t(void **, u32, void *, u32, u32, u32); typedef u32 STD whdr_t(void *, void *, u32); typedef u32 STD wctl_t(void *); typedef u32 STD wvol_t(void *, u32);
#define k_sleep (*(sleep_t **)0x42e0ec)
#define k_loadlib (*(loadlib_t **)0x42e084)
#define k_getproc (*(getproc_t **)0x42e088)
#define w_time (*(time_fn **)0x42e208)
#define BASE 16              /* the picture's 64 colours sit at palette entries 16..79, clear of the system colours a window keeps */

static u32 vb, next_ms, beams, song_c, drawn = ~0u;
static u8 rgb[768];

static void present(void) {
  u32 dd[27]; void **s; u8 *d; u32 pitch, i, x, y; int p;
  if (rev == drawn) return;
  for (i = 0; i < 64; i++) {      /* extra half-brite: the second 32 at half brightness, on the 4-bit guns */
    u32 c = pal[i & 31], h = i >> 5; u8 *q = rgb + 3 * (BASE + i);
    q[0] = (u8)((((c >> 8) & 15) >> h) * 17); q[1] = (u8)((((c >> 4) & 15) >> h) * 17); q[2] = (u8)(((c & 15) >> h) * 17);
  }
  g_lock();
  s = SURFACE(G16(0x4699a4));
  for (i = 0; i < 27; i++) dd[i] = 0;
  dd[0] = 0x6c;
  if (((lock_t *)((void **)s[0])[25])(s, 0, dd, 1, 0) == 0) {
    pitch = dd[4]; d = (u8 *)dd[9];
    for (y = 0; y < 200; y++, d += pitch) for (x = 0; x < 40; x++) {
      u32 o = y * 40 + x; int b;
      for (b = 0; b < 8; b++) { u32 v = 0; for (p = 5; p >= 0; p--) v = (v << 1) | ((buf[p * 8000 + o] >> (7 - b)) & 1); d[x * 8 + b] = (u8)(BASE + v); }
    }
    ((unlock_t *)((void **)s[0])[32])(s, 0);
    g_palette(rgb, 0, 256, 0, 1, 1);
    g_flip();
    drawn = rev;
  }
  g_unlock();
}
static void p_vblank(void) {
  u32 now; present();
  next_ms += 20; now = w_time();
  if ((s32)(now - next_ms) > 250) next_ms = now;             /* held up (a dragged window): go on from here */
  while ((s32)(next_ms - w_time()) > 0) k_sleep(1);
  vb++;
}
static void p_beam(void) { if (++beams % 3 == 0) p_vblank(); }
static int p_button(u32 n) { (void)n; return g_button(1) || g_button(2); }

/* the crypt's cue: song C's player tick inside one of these ranges (of 324; one tick = 1,566,650 / 709,379 blanks) */
static const u16 CUES[4][2] = { { 30, 36 }, { 120, 126 }, { 168, 180 }, { 222, 324 } };
static int in_cue(u32 k) { int i; k %= 324; for (i = 0; i < 4; i++) if (k >= CUES[i][0] && k < CUES[i][1]) return 1; return 0; }
static void p_cue(void) {
  u32 t = (vb - song_c) * 709379u, ticked = t / 1566650u, k, until;
  if (ticked && in_cue(ticked - 1)) return;
  for (k = ticked; !in_cue(k); k++) ;
  until = vb + ((k + 1) * 1566650u - t + 709378u) / 709379u;
  irq();
  for (;;) { p_vblank(); if (vb >= until) return; irq(); }
}

/* music: ending-<a|b|c>.pcm = "BCPM", rate, loop start, loop end (bytes), then 16-bit stereo; played through waveOut (no file, no sound) */
typedef struct { void *data; u32 len, rec, user, flags, loops, next, res; } WHDR;
static struct { wopen_t *open; whdr_t *prep, *write; wctl_t *reset; whdr_t *unprep; wctl_t *close; wvol_t *vol; } wo;
static void *wave; static WHDR hdr[2]; static struct { u8 *pcm; u32 rate, from, to; } song[3];
static void load_song(int i) {
  static char name[] = "ending-a.pcm"; u32 h[4]; void *f;
  name[7] = (char)('a' + i);
  if (!(f = g_fopen(name, (const char *)0x4304b4))) return;
  if (g_fread(h, 1, 16, f) != 16 || h[0] != 0x4d504342 || h[2] >= h[3] || h[3] > 0x8000000 || ((h[2] | h[3]) & 3)) return;
  if (!(song[i].pcm = g_malloc(h[3]))) return;
  if (g_fread(song[i].pcm, 1, h[3], f) != h[3]) { song[i].pcm = 0; return; }
  song[i].rate = h[1]; song[i].from = h[2]; song[i].to = h[3];
}
static void music_init(void) {
  static const char *const N[7] = { "waveOutOpen", "waveOutPrepareHeader", "waveOutWrite", "waveOutReset", "waveOutUnprepareHeader", "waveOutClose", "waveOutSetVolume" };
  void *dll = k_loadlib("winmm.dll"); int i; if (!dll) return;
  for (i = 0; i < 7; i++) if (!(((void **)&wo)[i] = k_getproc(dll, N[i]))) { wo.open = 0; return; }
  for (i = 0; i < 3; i++) load_song(i);
}
static void stop_song(void) {
  int i; if (!wave) return;
  wo.reset(wave);
  for (i = 0; i < 2; i++) if (hdr[i].flags & 2) wo.unprep(wave, &hdr[i], sizeof(WHDR));
  wo.vol(wave, 0xffffffff); wo.close(wave); wave = 0;
}
static void start_song(int n) {
  struct { u16 tag, ch; u32 rate, bps; u16 align, bits, cb; } fmt; int i;
  stop_song();
  if (!wo.open || !song[n].pcm) return;
  fmt.tag = 1; fmt.ch = 2; fmt.rate = song[n].rate; fmt.bps = song[n].rate * 4; fmt.align = 4; fmt.bits = 16; fmt.cb = 0;
  if (wo.open(&wave, 0xffffffff, &fmt, 0, 0, 0)) { wave = 0; return; }
  wo.vol(wave, 0xffffffff);
  for (i = 0; i < 2; i++) {
    WHDR *h = &hdr[i];
    h->data = song[n].pcm + (i ? song[n].from : 0); h->len = i ? song[n].to - song[n].from : song[n].from; h->rec = h->user = h->flags = h->loops = h->next = h->res = 0;
    if (!h->len || wo.prep(wave, h, sizeof(WHDR))) continue;
    if (i) { h->flags |= 4 | 8; h->loops = 0xffffffff; }      /* WHDR_BEGINLOOP | WHDR_ENDLOOP */
    wo.write(wave, h, sizeof(WHDR));
  }
}
static void p_music(int n) { if (n == 4) song_c = vb; if (n == 5) stop_song(); else start_song(n == 1 ? 0 : n == 3 ? 1 : 2); }
/* the overlay lowers the four track volumes (256 at first) by 2 a frame */
static void p_musicfade(int i) { u32 v; if (!wave) return; v = (u32)(256 - 2 * (i + 1)) * 0xffff >> 8; wo.vol(wave, v | (v << 16)); }

static int load_file(const char *name, u8 *to, u32 n) { void *f = g_fopen(name, (const char *)0x4304b4); return f && g_fread(to, 1, n, f) == n; }

/* 1 = the epilogue ran; 0 = the user's two files are not there (the caller shows the closing page instead) */
int ending(void) {
  if (!load_file("bcdfu", U, BCDFU_SIZE) || !load_file("bcdfv", V, BCDFV_SIZE)) return 0;
  if (w16(U + 2) != 0x3f3 || w16(U + 0x16) != 0x2034 / 4) return 0;
  music_init();
  g_lock(); g_palette(rgb, 0, 256, 0, 1, 1); g_fill(0, 0, 320, 240, 0); g_blit240(G16(0x4699a4), 0); g_unlock();   /* all black, the rows under the picture too */
  unit = 5; vb = 1; next_ms = w_time();
  epilogue();
  present();
  return 1;
}
#endif
