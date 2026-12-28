---
title: Game Rules
description: Black Crypt's rules as the program has them - classes, experience, chance to hit, spells without points, food and energy - read from the Amiga code and compared with it.
---

The manual tells the story; the program has the numbers. Most of the rules below
were rewritten and compared with the original 68000 routines. Parts marked *read*
come from reading the code only. [How we check](/method/) explains the difference.

## Time and chance

- The dungeon runs in ticks of 8 screen refreshes: **160 ms** on a PAL Amiga,
  about 167 ms on an NTSC one. So an American Amiga plays 4% slower.
- Random numbers come from a small register of 6 bytes that is shifted and mixed.

## Characters

- Always four, with fixed classes: Fighter, Cleric, Magic User and Druid.
- 25 points to share out at the start. No ability may pass 20 then.
- Everyone starts with 20 hit points.
- Abilities later run from 0 to 30 and give a bonus from **−7 to +7**.

**Levels.** A character gains a level when their experience passes
2<sup>level + 7</sup>: 256 for the second level, 512 for the third, doubling each
time. Each level gives 7 to 15 hit points, changed by the bonus for constitution.

Each living character receives experience for a kill separately. It is not split
among the party.

## Hitting

To hit a monster, a character rolls a 20-sided die, adds the weapon's bonus, and
must reach

> 7 − (level − 1) ÷ 2 − strength bonus − 2 × hit bonus + the monster's own value

That number is kept between 2 and 20.

A monster rolls the same die against

> armour class + 8 − (its strength − 1) ÷ 2 − its speed

Its strength is its full hit points divided by 10. **Higher armour class is
better** in this game, unlike in Dungeons & Dragons at the time.

## Monsters think in a tiny language

The behaviour of monsters is written in a bytecode with **26 instructions**. There
are 12 scripts, and every monster in the dungeon runs one of them.

## Magic without points

There are no spell points, and a spell never fails. A character memorises five
spells. After casting one, it has to recharge. A higher spell level takes longer
and a higher character level shortens it. The base time is

> (spell level − 1) × 540 + 1,260 ticks

A first-level spell therefore starts from 1,260 ticks, about three and a half
minutes.

The spell book has 60 entries on 15 pages.

## Food, water, energy

*Read:*

| | Full | A warning below |
|---|---|---|
| Food | 5,000 | 2,000 (hungry) |
| Water | 5,000 | 2,000 (thirsty) |
| Energy | 10,000 | 1,000 (tired) |

## What the game does not have

*Read, by looking for it everywhere:* no gold, no shops, no random encounters and
no lock picking. Older notes of ours listed a gold field in the character's
record. It is the counter for water.

## The character's record

168 bytes for each of the four. See [`bcdfp`](/blackcrypt/files/bcdfp/) for the
fields.

## Where this comes from

[Game rules, raw notes](https://github.com/Shaid/crawl/blob/main/docs/blackcrypt/amiga/game-rules.md), 38 sections with all
routine addresses. Next: [status and open work](/blackcrypt/status/).
