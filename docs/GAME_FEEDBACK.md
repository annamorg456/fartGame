# The user's notes from playing (2026-11-29)

The user played the game and asked for these changes. They are part of E2 (and whatever E2 leaves, of E3), built on
the **lean runtime** (`src/game/engine/`, the default from E2 on), not on the old studio runtime. Each item: the user's
words, then what it means. When an item is done, set its status to `DONE (<date>): <how, in one line>` and check it in
screenshots like everything else. Content rules (`CLAUDE.md`) hold for all of them.

| # | Item | Status |
|---|---|---|
| 1 | The walk: less arm swing | DONE (2026-11-29, in chat and E3A): engine/walkCalm.ts keeps 40 to 60% of the arms' swing in every roam set's walk and sneak (engine/clips.ts: his, Sophie's and every other girl's), with a test |
| 2 | Talk replies that fit what she says | DONE (2026-11-29, in chat, 21c4789): his replies per kind of line (data/lines/replies.ts), her answers per reply (data/lines/talk.ts), core/talk.ts with tests |
| 3 | No farts sitting on the couch in free roam: she stands up first | DONE (2026-11-29, E2A): every girl gets up from any seat with her baked rise (roam-<girl> `rise:`, Sophie's couch too), turns to the Sniff staging's facing (world/sniffSpots.ts), farts standing, sits back down with the baked `sit:` |
| 4 | Bigger, longer clouds; a lingering stink trail; Sniff available while it lasts | DONE (2026-11-29, E3A): engine/clouds.ts bursts 2.4 times wider hanging 8 to 12 s everywhere the lean runtime farts; `trail`, a line of wisps rising from her hips while the Sniff prompt is up (SNIFF_WINDOW 14 s, engine/roam.ts) |
| 5 | The fridge also restocks on its own during the day | DONE (2026-11-29, E3A): core/gas.ts dayRestocks (one or two a day between 10:00 and 20:00, up to six different foods), a toast (engine/roam.ts `pass`), tested |
| 6 | His reactions: cough on DEADLY, gag + cough when his meter is high | DONE (2026-11-29, E3A): core/session.ts answerFor (DEADLY: 'cough'; from 70: 'gag', always with the cough; else mild), core/reaction.ts over the baked beats (the voices, the coughs' nods), a deadly roam fart's Sniff coughs; tests for the three cases |
| 7 | Going bare in a session: her question once his meter passes 40 | DONE (2026-11-29, W6): the girl on him asks in the dialog box the first time his meter passes 40 (once more around 80 if he keeps them on; core/bareAsk.ts, engine/bareQuestion.ts, lines per personality); "Take them off" makes her Bare for the rest of the session (her Bare outfit baked, every floor lens Bare-safe, POV off and V refused, her outfit back after); Settings: Ask about going bare |
| 8 | Talk leads to a fart: a finished talk ends with her standing up and farting; "storm coming" lines and his replies | DONE (2026-11-29, in chat, 21c4789 + 13be4b6): the cycle opener -> reply -> answer -> "I have a storm coming" -> "Don't worry, I won't get mad at a bit of gas" and others -> she gets up and farts (lean); the studio runtime farts in place |

## 1. The walk

"the walk, the arms swing too much". Halve (about) the arm swing of the walk clips for him and the girls, in free roam
and in the cut scenes' walks (upper-arm and forearm rotation amplitude, or an arm layer that damps it). Check with a
sequence of screenshots or a short frame strip from the side: relaxed arms, a natural small swing.

## 2. Talk replies that fit what she says

"when talking to sophie, no matter what she says, the options are always 'what you feel like eating' 'you look nice
today' etc, which in many cases is not good". Every line she says carries its own replies: a greeting gets greeting
replies, "I'm starving" gets food replies, a compliment gets thanks, a gassy teaser gets gas replies, a complaint gets
comfort. Never one fixed set after every line. The line pools (`src/game/data/lines/`) get reply sets per line kind
(2 or 3 replies each, with their effects on mood and on what comes next); a test checks that no line kind falls back
to the generic set.

## 3. No farts sitting on the couch in free roam

"sophie should NOT fart on the couch, always standing". In free roam and talk scenes, a girl never farts while seated
(couch, chair, bed, stool): when her fart comes, she stands up first (the stand-up clip), turns her back to him a
little, farts standing, then goes back to what she was doing (sits down again). Sessions keep their positions (the
couch real sit, the seat box, dinner behind the chair are sessions, not free roam).

## 4. Clouds and the stink trail

"the fart clouds are way too small, they need to be bigger and last longer, and also, keep that line of stink coming
from the back hips for a while, and i can still click stink on it". The clouds: about two to three times their current
size and lasting about 8 to 12 s (slow drift and fade), in free roam, cut scenes and sessions. After a roam fart, a
visible stink trail keeps rising from her back and hips for about 10 to 15 s, and the **Sniff prompt (F / the button)
stays available as long as the trail is visible** (not only the current few seconds). Check: screenshots at 1 s, 5 s
and 10 s after a fart.

## 5. The fridge restocks during the day too

"the fridge has to refill automatically sometimes". Besides the morning restock, one or two random restocks a day
(someone went shopping, a delivery), with a short toast ("The fridge is full again"). Never more than a few foods at
once; the variety rules stay.

## 6. His reactions follow the fart and his meter

"when i do a deadly fart, he cough, while the gags PLUS cough are with the stink bar high". A DEADLY fart makes him
cough. When his stink meter is high (from about 70), every fart's reaction is gag plus cough together (both sounds and
both animations). Low meter and weak farts: sniff, "mmm", wince, as now. A test on the reaction picker covers the three
cases.

## 7. Going bare in a session

"around when i get the stinkbar over 40, whoever is farting especially in the facesit position, i can click to remove
underwear and go bare, this is made with a question by sophie to keep or remove". In a session, the first time his
stink meter passes 40 (most of all in the face-sit), the girl on him asks in the dialog box whether she should keep
her underwear on or take it off (for example "Getting warm down there... should these come off?" with "Keep them on"
and "Take them off"). "Take them off": she is Bare for the rest of that session. The rules hold: **POV off and V
disabled while she is Bare**, the Bare camera guard (never a bare woman from the front below the shoulders), back to
her outfit when the session ends. Asked once per session (if he says keep them on, it may come once more around 80).
Not asked when the session is already Bare. A settings toggle "Ask about going bare" (on by default) turns it off.

## 8. Talk leads to a fart

"farts are too spread out in the talk, make it so if i complete a cycle of talk, it then stands up and farts, also add
dialogues like: i have a storm coming, and i can say 'don't worry, i won't get mad at a bit of gas' or things like
that". A talk with a girl who has gas follows a short cycle: greeting, an exchange or two, then she announces it ("I
have a storm coming", "Something's brewing in there...", "Don't hate me for what's about to happen") and he answers
from replies such as "Don't worry, I won't get mad at a bit of gas", "Let it out, I don't mind", "Go ahead, I'm ready"
(and one that teases, for variety). Then she stands up (if seated) and farts, and the Sniff prompt shows (item 4). With
no gas she says so and the talk ends normally. Lines are new and varied per girl (the line pools), never repeated
back to back.

## Built in chat (2026-11-29), for E2 to carry on

- The talk cycle is runtime-agnostic: `src/game/world/talk.ts` (`talkTo`, `setTalkFartHook`), `src/game/core/talk.ts`
  (pure, tested in `core/talk.test.ts`), `src/game/data/lines/replies.ts` and `talk.ts`. Keep it; extend the reply sets
  and lines rather than going back to fixed choices.
- The lean side lives in `engine/sophie.ts` (`standToFart`, `heldClip`, `held`, mode `standing`) and `engine/roam.ts`
  (the talk-fart hook, `talkFart`, couch farts standing up). When the household generalises Sophie to every girl
  (`engine/girl.ts` on branch `e2-wip`), carry these over to every girl and register the hook for any fart girl.
- Item 3: replace the stand-up blend with the baked `rise:<spot>` / `sit:<spot>` clips and the seat's `fartYaw` (E2's
  anim work), and do the same for the other seats and the bed.
