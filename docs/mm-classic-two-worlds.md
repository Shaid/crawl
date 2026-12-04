# Two worlds: one party between VARN and CRON, revised on canonical ground (design, 2026-12-04)

This page revises the "two worlds" section of `docs/mm-classic-ui-design.md` (section 6). That section was written when no canonical import was known. There is one: the DOS release of Might and Magic II converts MM1 characters itself.

Evidence:
- The converter, its UI flow and its field rules: `docs/mm1/mm1-vs-mm2.md` section 1. It is harness-verified and ported as `tools/mm2/import-mm1.ts`.
- MM1's ending and its Gates cell: section 2 of the same page.

This page keeps the faithful parts exactly as the games do them, and marks everything else as invented.

## 1. What is canonical and what is invented

| Part | Status | Evidence |
|---|---|---|
| Each world's rules, maps, events and endings | **faithful** | each title's verified rules |
| MM1's ending marks finished characters (`+0x7D = 0xFF`, +500,000 XP for members with bit 6) and returns the party to Sorpigal | **faithful** | `ASTRAL.OVR` handler 0xF5EA (mm1-vs-mm2 2.2) |
| The Gates cell on overland B1 (4,7) shows the gates opened when a member is finished | **faithful (narrative only)** | `AREAB1.OVR` handler 0xF534; it moves nobody (mm1-vs-mm2 2.1) |
| MM1 -> MM2 character conversion | **faithful** | MM2 DOS `1MENU2.OVL` CODE 0x913A, harness (mm1-vs-mm2 1.4, 1.6) |
| Where the converted characters go (slots 6..23, slots 0..5 reset to the stock six, world state reset) | **faithful** (original mode); a non-destructive placement is a remaster option | mm1-vs-mm2 1.2, code |
| Crossing *inside play* at the Gates cell (instead of from MM2's title menu) | **invented placement** of a canonical operation | the canonical crossing is out of game |
| MM2 -> MM1 return | **invented** | no MM1 import, no MM2 export (census, mm1-vs-mm2 2.4) |
| Shadow records, the stash, the combined save | **invented** | none |

The mode stays opt-in and needs both titles' files. Detection needs MM1's `ROSTER.DTA` / `MM.EXE` set, and MM2's DOS `MM2.EXE` for the converter's tables. The Amiga MM2 has no converter, so the two-worlds mode needs **the DOS MM2 executable** even when the MM2 world itself runs from the Amiga data. Section 6 covers the alternative.

## 2. VARN -> CRON (faithful)

### 2.1 Trigger

Two entry points, both running the same canonical converter:

1. **MM2's title menu (original placement).**
   - A "transfer characters" item in the MM2 front end takes an MM1 roster: the MM1 world's current roster in the combined save, or a user-supplied `ROSTER.DTA`.
   - This is exactly the DOS flow: it works on any MM1 character, finished or not.
2. **The Gates cell (in-play placement, invented).**
   - When the MM1 engine runs `AREAB1.OVR`'s handler 0xF534 and takes its "gates open" path (a member with +0x7D bit 7), the wrapper offers the crossing after the handler's own key wait.
   - The handler's bytes run unchanged. The offer is an extra prompt drawn by the remake and labelled non-canonical.
   - Without a finished member the cell does what MM1 does and nothing more.

### 2.2 Conversion

- `convertMm1(mem, src)` from `tools/mm2/import-mm1.ts`, run on a DGROUP image of the user's DOS `MM2.EXE` (`DosDsMem`).
- Bit for bit what the game does, including the quirks:
  - the level cap of 6 or 7;
  - XP set to the threshold;
  - 1,000 gold, 100 gems, 40 food;
  - no items;
  - age capped at 30;
  - the unsigned-bonus SP windfall, which lasts until the first rest;
  - MM1's spell-level rule.
- **Remaster option (off by default):** "carry more". It is a *post-pass* on top of the canonical record, never a different converter. It may move MM1 gold and gems into the stash (section 4), never into the MM2 record, so MM2's economy is unchanged.

### 2.3 Placement

| Mode | What happens |
|---|---|
| Original | as the game does it: slots 0..5 = the six stock MM2 characters, slots 6..23 cleared, converted character i in slot `6 + record[0x7E]`, the party emptied, the 60 x 32-byte per-screen state reset; a fresh MM2 world in effect |
| Remaster (default for two-worlds) | converted characters go into **free** roster slots (in MM1 roster order). Existing MM2 characters, the party and world state are kept, and no stock characters are reloaded. A full roster refuses the crossing for the extra characters (MM2 itself only prints a message when the roster is full, MM2 §14.2) |

In both modes:
- Arrival is MM2 town 1 (`+0x0B = 1`), outside the party, as the converter writes.
- The wrapper then adds the travellers to the party through MM2's harnessed `rosterToggle` (`tools/mm2/rules5.ts:809`), so the 6-character limit applies.

## 3. CRON -> VARN (invented; inverting the converter with shadow records)

The forward converter loses information and resets most of the record. An inverse cannot be derived from the MM2 record alone. The design therefore keeps a **shadow**: the full 127-byte MM1 record as it was at the crossing, plus its MM1 roster index and its stash. The return merges what the character *did* in CRON into that shadow.

### 3.1 Who may return

- A character whose **home is VARN** (it has a shadow) returns to its own MM1 roster slot.
- A native MM2 character has no MM1 shadow.
  - Option A (default): refused.
  - Option B (toggle): a synthetic MM1 record built by section 3.2 from a zero shadow, placed in the first free MM1 slot. Ninja and Barbarian are refused, because MM1 has no such classes. (Mapping them to Robber and Knight is possible as a further toggle; the MM2 shadow keeps the real class.)
- Dead, stoned or eradicated members cannot cross in either direction. The canonical converter clears conditions, so crossing must not become a free resurrection.

### 3.2 Field rules (MM2 guest -> MM1 home)

"Gained" means the MM2 value minus the value the forward converter wrote at the crossing (kept with the shadow as `arrival`).

| MM1 field | Rule | Why |
|---|---|---|
| name, sex, race, class, creation alignment `+0x11` | from the shadow | the forward pass only reformats them; the MM1 name has 15 characters |
| current alignment `+0x12` | MM2 alignment `+0x0D` + 1 | alignment can change in CRON |
| 7 base stats | `shadow + max(0, MM2 stat - arrival stat)`, written to base and current | permanent stat gains in CRON (fountains, items with stat bonuses removed first) carry home; the forward cap at 20 must not lower a higher MM1 stat |
| level | `shadow level + levels gained in MM2` | the forward cap (6 / 7) is undone; training done in CRON counts |
| per gained level | run MM1's own **verified training commit** (`tools/mm1/rules.ts:297` `levelUp`) once per level, with its gold check bypassed (an invented call, flagged), on the remake's RNG | HP gain, age +1, thief byte +2 and spell level exactly as MM1 would have done them |
| XP | `max(shadow XP, MM1 threshold of the new level)`, through `xpThreshold` (`rules.ts:233`) | the mirror of the forward rule "XP = threshold" |
| HP / SP | after the training runs: HP = max HP; SP from MM1's `maxSp` (`world.ts:1090`) | MM1's rules recompute; MM2 values do not translate |
| resistances | from the shadow | MM1 resistances are race-fixed and the forward pass capped them |
| thief byte `+0x6C` | shadow, plus the training runs' +2 per level | as above |
| age | `shadow age + years spent in CRON` (MM2 `+0x21` minus its arrival value), cap 255 | the forward pass capped age at 30; time in CRON is real time for the character |
| gold, gems, food | MM2 values, clamped to MM1 widths (gold 24-bit, gems 16-bit, food 40); the forward pass's 1,000 gold and 100 gems are **not** subtracted | a policy choice: the money was earned or granted in CRON |
| items | MM1 items from the shadow's stash come back; MM2 items stay in CRON's stash ("held in the other world") | no canonical item mapping exists; an identity table is optional and must be reviewed per id |
| conditions | cleared (both directions) | mirrors the canonical converter |
| quest / award / worthiness bytes `+0x6D..+0x7D` | from the shadow, untouched | each world's story state stays in that world |
| `+0x7E` | the home slot index | MM1 uses it as the roster index |

Leaving CRON keeps an **MM2 shadow** of the guest record. It holds the quest, award and guild bytes, the spell book, the MM2 items and the class for Ninjas and Barbarians. A later crossing back to CRON restores it instead of re-running the canonical converter:
- The canonical converter runs **once per character**, on its first crossing.
- Later crossings apply the same "gained since arrival" merge in the other direction: levels gained in VARN are run through MM2's verified training (`tools/mm2/rules.ts:564` `train`, hall chosen by the wrapper) with the cost waived. Stats and money follow the table above, mirrored.

### 3.3 What the player sees

- A round trip loses nothing the player did not change.
- Progress made in either world follows the character, through the target world's own training rules.
- The canonical first crossing still applies its losses and resets (no items, the money reset, the level cap). This is what the game did; remaster mode softens it only through the stash.

## 4. Shadows, stash and saves

- **Combined save:**
  - `{ active, mm1: Mm1Save, mm2: Mm2Save, home: { [memberId]: { world, mm1Shadow?, mm2Shadow?, arrival } }, stash: { mm1: Item[], mm2: Item[] }, crossings: Log[] }`;
  - MM1 as an image diff (port study 2) and MM2 as its own save;
  - shadows as raw record bytes (the user's own characters, not retail data).
- **The stash** holds item ids with charges, per world. It is shown as "held in the other world" and given back when the owner returns to that world.
- **The converter's tables are read from the user's `MM2.EXE` at load.** Nothing from the executable is committed or saved.

## 5. Gating and balance

- The canonical crossing has **no story gate**. Any MM1 character imports, and finishing MM1 only raises the level cap to 7. The two-worlds mode keeps that at the title-menu entry point.
- The in-play Gates placement uses MM1's own test (a member with +0x7D bit 7), so it is gated by MM1's ending.
- The canonical level cap and the reset of money and items are MM2's own balance answer for imported heroes. No rule is altered.
- The return trip runs the target world's real training per level. A character cannot arrive stronger than that world's own progression would make it at that level.
- MM2's calendar and MM1's rest counter stay per world. Ageing follows the character (section 3.2).
- MM2's elemental-plane and time-travel screens, and any screen with attrib +0x1A bit 4, never host an invented crossing (unchanged from the UI design doc 6.2).

## 6. Without the DOS MM2 executable

- If only the Amiga MM2 is present, the converter's DGROUP tables are unavailable.
  - The tables involved are small (a few hundred bytes: stat bonus, HP per level, XP rows, class flags, spell-book bytes, the C runtime ctype table).
  - Committing them would mean committing retail data, which the project does not do.
- Options:
  1. Disable the MM1 -> MM2 crossing and say why.
  2. Build the tables from the Amiga executable where identical tables exist. The XP rows are present there as MM2's main table; the stat bonus used by the import is **not**, so this cannot be exact.
- Option 1 is the default. Option 2 would be graded `code`, never `harness`.

## 7. Engine wiring (unchanged from the UI design doc 6.4, with these changes)

- The wrapper's crossing step calls `convertMm1` for a first crossing and the shadow merge (3.2) otherwise.
- MM1's training commit and MM2's `train` are called as the verified routines. The waived cost is the only invented input, and it is logged in the crossing record.
- `coverage()` rows:

  | Row | Grade |
  |---|---|
  | MM1 -> MM2 converter | `harness` |
  | Roster placement, original mode | `code` |
  | Remaster placement | `stub` (invented) |
  | Return trip, shadows, stash | `stub` (invented) |

## 8. Open

- `mm2-dos-rules-parity`: harness a few DOS MM2 routines against the Amiga ports before a DOS-only player is promised identical rules.
- Which MM1 items, if any, deserve an identity row to MM2 items (review per id; never by name similarity alone).
- Whether the title-menu crossing should accept an *external* `ROSTER.DTA`, as the DOS game does, or only the combined save's MM1 world.
