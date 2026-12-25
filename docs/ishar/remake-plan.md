# Silmarils remakes: Crystals of Arborea and Ishar 1-3

Started 2026-12-25. Goal for every title: a full playable remake, not a walker.
Open work is in `docs/ishar/TODO.md` (rows `ishar-remake-*`).

## Approach

The four games are ALIS script bytecode on a small virtual machine inside each game's executable. The remake runs
the user's own scripts on our TypeScript VM (`docs/remake-architecture.md`, "Engine script bytecode in play"). What
has to be reimplemented is the interpreter and its host services, not the games' logic. Scripts are unpacked from
the user's files by an offline tool into gitignored `public/assets/`; nothing is unpacked in play.

The VM is ported from the disassembly of the user's Ishar 1 interpreter (`data/ishar/amigaaga/T.X`). No third-party
source is used in `tools/ishar/vm/`; opcode names follow the naming already used in the repo's disassembler.

## Layout

| Path | What |
|---|---|
| `tools/ishar/vm/` | the VM: memory, operands, opcodes, loader, scheduler, screen redraw, static script walk (`decode.ts`), census (`census.ts`), the `0xA1` unpacker |
| `tools/ishar/vm_oracle/` | Unicorn harness: single instructions and redraws (`gen_vectors.py`), whole frames (`lockstep.ts`), the unpacker (`unpack_check.py`) |
| `tools/ishar/amigaaga/vm-extract.ts` | offline script extractor (Ishar 1) |
| `tools/ishar/remake/` | Ishar 1 engine on the shell contract: machine, bitmap drawing, engine, view, shell entry |

Commands, from the repo root:

```
npx tsx tools/ishar/amigaaga/vm-extract.ts           # public/assets/ishar/amigaaga/vm/scripts.json
npx vitest run tools/ishar/vm tools/ishar/remake --maxWorkers=1
npx tsx tools/ishar/vm/census.ts
npx tsx tools/ishar/remake/script-play.ts --load boot wait:9800 --save start shot:start   # scripted play, kept states
npx tsx tools/ishar/vm_oracle/lockstep.ts --load start --every 4 click:285x82 wait:200   # whole frames
npx tsx tools/ishar/vm_oracle/blit.ts --part 1/3     # every bitmap against the original routines (--null)
cd tools/ishar/vm_oracle && ../../mm2/rules_oracle/.venv/bin/python gen_vectors.py
```

The older walkers and the alis-based oracle (`tools/ishar/oracle/`) are untouched; the VM does not build on them.

## Verification

| What | Method | Result 2026-12-25 |
|---|---|---|
| Opcodes and operands (Ishar 1) | single instructions under Unicorn against synthetic state: registers, memory writes, calls | 4,196 vectors, all equal; 229 of 230 opcodes (`45`, script load, only by whole frames). Null control: each handler swapped for its neighbour's fails over 95% of the telling vectors |
| Screen redraw | same, whole redraw routine | about 360 vectors |
| Whole frames | the original runs one pass over all entities from the VM's own memory image (user's data, scratch only); memory and draw calls compared | all compared passes equal: intro and start; script loads; name entry, save and load; talking, character sheet, map (every pass), an attack on three orcs through the party's death (every 2nd and 8th pass), a walk (every 10th). Null control: 1 flipped byte, 5 of 5 frames reported (first round's tool) |
| Bitmap drawing | every bitmap of the 98 scripts: the original converts it as the loader does and draws it (`0x17A4`, `0xD886`, blitter modelled), five placements each, picture against `Screen.blit` | 8,040 of 8,040 equal. Null control: 163 of 165 reported (two pictures show nothing) |
| The game's own save and load | engine test: disk menu, save under a made-up name, turn, load; the emulated disk answers the free-space question as an empty 880 KB floppy | passes (file written, 5,216 bytes; facing restored) |
| Unpacker | original routine on the user's 98 scripts | 98 equal, except 14 bytes past the end of the packed data, which are whatever the buffer held before (undefined in the original) |
| Static walk | every Ishar 1 script from its three header entries | 98 of 98 without failure, 33,971 instructions, 100 opcodes, all implemented. Null control: entries moved one byte give up 107 paths |

Not verified: frame pacing (the original is slower than one frame per vertical blank when it has much to draw;
the remake is not), the vertical blank handler as a whole (ported from reading `0x145A`), sound. Not played:
entering a building, resting, the typed-line operands `b0` / `b1`.

## What the original does that looks like a mistake

- Loading a script adds the low nibble of a bitmap's bank byte to its pixels sixteen bits at a time, so carries
  run between neighbouring pixels; see-through pictures add only to non-empty pixels (`0x17A4`).
