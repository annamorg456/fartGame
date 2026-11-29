# The user's notes from playing (2026-11-29)

The user played the game and asked for these changes. They are part of E2 (and whatever E2 leaves, of E3), built on
the **lean runtime** (`src/game/engine/`, the default from E2 on), not on the old studio runtime. Each item: the user's
words, then what it means. When an item is done, set its status to `DONE (<date>): <how, in one line>` and check it in
screenshots like everything else. Content rules (`CLAUDE.md`) hold for all of them.

| # | Item | Status |
|---|---|---|
| 1 | The walk: less arm swing | OPEN |
| 2 | Talk replies that fit what she says | OPEN |
| 3 | No farts sitting on the couch in free roam: she stands up first | OPEN |
| 4 | Bigger, longer clouds; a lingering stink trail; Sniff available while it lasts | OPEN |
| 5 | The fridge also restocks on its own during the day | OPEN |
| 6 | His reactions: cough on DEADLY, gag + cough when his meter is high | OPEN |
| 7 | Going bare in a session: her question once his meter passes 40 | OPEN |
| 8 | Talk leads to a fart: a finished talk ends with her standing up and farting; "storm coming" lines and his replies | OPEN |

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
