---
title: "Liberation: Captive II — Status & Open Work"
description: "What is solved and what remains open for Liberation: Captive II (CD32): the generated city, interiors, walls and movement are done; people, droids, missions and fights are open."
---

One world's streets and buildings can be explored in our viewer. The game that
happens in them is open. The working list is in the
[repository](https://github.com/Shaid/crawl/blob/main/docs/liberation/TODO.md).

| Area | What we know | How sure |
|---|---|---|
| City generation | Runs from a seed; 9 zones of world 0 exported | Byte-identical on repeat runs |
| Interiors | 1,030 buildings exported | Made by the game's own generator |
| Wall banks (71 files) | 152 pieces each, mask last | Confirmed, 71 of 71 |
| Street and interior walls | Whole view | Equal byte for byte in 3,300 and 7,920 views |
| Movement, stairs, falls | City and indoors | Equal over 111,292 commands |
| Doors, lifts, furniture | Drawn offline by the game's libraries, layered over the walls | 1,200 views equal; 15 buildings of one zone exported so far |
| Palette | In the main program | Read from the code |
| 3D object files (40) | Chunks found | Contents not decoded |
| People, droids, weapons, missions, shops, clock | Some routines located | Not ported |
| Sound, animation, text | Standard formats | Not exported |

## Open questions

- How does the world number change as missions are done?
- What do keys do, and how do doors open over time?
- What happens at the edge of a zone? The game moves the party to a neighbour by
  a small table; our viewer stops.
- How are the street's doors, signs and people drawn?
- Why do two buildings never finish generating in our emulator?
- Can we rewrite the three generators ourselves?