- An opaque four-bit picture drawn off a 16-pixel boundary puts bit 6 of its colour up to 15 pixels too far left
  (routine `0xD578` loses the shift).

Both are reproduced in `remake/screen.ts`.

## Input and time as read from the executable

- Vertical blank (`0x145A`): counts frames for the script loop (`b5ef`, against the game's delay `b5ee`), steps a
  palette fade, reads the mouse and keeps a button press latched for up to 40 frames or until the pointer is
  handled.
- Keys (`0x20A8`): the newest held key through a French keyboard table (`0x3C06`); the blocking read `0x1E76`
  waits for a press and its release. The remake sends raw codes for keys that print nothing and, its own choice,
  the typed character for the others.
- A script that waits for input inside one pass (name entry) is run again from the pass's start with the answers
  recorded so far, once per frame, until it goes through.
- The movement pad: top row sidestep left (266,80), forward (285,82), sidestep right (303,80); bottom row turn
  left (266,108), back (285,112), turn right (303,108).

## Per title

Census 2026-12-25 (`census.ts`). "Differs" = handlers that do not disassemble the same as Ishar 1's, so Ishar 1's
vectors say nothing about them.

| Title | Scripts | Walk failures | Opcodes used | Used and differing | Notes |
|---|---|---|---|---|---|
| Ishar 1 | 98 | 0 | 100 | 0 | without vectors: `45` (load) |
| Ishar 2 | 137 | 4 paths, all opcode `e6` | 106 | 6 (`55 56 68 94 be d8`) | interpreter table at `T.X+0x53fe`, dispatch `+0x5850` |
| Ishar 3 | 136 | 81 paths | 115 | 27 | 262 opcodes; new operand code `b8`, opcodes above `e5` (table `START+0x5b72`, dispatch `+0x601a`) |
| Crystals | 42 | 0 | 97 | 29 | older interpreter, 223 opcodes (`T.X+0x1b84`, dispatch `+0x1fac`); walking without failure does not show its operands are laid out the same |

Order: **Ishar 1** (the source of the VM, smallest gap), **Ishar 2** (six handlers and `e6`), **Ishar 3** (new
operand kinds, more opcodes), **Crystals** (the earliest interpreter, the most handlers to re-check).

What one VM covers: memory model, expressions, control flow, entities, sprites, projection and the redraw. What
varies per title, to be expressed as a title profile rather than forks: global addresses (`layout.ts` is Ishar 1's),
handler differences, the main script's specification block, script header details, screen modes and bitmap types,
data file names, the start-up flags the executable sets.

## The machine as modelled

- One flat memory: the interpreter's data hunks as AmigaOS loads them (so globals have the original's initial
  values), script memory from `0x20000`, sized by the main script's specification block (several megabytes).
- One step is one video frame. The script loop runs when the frame counter has reached the game's own delay.
- One picture buffer of palette indices, 320 x 200; the original's two screens and their copies are not modelled.
- Palette: four bytes per colour (R, G, unused, B), seven bits each.
- A save is the memory difference from a fresh start (with the loaded scripts' stored data put in first), the
  picture, open file and input state: about 150 KB of JSON.
- The game's disk: files the scripts write (its own saved games) are kept in the shell's store for the title; the
  user's files are never written.

## Rounds

1. (done) VM, verification, extractor, Ishar 1 boots into the game in Node tests.
2. (done) Ishar 1 in the shell, input read from the executable, the game's own save and load, bitmap drawing
   equal to the original, whole frames through talk, sheet, map and a fight.
3. Sound and music (below), the enhanced shared screens if wanted, a full play audit of Ishar 1.
4. Ishar 2: title profile, the six handlers, opcode `e6`, vectors for them, extractor, lockstep.
5. Ishar 3: the new operand kinds and opcodes; its `amiga` and `amigaaga` builds.
6. Crystals.

## Risks

- The film opcodes `e3`-`e5` are right for constant operands only (the original writes elsewhere otherwise).
- Handlers never reached by the recorded play are only as good as their synthetic vectors, which sample states.
- Scripts that wait on the raster or on sound completing may stall or run too fast without those services.
- The original reads uninitialised or stale memory in places (the unpacker's tail is one); equality with the
  original then depends on history we may not reproduce.
- Copy protection: whether any title asks a question during play is not yet looked at. No answer is to be decoded,
  written or logged; where a check sits may be noted.

## Sound and music

Nothing plays yet and no extractor was checked. Leads, all hypotheses: scripts start samples with opcodes `9d` /
`9e` (resource types 1 and 2) and music with `95` / `ac` (type 4) from resources inside script files; `blanc.snd`
is a silent or filler sample; Ishar 3 has `MUSIC1.DO` / `MUSIC2.DO`. The replay routine in the executable is the
thing to read.
