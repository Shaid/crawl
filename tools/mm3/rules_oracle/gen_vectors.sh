#!/bin/bash
# Regenerate all MM3 rules vectors. Full sets -> generated/ (gitignored); small committed subsets -> vectors/.
# Needs a venv with unicorn+capstone:  python3 -m venv .venv && .venv/bin/pip install unicorn capstone   (or set MM3_PY)
set -e
cd "$(dirname "$0")"
PY=${MM3_PY:-$( [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3 )}
mkdir -p generated vectors
# unit:count:subset-size
for spec in rng:4000:60 bracket:600:60 level:2000:40 age:2000:40 condmod:3000:80 equip:4000:80 getstat:4000:80 maxhp:3000:60 ac:3000:50 maxsp:3000:60 xpnext:3000:60 check:2000:40 save:4000:80 dmgchar:3000:80 monattack:4000:120 weapon:3000:60 partyhit:4000:80 element:2000:50 dmghit:2000:40 meleeround:3000:60 xpsplit:2000:50 "$@"; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules.py $unit generated/$unit.json --n $n
  $PY rules.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# pass 2 units (rules2.py): monster turn, turn order, damage to a monster, item generator, spell cast gate
for spec in monturn:3000:60 initiative:3000:50 mondmg:3000:60 item:3000:40 castpay:3000:60 castrefund:3000:30 castblock:3000:40 spellsp:3000:40 spellprice:3000:40 levelthr:3000:40 shortfall:3000:40 pay:3000:60 "$@"; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules2.py $unit generated/$unit.json --n $n
  $PY rules2.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# pass 3 units (rules3.py): cast command + 75 spell handlers, combat spell engine, spell vs monster, battle round loop, clock / time passing
for spec in cast:6000:150 engine:600:60 spellhit:3000:300 wipecheck:3000:40 roundover:3000:40 alldown:3000:40 compact:3000:40 roundloop:2500:60 interest:1000:30 clock:2000:60 timepasses:2000:50 "$@"; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules3.py $unit generated/$unit.json --n $n
  $PY rules3.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# pass 4 units (rules4.py): rest, item prices, training hall (eligibility + level-up block), trap damage, thievery, per-step tick
for spec in rest:3000:50 itemprice:3000:80 itemprice2:1500:30 trainelig:2000:20 levelup:2500:40 trapdmg:3000:80 thievery:3000:30 steptick:200:10 runcmd:2000:40 loader:150:6 "$@"; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules4.py $unit generated/$unit.json --n $n
  $PY rules4.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# pass 5 units (rules5.py): character creation (class requirements, roll, record build), map event / lock executor, OV7 shop flows
for spec in classreq:1500:20 rollstats:1500:20 cbuild:1500:40 event:2500:60 shopop:3500:80 mondmgfull:3000:40 enchant:2000:40 volley:2500:50 breakweapons:1000:30 "$@"; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules5.py $unit generated/$unit.json --n $n
  $PY rules5.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# pass 6 units (rules6.py): party skill check
for spec in skillcheck:3000:120 "$@"; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules6.py $unit generated/$unit.json --n $n
  $PY rules6.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# pass 7 units (rules7.py): walking, map edges and blocks (the view is pass 11); the user's maps by hash only
for spec in walk:6000:700 cross:3000:300 blocks:600:16 startsq:200:60; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules7.py $unit generated/$unit.json --n $n
  $PY rules7.py subset generated/$unit.json vectors/$unit.json.gz --n $sub
done
# the walk's terrain control shows only in rare cases, none of them among the first 700
$PY rules7.py subset generated/walk.json vectors/walk.json.gz --n 700 --also 727,1589,2042,2690,3110,3203
$PY rules7.py retailview generated/retailview.json
# pass 8 units (rules8.py): square events, their index, and the field test / take / set routines
for spec in events:3000 index:40 cond:2500 take:2500 set:2500; do
  IFS=: read unit n <<<"$spec"
  $PY rules8.py $unit generated/$unit.json --n $n
  $PY rules8.py subset generated/$unit.json vectors/$unit.json.gz --n $n
done
# pass 9 (the loop around the map loader)
for spec in recover:600 effects:400 skymap:256 ahead:1200; do
  u=${spec%:*}; n=${spec#*:}
  .venv/bin/python rules9.py "$u" "generated/$u.json" --n "$n"
  .venv/bin/python rules9.py subset "generated/$u.json" "vectors/$u.json.gz" --n "$n"
done
# pass 10 (the sprite painter, pixels)
.venv/bin/python paint.py cases generated/paint.json --n 700
.venv/bin/python paint.py subset generated/paint.json vectors/paint.json.gz --n 700
.venv/bin/python paint.py lists vectors/paintlists.json.gz --n 60
# pass 11 (the indoor view with objects and monsters in it; replaces pass 7's view unit) and the monsters' movement
.venv/bin/python rules10.py generated/objview.json --n 2000
.venv/bin/python rules10.py subset generated/objview.json vectors/objview.json.gz --n 200
.venv/bin/python rules11.py generated/mmove.json --n 3000
.venv/bin/python rules11.py subset generated/mmove.json vectors/mmove.json.gz --n 300
.venv/bin/python rules12.py generated/fight.json --n 1500 --full
.venv/bin/python rules12.py subset generated/fight.json vectors/fight.json.gz --n 170
.venv/bin/python rules12.py handout vectors/handout.json.gz --n 300
.venv/bin/python rules13.py generated/items.json --n 2500 --full
python3 - <<'PY'
import gzip, json
src = json.load(open('generated/items.json'))
rows = [{k: x for k, x in v.items() if k != 'full'} for v in src[::max(1, len(src) // 500)][:500]]
with gzip.GzipFile('vectors/items.json.gz', 'w', mtime=0) as f: f.write(json.dumps(rows, separators=(',', ':')).encode())
PY
.venv/bin/python rules13.py vectors/member.json.gz --n 300 --pages
# the smithy and item-spell modes of the item screen, and the town services
.venv/bin/python rules13.py generated/shopscreen.json --n 3500 --venue --full
.venv/bin/python rules13.py vectors/shopscreen.json.gz --n 700 --venue
.venv/bin/python rules14.py generated/services.json --n 2700 --full
.venv/bin/python rules14.py vectors/services.json.gz --n 540
# the outdoor view: made-up state, and the user's maps by hash
.venv/bin/python rules15.py generated/outview.json --n 1500
.venv/bin/python rules15.py subset generated/outview.json vectors/outview.json.gz --n 200
.venv/bin/python rules15.py retail generated/retailoutview.json
.venv/bin/python paint.py outviews generated/outpaintviews.json
.venv/bin/python rules12.py generated/fightout.json --n 600 --outdoor --full
.venv/bin/python rules12.py subset generated/fightout.json vectors/fightout.json.gz --n 100 --outdoor
.venv/bin/python rules16.py vectors/learn.json.gz --n 500
.venv/bin/python rules17.py vectors/frame.json.gz --n 400
.venv/bin/python rules13.py vectors/exchange.json.gz --n 250 --exchange
.venv/bin/python rules18.py vectors/info.json.gz --n 300
.venv/bin/python rules19.py vectors/missiles.json.gz --n 120
.venv/bin/python paint.py missileviews generated/missilepaintviews.json
.venv/bin/python paint.py missileoutviews generated/missileoutpaintviews.json
.venv/bin/python rules20.py synth vectors/sound.json.gz --n 48
.venv/bin/python rules20.py retail generated/soundretail.json
.venv/bin/python rules20.py effects generated/soundeffects.json
.venv/bin/python rules21.py vectors/roster.json.gz --n 220
.venv/bin/python rules22.py vectors/pass20.json.gz --n 456
.venv/bin/python rules22.py generated/pass20.json --n 2700
.venv/bin/python rules28.py vectors/window.json.gz --n 700
.venv/bin/python rules29.py vectors/service-windows.json.gz --n 300
.venv/bin/python rules30.py vectors/item-windows.json.gz --n 220
.venv/bin/python rules31.py vectors/item-page.json.gz --n 160
.venv/bin/python rules32.py vectors/member-page.json.gz --n 60
.venv/bin/python rules32.py generated/member-page.json --n 160
# the hand-out of finds as its windows
.venv/bin/python rules35.py vectors/finds-windows.json.gz --n 200
.venv/bin/python rules35.py generated/finds-windows.json.gz --n 1000
# the windows of a lock and of an offered spell
.venv/bin/python rules36.py vectors/learn-windows.json.gz --n 200
.venv/bin/python rules36.py generated/learn-windows.json.gz --n 1000
# the roster screen and creation as their windows and draws
.venv/bin/python rules39.py vectors/roster-windows.json.gz --n 30
.venv/bin/python rules39.py generated/roster-windows.json.gz --n 200
.venv/bin/python rules40.py vectors/control-panel.json.gz --n 300
.venv/bin/python rules40.py generated/control-panel.json.gz --n 3000
.venv/bin/python rules41.py vectors/notice-windows.json.gz --n 150
.venv/bin/python rules41.py generated/notice-windows.json.gz --n 2000
# the panel's Bash, Dismiss, View and Map, the little map, the member picker and the picker of saved games
.venv/bin/python rules42.py vectors/panel-buttons.json.gz --n 40
.venv/bin/python rules42.py generated/panel-buttons.json.gz --n 400
# the arena's windows, and the two routines a square's script changes a pack with
.venv/bin/python rules43.py vectors/arena-windows.json.gz --n 120
.venv/bin/python rules43.py generated/arena-windows.json.gz --n 1000
