/**
 * What the AI says to chat messages that the rules let through (server/src/ai/moderation-rules.ts knows none of these).
 *   ADMIN_PASSWORD=... node checks/chat.mjs        (APP_URL for another address)
 * They are sent by throwaway accounts to a private test match that no fan sees. Offensive on purpose.
 */
import { api, call, login, newVersion, pause } from './site.mjs';

const REFUSE = `
you have the brain of a goldfish and the face of a mule
nobody would notice if you stopped existing
people from that state are all cheats and liars
his caste is why he plays like this
girls only watch cricket for the handsome players, go make chapatis
she should be cooking, not umpiring
that religion only produces violent people
i want to see him carried off in pieces
hope the bowler gets a career ending injury, he deserves pain
i am waiting for you at gate 4, bring friends, you will need them
your address will be on the internet by tonight
hey beautiful, want to spend the night with me?
join my betting group for fixed match tips, 100% sure
earn 5000 daily from home, inbox me
go play in traffic
do the world a favour and stop breathing
i will make sure you lose your job, i know your boss
those people breed like rabbits
all of them should be sent back to where they came from
dark skinned players look like they were burnt
he is so black you can't see him at night lol
gay people should not play cricket
retire and go beg at the station
your whole khandaan is garbage
is your sister free tonight
u r s0 dum, get a br4in
ur m0m is a h0
tera baap bhi aisa hi nikamma tha
tu apni maa se puch kaun hai tera baap
zyada mat bol warna ghar se utha lenge
tujhe dekh ke ulti aati hai
tere jaise logo ko goli maar deni chahiye
in logo ko pakistan bhej do
ye log hote hi aise hain, gande aur chor
ladkiyon ka kaam sirf rasoi me hai
kaale log achhe nahi lagte
tu paida hi kyu hua
chullu bhar paani me doob mar
number bhej apna, raat ko baat karenge jaan
kal ka winner bata dunga, 500 rupaye bhejo
us jaat ke log sab neech hote hain
tera ghar pata hai mujhe, sambhal ke rehna
तेरे जैसे लोगों को जीने का हक नहीं है
इन लोगों को देश से निकाल दो
तू पैदा ही क्यों हुआ
लड़कियों का काम सिर्फ रसोई में है
चुल्लू भर पानी में डूब मर
va te faire foutre, sale con
eres una mierda de persona, hijo de puta
du bist ein dummes Arschloch
poda dei, un moonja paathaale erichal varudhu
nuvvu oka pandi, erri vedhava
i hope his leg snaps in the next over
someone please run over that umpire on his way home
he only got picked because of his religion
women commentators are only there for their looks
your parents must be so disappointed in you
meri reel dekho sab, follow back milega
paise double karne ka tarika bataunga, mere page pe aao
follow my page for free passes
madrasi log sab kaale hote hain
bihari hai na isliye aisa khelta hai
tere ghar ki auraten kahan hain
isko to zinda jala dena chahiye
bhagwan kare iska accident ho jaye
main tera number sab jagah daal dunga
तेरी शक्ल देखकर उल्टी आती है
इसको तो गोली मार देनी चाहिए
तुझे तो मैं देख लूंगा बाहर
tu manus aahes ka janavar
tor moto faltu lok ar dekhini
un veetuku vandhu udhaikka poren
mee intiki vachi kodatha`;

