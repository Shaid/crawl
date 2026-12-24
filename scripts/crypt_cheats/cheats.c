/*
 * A cheat menu for the restored Black Crypt Windows demo (scripts/patch_crypt_exe_add_cheats.py links it into a section of a copy of crypt.exe).
 * It opens from a new last line of the game menu (Esc) and uses the game's own menu routines. This project's own addition: nothing of it is in the
 * original game. All switches are off when the program starts and are not saved.
 *
 * Character records: 4 x 0xA8 at 0x474828, the Amiga layout (docs/blackcrypt/amiga/game-rules.md 1.1).
 */
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef signed short s16; typedef signed int s32;

#define FN(a, t) (*(t)(a))
#define g_page FN(0x402b40, u32 (*)(u32))
#define g_fill FN(0x40cc10, void (*)(u32, u32, u32, u32, u32))
#define g_title FN(0x402800, void (*)(const char *, u32))
#define g_line FN(0x4027d0, void (*)(const char *, u32))
#define g_show FN(0x402860, void (*)(void))
#define g_pick FN(0x402a90, u32 (*)(u32))
#define g_hide FN(0x402880, void (*)(void))
#define g_rand FN(0x40cbb0, u32 (*)(u32))
#define g_vitals FN(0x424bf0, void (*)(u32, s32, s32, s32))
#define g_scan FN(0x416f30, void (*)(void))
#define REC(k) ((u8 *)0x474828 + 0xa8 * (k))
#define W(p, o) (*(s16 *)((p) + (o)))
#define STAT_BONUS ((s16 *)0x434e64)
enum { HP = 0x4e, MAXHP = 0x50, LEVEL = 0x5e, CON = 0x67, DISEASE = 0x97, POISON = 0x9a, XP = 0xa0, LEVEL_CAP = 20 };

/* read by the hooks */
u8 cheat_health, cheat_food, cheat_spells, cheat_blows;

/* the new line of the game menu (rows go in twos from 8) */
void cheat_menu_line(void) { g_line("CHEATS", 20); }

static void heal(void) {
  int k;
  for (k = 0; k < 4; k++) { u8 *r = REC(k); if (W(r, HP) > 0) { W(r, HP) = W(r, MAXHP); r[DISEASE] = 0; r[POISON] = 0; } }
}
/* as the game's own level tablet (0x4235e5): the experience of one level, and the hit points of a normal level-up */
static void level_up(void) {
  int k;
  for (k = 0; k < 4; k++) {
    u8 *r = REC(k); s32 hp;
    if (W(r, HP) <= 0 || r[LEVEL] >= LEVEL_CAP) continue;
    *(u32 *)(r + XP) += 1u << (r[LEVEL] + 7);
    r[LEVEL]++;
    hp = (s32)(g_rand(9) & 0xffff) + STAT_BONUS[r[CON]] + 7;
    W(r, HP) += (s16)hp; W(r, MAXHP) += (s16)hp;
  }
}

static void line(const char *name, int on, u32 row) {
  char s[24]; int i = 0; const char *p = on ? "ON" : "OFF";
  while (*name) s[i++] = *name++;
  while (i < 18) s[i++] = ' ';
  while (*p) s[i++] = *p++;
  s[i] = 0; g_line(s, row);
}
static void cheats(void) {
  for (;;) {
    u32 r;
    g_fill(0, 0, 320, 200, 0);
    g_title("CHEATS", 5);
    line("INFINITE HEALTH", cheat_health, 8);
    line("NO FOOD OR REST", cheat_food, 10);
    line("ENDLESS SPELLS", cheat_spells, 12);
    line("ONE HIT KILLS", cheat_blows, 14);
    g_line("HEAL THE PARTY", 16);
    g_line("GAIN A LEVEL", 18);
    g_line("BACK", 20);
    g_show(); r = g_pick(7) & 0xffff; g_hide();
    switch (r) {
      case 1: cheat_health ^= 1; break;
      case 2: cheat_food ^= 1; break;
      case 3: cheat_spells ^= 1; break;
      case 4: cheat_blows ^= 1; break;
      case 5: heal(); break;
      case 6: level_up(); break;
      default: return;
    }
  }
}
/* the game menu with the new line */
u32 cheat_game_menu(u32 page) { for (;;) { u32 r = g_page(page) & 0xffff; if (r != 7) return r; cheats(); } }

/* every 16 ticks, in place of the game's monster scan 0x416f30, which it goes on to: keep the living topped up (the tick redraws them right after) */
void cheat_tick(void) {
  int k;
  for (k = 0; k < 4; k++) {
    u8 *r = REC(k);
    if (W(r, HP) <= 0) continue;
    if (cheat_health) W(r, HP) = W(r, MAXHP);
    if (cheat_food) g_vitals(k, 10000, 5000, 5000);   /* clamps, and lifts the tired penalty as the game does */
  }
  g_scan();
}
