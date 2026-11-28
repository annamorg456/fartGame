// The fart girls' line pools (docs/GAME_PLAN.md §9.1; GAME_LANES LA 2): per case and per personality, several lines
// each (core/director/lines.ts never picks the same one twice in a row). {him} is his name, {name} the speaker's,
// {friend} another girl's, {food} a food. Deadpan, teasing, never mean. Smirks, no laughing.
import type { LinePools } from './types.ts';

export const GIRL_LINES: LinePools = {
  greet: {
    teaser: ['Hey you. Hungry? Because I am.', 'Look who finally showed up.', 'There he is. My favourite victim.', 'Mm, hi. Don\'t stand behind me for no reason.'],
    chaotic: ['HI. Okay. What are we doing. Something. Anything.', 'I brought nothing and I regret nothing.', 'Is the fridge open? I\'m opening the fridge.'],
    competitive: ['Ready to lose today?', 'I did legs this morning. Unrelated. Mostly.', 'Hey. You look like someone who can\'t take a deadly one.'],
    shy: ['Oh. Hi. I didn\'t see you there.', 'Hi... Chiara said it was okay if I came.', 'Um. Hello. Nice house.'],
  },
  talk_gassy: {
    teaser: ['I\'m so full. Something\'s brewing in there... don\'t look at me like that.', 'Stay close. Or don\'t. Your choice. Your nose.', 'I feel a storm coming. A personal one.'],
    chaotic: ['My stomach is doing parkour.', 'Do NOT make me laugh right now. It\'s dangerous.', 'Something in me wants out and it has opinions.'],
    competitive: ['I\'m loaded. Whoever sits next to me loses.', 'This one\'s going to be a record. Get your nose ready.', 'Feel that? No? You will.'],
    shy: ['I think I ate too much... sorry in advance.', 'Please don\'t stand right there. Or... do. I don\'t know.', 'It\'s getting kind of urgent, actually.'],
  },
  talk_hungry: {
    teaser: ['I\'m a bit bored. And hungry. Mostly hungry.', 'Feed me and I\'ll make it worth your while.', 'Empty tank. You know what that means. Fridge.'],
    chaotic: ['I could eat a whole can of beans. Cold. Right now.', 'Snacks. Snacks are the plan.', 'Feed me before I eat the plant.'],
    competitive: ['Protein. Now. I\'m running on fumes. Not the good kind.', 'Get me a shake and I\'ll show you something.', 'Hungry. Weak. Unacceptable.'],
    shy: ['Is there... anything to eat? Only if it\'s no trouble.', 'I skipped lunch. Don\'t tell anyone.', 'Something with cheese would be nice. Maybe.'],
  },
  talk_happy: {
    teaser: ['You\'re in a good mood. So am I. Dangerous combo.', 'Keep being sweet and I\'ll keep being... generous.', 'Today feels like a good day for you to suffer a little.'],
    chaotic: ['Best day ever. Probably. It\'s early.', 'I like it here. Your nose is going to hate it.', 'Vibes are immaculate. Air is about to not be.'],
    competitive: ['I\'m in the zone. Don\'t get in my zone.', 'Good mood, full tank. You\'re in trouble.', 'Feeling strong. Literally.'],
    shy: ['This is nice. Hanging out. Being... normal.', 'I\'m having fun. Is that weird?', 'You\'re kind of easy to talk to.'],
  },
  compliment: {
    teaser: ['Smooth. Keep talking like that.', 'Flattery gets you everywhere. Mostly under me.', 'Cute. Say it again later.'],
    chaotic: ['I KNOW. Thank you. You too. Somehow.', 'Correct. Ten points.', 'Ha. Okay. Okay okay okay.'],
    competitive: ['Obviously. But thanks.', 'Noted. You\'re still going down.', 'I know. I train for it.'],
    shy: ['Oh. Um. Thanks...', 'That\'s... really nice of you.', 'Stop, you\'re making me blush.'],
  },
  compliment_again: {
    any: ['You said that already. Still nice, though.', 'Twice in a row? Suspicious.', 'Okay, okay. I heard you the first time.'],
  },
  fed: {
    teaser: ['Thanks. You know exactly what you\'re doing, don\'t you?', 'Mm. That\'s going to come back to you. Later.', 'Feeding me again? Brave.'],
    chaotic: ['YES. Into the void it goes.', 'Thank you, chef. Chaos is fuelled.', 'Inhaled. What\'s next?'],
    competitive: ['Good fuel. You\'ll regret this in two hours.', 'Thanks. I\'ll put it to work.', 'Calories in. Damage out. Later.'],
    shy: ['Thank you... this is really good.', 'Oh, for me? Thanks.', 'I\'ll eat it slowly. Maybe.'],
  },
  fed_favourite: {
    teaser: ['{food}? You remembered. You\'ll be rewarded. Sort of.', 'My favourite. You\'re spoiling me. And dooming yourself.', 'Oh, you know me too well.'],
    chaotic: ['{food}!! Marry me. Kidding. Mostly.', 'My favourite thing in the world. Today.', 'This is the best thing that has ever happened.'],
    competitive: ['{food}. Perfect. This is how champions eat.', 'You did your homework. Respect.', 'Now we\'re talking.'],
    shy: ['{food}... how did you know?', 'My favourite. Thank you so much.', 'You noticed. That\'s... sweet.'],
  },
  refused: {
    teaser: ['{food}? No way. Not even for you.', 'Try again, sweetheart.', 'Absolutely not. Next.'],
    chaotic: ['{food}?! Disgusting. Throw it in the sea.', 'No. Never. Not in this timeline.', 'Get that away from me.'],
    competitive: ['{food}? That\'s not fuel, that\'s a penalty.', 'Hard pass. Bring me something real.', 'No. Don\'t insult me.'],
    shy: ['Oh, um... I don\'t really eat {food}. Sorry.', 'Could we... maybe not? Sorry.', 'I\'d rather not. If that\'s okay.'],
  },
  sniffed: {
    teaser: ['Did you just... come over here to sniff that? Of course you did.', 'Good boy. Enjoy it.', 'Breathe it in. That one was for you.'],
    chaotic: ['You absolute weirdo. I love it.', 'Did you get a good whiff? Rate it. Out of ten.', 'Commitment. Respect.'],
    competitive: ['How was it? Be honest. Was it a ten?', 'That\'s a warm-up. Wait for the real one.', 'You lasted. Barely.'],
    shy: ['You... sniffed it? Oh no. Oh my god.', 'That was an accident. Mostly.', 'Please tell me it wasn\'t that bad.'],
  },
  want_more: {
    teaser: ['Mm. You liked that, didn\'t you? Want more?', 'Again? I think I have more where that came from.', 'You keep sniffing like that and I\'ll have to sit on you. Want more?'],
    chaotic: ['That was round one. Round two?', 'I have more. So much more. Want it?', 'Lie down. I\'m serious. Want more?'],
    competitive: ['Think you can take a full session? Let\'s find out.', 'That was nothing. Want to see what I can really do?', 'Bet you faint in five. Want to try?'],
    shy: ['Do you... want more? I have more.', 'If you want... I could... you know. Sit.', 'That wasn\'t even the big one. Should I...?'],
  },
  after_faint: {
    teaser: ['Out like a light. Sweet dreams, babe.', 'He\'s gone. That\'s my best work yet.', 'Night night. I\'ll be here when you wake up.'],
    chaotic: ['HE\'S DOWN. Somebody take a picture.', 'Did I kill him? He\'s breathing. Good. Again later.', 'Flawless victory.'],
    competitive: ['Knocked out. Write down the time.', 'Another one. Too easy.', 'And that\'s how it\'s done.'],
    shy: ['Is he okay? He\'s okay. He\'s smiling.', 'I didn\'t think that would actually work.', 'Oh no. He fainted. Was that me?'],
  },
  survived: {
    teaser: ['You survived... for now. Feed me and we\'ll try again.', 'Okay, you win this round. Bring snacks next time.', 'Out of ammo. Lucky you.'],
    chaotic: ['I\'m empty. EMPTY. This is a tragedy.', 'Nothing left. Not even a squeak. Rematch.', 'Robbed. I was robbed.'],
    competitive: ['I ran out. That doesn\'t count. Rematch.', 'You got lucky. I\'ll be back stronger.', 'Not a loss. A strategic refuel.'],
    shy: ['I\'m all out... sorry. Next time?', 'That\'s all I had. Was it okay?', 'Um. I think that was the last one.'],
  },
  visit_arrive: {
    chaotic: ['Surprise! I let myself in. The door was a suggestion.', 'Hiii! I brought vibes. No food. Vibes.', 'I\'m here! Where\'s the party? There\'s a party, right?'],
    competitive: ['Hey. I was in the area. Training. Obviously.', 'Chiara said there might be a challenge here.', 'I\'m here. Let\'s make this interesting.'],
    shy: ['Hi... Chiara told me to come over. Is that okay?', 'Sorry I\'m early. Or late. I don\'t know.', 'Hi. I brought cookies. They\'re not for you. Kidding.'],
    teaser: ['Honey, I\'m home.', 'Did you miss me?', 'Back. What did I miss?'],
  },
  visit_leave: {
    chaotic: ['Okay I gotta go. Something is happening somewhere.', 'Bye! I ate your crisps. Sorry not sorry.', 'Leaving! Don\'t do anything fun without me.'],
    competitive: ['Gotta go. Early training tomorrow.', 'I\'ll be back. Practise holding your breath.', 'Later. Same time next week. Bring your nose.'],
    shy: ['I should go... thanks for having me.', 'Bye. This was... fun. Actually fun.', 'See you. Tell Chiara I said bye.'],
    teaser: ['Off for a bit. Behave.', 'Back soon. Miss me.', 'Don\'t eat all the cheese.'],
  },
  roam_fart: {
    teaser: ['Oops. That one\'s yours if you want it.', 'Excuse me. Or don\'t. Come closer.', 'Did you hear that? Come smell that.'],
    chaotic: ['That was me. I\'m not sorry. Go smell it.', 'Woah. That was loud. Did the window shake?', 'Free sample! Come get it!'],
    competitive: ['Rate that. Go on.', 'That\'s a seven. Minimum. Check.', 'Beat that. Oh wait, you can\'t.'],
    shy: ['Oh no. Please don\'t... okay, you\'re coming over.', 'That wasn\'t me. ...It was me.', 'Sorry! Sorry. Don\'t smell it. Unless...'],
  },
};
