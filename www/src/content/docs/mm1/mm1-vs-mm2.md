---
title: Might and Magic I and II compared
description: How the rules of the first two Might and Magic games differ - dice, classes, hit points, saves, ageing and what happens to a character who moves from one game to the other.
---

The two games look like close relatives, and people often assume that they share
their rules. We have rewritten both sets and compared each with its own game. The
result: almost nothing is shared except the shape. This page goes through the
differences a player can feel.

The numbers come from the DOS version of the first game and the Amiga version of
the second.

## The party

| | Might and Magic I | Might and Magic II |
|---|---|---|
| Party | 6 | 6, plus 2 hirelings |
| Characters kept | 18 | 24, plus 24 hirelings |
| Classes | 6 | 8 |
| Ability scores | seven rolls of three dice; the total must be 65 to 100 | seven rolls, each the sum of three numbers from 1 to 7 |
| Needed for a class | 12 in its main abilities | 13 or 15 |

## Fighting

| | Might and Magic I | Might and Magic II |
|---|---|---|
| To hit | a 20-sided die | a number from 1 to 100 |
| A level 5 monster hits armour class 10 | 75% | 54% |
| Bonus from an ability | brackets, different for each use | one table of 16 steps for everything |
| Extra damage at might 19 | +6 | +3 |
| Saving throw fails, level 5, luck 15 | 35% | about 27% |

In these examples the second game is gentler blow for blow.

## Growing

- **Experience** needed is the same in both games up to level 8: it doubles each
  time.
- **Hit points per level** are rolled in the first game. In the second they are
  *fixed by the town*: some training halls simply give more.
- **Spell points** are the same in both: ability bonus plus 3, times the level.
- **Ageing.** In the first game each rest adds to a character's age. The second
  has a calendar: 256 ticks to a day, 180 days to a year.

## Events

In the first game, each marked square runs a piece of machine code. In the second
it runs a script in a language with 51 instructions. That is the deepest
difference between the two, and the player never sees it.

## Taking a character along

The DOS version of the second game can take in characters from the first. The
Amiga version cannot. This is what happens to them:

| | After the move |
|---|---|
| Level | at most 6, or 7 if the first game was finished |
| Abilities | at most 20 |
| Age | at most 30 |
| Name | cut to 10 letters |
| Items, gold, experience | gone |
| Given in return | 1,000 gold, 100 gems, 40 food |

There is no way back. And the move is not gentle to the second game's roster: it
replaces every character there except the hirelings.

## Playing the first on the second's engine

As an experiment, we have an unpublished mode that plays the first game's world
with the second game's engine. A program translates the first game's events into
the second's script language when the game loads. Most of the work was balance:
the same monster is not equally dangerous under both sets of rules.

## Where this comes from

The full comparison with all routine addresses:
[`mm1-vs-mm2.md`](https://github.com/Shaid/crawl/blob/main/docs/mm1/mm1-vs-mm2.md). See also
[Might and Magic I](/mm1/), [Might and Magic II](/mm2/) and
[how we check](/method/).
