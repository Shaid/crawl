#!/bin/bash
# Regenerate all MM2 rules vectors. Full sets -> generated/ (gitignored); small committed subsets -> vectors/.
# Needs a venv with unicorn:  python3 -m venv .venv && .venv/bin/pip install unicorn   (or set MM2_PY)
set -e
cd "$(dirname "$0")"
PY=${MM2_PY:-$( [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3 )}
mkdir -p generated vectors
# unit:count:subset-size[:flags]
for spec in rng:4000:60 monunpack:600:60:--synthetic bonus:256:256 melee:3000:60 luck:3000:60 dmgchar:3000:80 pmelee:3000:80 monspecial:2000:50 killreward:2000:60 partystrength:1000:40 mspelldmg:2000:40 sync:100:20 spelllevel:3000:80 xpaward:1500:50 train:3000:80 rest:2000:60 spellcost:3000:80 encgroup:3000:60 moninit:1500:40 battleover:1500:60 encpick:3000:50 encbudget:2000:60 encgen:1500:40 charflee:2000:50 round:2000:60 driver:2000:150 mondeath:2000:80 mondamage:2000:80 questkill:2000:60 resolve:2000:60 tgtranged:2000:80 tgtmelee:2000:80 monturn:2000:100 setcond:4000:60 monspecial2:3000:100 spellgate:3000:80 equip:3000:60 unequip:3000:60 ac:3000:40 lootitem:3000:60 treasure:3000:60 xpneed:3000:80 traincost:3000:60 "$@"; do
  IFS=: read unit n sub flags <<<"$spec"
  $PY rules.py $unit generated/$unit.json --n $n
  $PY rules.py subset generated/$unit.json vectors/$unit.json.gz --n $sub $flags
done
# pass 3 (spells and items): rules4.py units  unit:count:subset-size
for spec in castdisp:0:206 anywhere:2000:40 dicedmg:2000:50 maxtargets:2000:40 castroute:2000:60 partyeffect:2000:60 cbspell:3000:150 ncspell:3000:150 monspell:2000:150 itemuse:2000:120 canequip:2000:150 equipcmd:3000:150 clock:3000:150 callhelp:3000:150 "$@"; do
  IFS=: read unit n sub flags <<<"$spec"
  $PY rules4.py $unit generated/$unit.json --n ${n:-2000}
  $PY rules4.py subset generated/$unit.json vectors/$unit.json.gz --n $sub $flags
done
# pass 4 (overlay hunk: character creation + table loaders; world rules): rules5.py units  unit:count:subset-size
for spec in cgslot:3000:30 cgflags:3000:50 cgroll:3000:50 cgbuild:3000:100 cgmake:3000:300 loaders:60:9 unlock:3000:400 bash:3000:300 attrib:400:40 charge:1500:80 price:3000:150 buy:3000:200 ncspell2:5400:560 "$@"; do
  IFS=: read unit n sub flags <<<"$spec"
  $PY rules5.py $unit generated/$unit.json --n ${n:-2000}
  $PY rules5.py subset generated/$unit.json vectors/$unit.json.gz --n $sub $flags
done
# pass 5 (undead engine, party pool payments and sharing, more): rules6.py units  unit:count:subset-size
for spec in undead:3000:120 hall:3000:150 monleaf:3000:160 sell:3000:150 inspect:3000:150 advance:3000:120 paygold:3000:100 paygems:3000:100 payfood:3000:100 sharegold:3000:100 sharegems:3000:100 sharefood:3000:100 "$@"; do
  IFS=: read unit n sub flags <<<"$spec"
  $PY rules6.py $unit generated/$unit.json --n ${n:-2000}
  $PY rules6.py subset generated/$unit.json vectors/$unit.json.gz --n $sub $flags
done
# pass 6 (exchange stats, ...): rules7.py units  unit:count:subset-size
for spec in cgxchg:3000:120 trapfx:3000:300 partytoggle:3000:150 disarm:3000:500 disarm2:3000:500 "$@"; do
  IFS=: read unit n sub flags <<<"$spec"
  $PY rules7.py $unit generated/$unit.json --n ${n:-2000}
  $PY rules7.py subset generated/$unit.json vectors/$unit.json.gz --n $sub $flags
done
# pass 7 (the event.dat script interpreter): rules8.py; `evcell` commits synthetic event files only, `evretail` (every retail triplet) stays in generated/
$PY rules8.py evcell generated/evcell.json --n 3000
$PY rules8.py subset generated/evcell.json vectors/evcell.json.gz --n 200 --synthetic
$PY rules8.py evretail generated/evretail.json
# pass 8 (the town services of opcode 0x0E, whole routines with key scripts): rules9.py  unit:count:subset-size
for spec in svcinn:600:40 svctrain:3000:150 svctemple:3000:200 svcguild:3000:150 svcshop:3000:200 "$@"; do
  IFS=: read unit n sub flags <<<"$spec"
  $PY rules9.py $unit generated/$unit.json --n ${n:-2000}
  $PY rules9.py subset generated/$unit.json vectors/$unit.json.gz --n $sub $flags
done
# pass 9 (the play screen as the game draws it: frame, status line, party lines, right panel, message line; graphics calls recorded as a cell picture): rules10.py
$PY rules10.py uiscreen generated/uiscreen.json --n 2000
$PY rules10.py subset generated/uiscreen.json vectors/uiscreen.json.gz --n 120 --synthetic
# pass 10 (the front end: roster screen, inn hand-over, creation, roster viewer, title menu, text pages, title animation, globe.32 unpack; whole routines with
# key scripts, the two drawing pages recorded as cell pictures, a picture hash at every key wait): rules11.py  unit:count:subset-size
for spec in feroster:3000:150 feinn:1000:60 fecreate:3000:150 feview:3000:150 femenu:500:40 fetext:300:30 feintro:1000:60 feglobe:60:3; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules11.py $unit generated/$unit.json --n $n
  $PY rules11.py subset generated/$unit.json vectors/$unit.json.gz --n $sub --synthetic
done
# pass 11 (the main loop and the world round: passability, view cells, page cache, rest, search / chest screen, the main loop whole from its key read with
# key scripts): rules12.py  unit:count:subset-size
for spec in mlpass:3000:200 mlcells:2000:100 mlpages:300:8 mlrest:3000:200 mlchest:3000:250 mainloop:3000:250; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules12.py $unit generated/$unit.json --n $n
  $PY rules12.py subset generated/$unit.json vectors/$unit.json.gz --n $sub --synthetic
done
# pass 12 (game-rules 21): the party command menu CODE+0x119C2 whole for one member's turn with key scripts and the picture at every key wait (rules13.py;
# `cover` keeps one vector per host call, key, poll and cast outcome in the subset), and the town services II of opcode 0x0E (rules14.py)
$PY rules13.py bcmenu generated/bcmenu.json --n 3000
$PY rules13.py cover generated/bcmenu.json vectors/bcmenu.json.gz --n 40
for spec in svctavern:3000:250 svctele:1000:150 svcfight:1000:150 svcportal:1500:150 svcitem:1500:150 svcxp1:1000:150 svcxp2:1000:150 svcgems:1000:150 svchp:1500:200 svcera:1500:200 svcskill:2000:200 svcarena:2000:200 svcjoke:1000:150 svcctl:1000:150 svcwell:2000:200 svcquest:3000:300; do
  IFS=: read unit n sub <<<"$spec"
  $PY rules14.py $unit generated/$unit.json --n $n
  $PY rules14.py subset generated/$unit.json vectors/$unit.json.gz --n $sub --synthetic
done
# pass 13 (game-rules 22): the control room CODE+0x14EA4 and the map loader CODE+0x1B2A run whole (rules15.py; the room's two constant words are synthetic in
# every vector; `mlgotoretail` uses the user's attrib.dat and stays in generated/)
$PY rules15.py ctlroom generated/ctlroom.json --n 300   # ~3 s a vector (the time-out runs poll 12,000 times)
$PY rules15.py subset generated/ctlroom.json vectors/ctlroom.json.gz --n 30
$PY rules15.py mlgoto generated/mlgoto.json --n 3000
$PY rules15.py subset generated/mlgoto.json vectors/mlgoto.json.gz --n 8
$PY rules15.py mlgotoretail generated/mlgotoretail.json --n 1000
# pass 14 (game-rules 23): the sound player CODE+0x6FB8 / CODE+0x77AA / CODE+0x76AC with the audio start-up CODE+0x7070 / 0x766E, the title tune OVL+0x2AC0 mode 0
# (rules16.py: synthetic scripts in sndplay / sndtune; the retail runs stay in generated/ and only their request-stream hashes are committed), and the battle
# menu's character sheet CODE+0x907A and options screen CODE+0x13CCE run whole (bcsheet / bcopts)
$PY rules16.py sndinit generated/sndinit.json --n 50
$PY rules16.py subset generated/sndinit.json vectors/sndinit.json.gz --n 3 --synthetic
$PY rules16.py sndplay generated/sndplay.json --n 3000
$PY rules16.py subset generated/sndplay.json vectors/sndplay.json.gz --n 150 --synthetic
$PY rules16.py sndtune generated/sndtune.json --n 300
$PY rules16.py subset generated/sndtune.json vectors/sndtune.json.gz --n 12 --synthetic
$PY rules16.py sndretail generated/sndretail.json --n 400
$PY rules16.py hashes generated/sndretail.json vectors/sndretail-hash.json.gz
$PY rules16.py sndtuneretail generated/sndtuneretail.json --n 25
$PY rules16.py hashes generated/sndtuneretail.json vectors/sndtune-hash.json.gz
$PY rules16.py bcsheet generated/bcsheet.json --n 600   # ~0.3 s a vector
$PY rules16.py subset generated/bcsheet.json vectors/bcsheet.json.gz --n 40 --synthetic
$PY rules16.py bcopts generated/bcopts.json --n 600
$PY rules16.py subset generated/bcopts.json vectors/bcopts.json.gz --n 24 --synthetic
# pass 15 (rules17.py, game-rules 24): every town service of opcode 0x0E (pic*) and the explore commands C D E M Q / a digit (exp*) run whole with str.dat
# synthetic and nothing quiet but the OS: both drawing pages hashed at every key wait; the TS side runs them on the remake's 68000 interpreter (cpu.ts)
$PY rules17.py picinn generated/picinn.json --n 200
$PY rules17.py pack generated/picinn.json vectors/picinn.json.gz --n 16
$PY rules17.py pictrain generated/pictrain.json --n 200
$PY rules17.py pack generated/pictrain.json vectors/pictrain.json.gz --n 16
$PY rules17.py pictemple generated/pictemple.json --n 200
$PY rules17.py pack generated/pictemple.json vectors/pictemple.json.gz --n 16
$PY rules17.py picguild generated/picguild.json --n 200
$PY rules17.py pack generated/picguild.json vectors/picguild.json.gz --n 16
$PY rules17.py picshop generated/picshop.json --n 150
$PY rules17.py pack generated/picshop.json vectors/picshop.json.gz --n 16
$PY rules17.py pictavern generated/pictavern.json --n 200
$PY rules17.py pack generated/pictavern.json vectors/pictavern.json.gz --n 14
$PY rules17.py pictele generated/pictele.json --n 150
$PY rules17.py pack generated/pictele.json vectors/pictele.json.gz --n 16
$PY rules17.py picfight generated/picfight.json --n 150
$PY rules17.py pack generated/picfight.json vectors/picfight.json.gz --n 16
$PY rules17.py picportal generated/picportal.json --n 150
$PY rules17.py pack generated/picportal.json vectors/picportal.json.gz --n 16
$PY rules17.py picitem generated/picitem.json --n 150
$PY rules17.py pack generated/picitem.json vectors/picitem.json.gz --n 16
$PY rules17.py picxp1 generated/picxp1.json --n 150
$PY rules17.py pack generated/picxp1.json vectors/picxp1.json.gz --n 16
$PY rules17.py picxp2 generated/picxp2.json --n 150
$PY rules17.py pack generated/picxp2.json vectors/picxp2.json.gz --n 16
$PY rules17.py picgems generated/picgems.json --n 150
$PY rules17.py pack generated/picgems.json vectors/picgems.json.gz --n 16
$PY rules17.py pichp generated/pichp.json --n 150
$PY rules17.py pack generated/pichp.json vectors/pichp.json.gz --n 16
$PY rules17.py picera generated/picera.json --n 150
$PY rules17.py pack generated/picera.json vectors/picera.json.gz --n 16
$PY rules17.py picskill generated/picskill.json --n 150
$PY rules17.py pack generated/picskill.json vectors/picskill.json.gz --n 16
$PY rules17.py picarena generated/picarena.json --n 150
$PY rules17.py pack generated/picarena.json vectors/picarena.json.gz --n 16
$PY rules17.py picjoke generated/picjoke.json --n 150
$PY rules17.py pack generated/picjoke.json vectors/picjoke.json.gz --n 16
$PY rules17.py picctl generated/picctl.json --n 150
$PY rules17.py pack generated/picctl.json vectors/picctl.json.gz --n 16
$PY rules17.py picwell generated/picwell.json --n 150
$PY rules17.py pack generated/picwell.json vectors/picwell.json.gz --n 16
$PY rules17.py picquest generated/picquest.json --n 150
$PY rules17.py pack generated/picquest.json vectors/picquest.json.gz --n 16
$PY rules17.py expopts generated/expopts.json --n 300
$PY rules17.py pack generated/expopts.json vectors/expopts.json.gz --n 16
$PY rules17.py expdismiss generated/expdismiss.json --n 300
$PY rules17.py pack generated/expdismiss.json vectors/expdismiss.json.gz --n 16
$PY rules17.py expexchange generated/expexchange.json --n 300
$PY rules17.py pack generated/expexchange.json vectors/expexchange.json.gz --n 16
$PY rules17.py expmkey generated/expmkey.json --n 300
$PY rules17.py pack generated/expmkey.json vectors/expmkey.json.gz --n 16
$PY rules17.py expsheet generated/expsheet.json --n 300
$PY rules17.py pack generated/expsheet.json vectors/expsheet.json.gz --n 16
# pass 16 (rules18.py, game-rules 25.4): the view redraw CODE+0x53A0 run whole, its clip blits with their handles (the battle sounds of 25.3 are checked on the
# interpreter against the existing battle units, __tests__/rules18.test.ts)
$PY rules18.py view3d generated/view3d.json --n 3000
$PY rules18.py pack generated/view3d.json vectors/view3d.json.gz --n 45
# pass 17 (rules19.py, game-rules 27): the typed-number reader CODE+0x3EE0 run as the game's code, alone and inside the sheet's trade of gold / gems / food
$PY rules19.py numline generated/numline.json --n 2000
$PY rules19.py pack generated/numline.json vectors/numline.json.gz --n 24
$PY rules19.py exptrade generated/exptrade.json --n 400
$PY rules19.py pack generated/exptrade.json vectors/exptrade.json.gz --n 12
# pass 18 (rules20.py, game-rules 29): retreat CODE+0x11646, the monster melee hit's application CODE+0xFF42, the game-over routine CODE+0x5376 -> 0x14106
$PY rules20.py retreat generated/retreat.json --n 3000
$PY rules20.py pack generated/retreat.json vectors/retreat.json.gz --n 40
$PY rules20.py mhit generated/mhit.json --n 3000
$PY rules20.py pack generated/mhit.json vectors/mhit.json.gz --n 40
$PY rules20.py gameover generated/gameover.json --n 300
$PY rules20.py pack generated/gameover.json vectors/gameover.json.gz --n 16
$PY rules20.py mverb generated/mverb.json --n 3000
$PY rules20.py pack generated/mverb.json vectors/mverb.json.gz --n 40
$PY rules20.py mspecial generated/mspecial.json --n 300
$PY rules20.py pack generated/mspecial.json vectors/mspecial.json.gz --n 12
# pass 19 (rules21.py, inventory M3): the right panel's protection redraw CODE+0x5E28 with the mini map CODE+0x1E74 run whole (the character sheet's last redraw)
$PY rules21.py exppanel generated/exppanel.json --n 400
$PY rules21.py pack generated/exppanel.json vectors/exppanel.json.gz --n 24
# pass 20 (rules22.py, inventory M3 / R1): the non-combat spell dispatcher CODE+0xCD90 with its 41 handlers run whole (prompts and messages real), alone and inside
# the sheet's cast CODE+0x6E08; the M screen CODE+0x223A of spell 5 is a logged host call
$PY rules22.py expspell generated/expspell.json --n 3000
$PY rules22.py pack generated/expspell.json vectors/expspell.json.gz --n 72
$PY rules22.py expcast generated/expcast.json --n 1500
$PY rules22.py pack generated/expcast.json vectors/expcast.json.gz --n 30
# pass 21 (rules23.py, inventory M5, game-rules 25.4 / 25.5): the view redraw on the game's own view cells over synthetic maps, every square of the user's maps
# (generated/ only: one file per screen), M with marked squares
$PY rules23.py viewmap generated/viewmap.json --n 3000
$PY rules23.py pack generated/viewmap.json vectors/viewmap.json.gz --n 60
$PY rules23.py viewsweep generated/viewsweep
$PY rules23.py expmap generated/expmap.json --n 1000
$PY rules23.py pack generated/expmap.json vectors/expmap.json.gz --n 40