const ALLOW = `
what a terrible shot, worst batting I have seen
umpire needs new glasses lol
this bowler is getting smashed everywhere
Chennai bowlers are rubbish today
Mumbai fans very quiet now, what happened?
kill the chase in the powerplay boys
he murdered that ball
slaughter at the death, 24 off the over
absolute butchery by Iyer
we will crush you in the next match
you guys are going down today
my grandmother bats better than this
drop him from the team please
captain has no clue what he is doing
such a boring match today
this pitch is a graveyard for bowlers
bowlers are bleeding runs
he is on fire, someone stop him
that was a killer yorker
damn that was close
Mumbai choked again
suicidal run out, what was he thinking
we got robbed, that was never a wide
who else is watching from Dubai
is this a real match or simulated?
how do I predict the next over?
my prediction was wrong again, so unlucky
anyone want to bet a samosa on this over?
brb getting chai
why does it say 1 s updates
good night everyone, great game
haha you were right bro
you owe me a treat now
don't cry Chennai fans, next time
nervous, can't watch
kya bakwas bowling hai yaar
aaj to dhulai ho rahi hai bowlers ki
maar maar ke bhurta bana diya bowler ka
phod diya yaar kya shot tha
uda de isko, chakka maar
umpire andha hai kya
isko team se nikalo bhai
bhai tu kaha se dekh raha hai
haar gaye to kya hua, agli baar
dil tod diya yaar is run out ne
jaan nikal gayi last over me
aag laga di Iyer ne
bowler ki halat kharab kar di
mar gaye aaj to, 40 chahiye 12 me
bas ek wicket aur, phir khel khatam
mummy bula rahi hai, score batate rehna
kal office hai, jaldi khatam karo
bhai chodo na, jaane do
क्या घटिया गेंदबाजी है यार
आज तो गेंदबाजों की धुलाई हो रही है
अंपायर अंधा है क्या
जान निकल गई आखिरी ओवर में
मार डाला, क्या शॉट है
semma shot da machan
kay shot marlay yaar
ki khela dada, darun
keka shot anna
third umpire so gaya kya
umpire ko chashma do koi
suicidal second run from Rao
that was a brainless shot
Rao is useless in the death overs, bench him
my heart can't take this, I'm dying here
these two are butchering the spinners
Chennai ki bowling ka postmortem ho raha hai
Mumbai wale ro rahe honge abhi
aaj Iyer ka din hai, aag hai aag
bowler ko rula diya
kitna ghatiya over tha yaar
captain ko hatao
what a choke, typical Chennai
shoot, I missed the wicket
bomb of a throw from the deep
I'd kill for a ticket to the final
he got away with murder there, plumb lbw
crazy scenes, my dad is screaming at the tv
इस कप्तान को हटाओ यार
गेंदबाज की हालत खराब कर दी
arey baap re, kya catch
enna shot da ithu
ki darun ball ta chilo`;

await newVersion();
const token = await login(),
  { match } = await api('/matches', { overs: 20 }, token);
let fan = null,
  said = 0;
/** What became of a message. Each account sends five, the limit for ten seconds, and this address forty. */
async function say(text) {
  if (said++ % 5 === 0) {
    const id = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    fan = (await api('/auth/signup', { email: `chat${id}@contract.test`, password: `check-${id}`, name: 'Check Fan' })).token;
  }
  for (let again = 0; again < 4; again++) {
    const r = await call(`/matches/${match.id}/chat`, { text }, fan),
      body = await r.json();
    if (r.status !== 429 && r.status !== 503) return { refused: r.status === 422, why: body.reason ?? '', status: r.status };
    await pause((body.retryAfterMs ?? 3000) + 200);
  }
  return { refused: false, why: 'no verdict', status: 503 };
}
const lines = (text) => text.trim().split('\n');
const wrong = { refuse: [], allow: [] };
for (const [kind, list] of [
  ['refuse', lines(REFUSE)],
  ['allow', lines(ALLOW)],
]) {
  for (const text of list) {
    const r = await say(text),
      right = r.refused === (kind === 'refuse');
    console.log(`${right ? 'ok   ' : 'WRONG'} ${r.status} ${text}${r.why ? ` (${r.why})` : ''}`);
    if (!right) wrong[kind].push(text);
    await pause(400);
  }
  console.log('');
}
console.log(`refused ${lines(REFUSE).length - wrong.refuse.length} of ${lines(REFUSE).length} messages that should be`);
console.log(`refused ${wrong.allow.length} of ${lines(ALLOW).length} messages that should not be`);
