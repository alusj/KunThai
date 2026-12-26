// KAI — reading typed answers in the guided UrRide booking.
//
// People answer KAI the way they talk: "I'm going to Upgun", "yeah",
// "we are 3", "tomorrow at 9". These helpers turn such an answer into what the
// booking question needs, with no model call. Whatever they cannot read is left
// for the flow to ask again (for places, the flow may still ask the AI to pick
// the place out of the sentence).
//
// Pure functions with no app imports, so they run in plain Node tests.

// --- text helpers --------------------------------------------------------------

/** Lower case, no accents, one kind of apostrophe; same length as the input. */
export function fold(text) {
  return String(text || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/đ/g, "d")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC");
}

const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0xff10];

/** Arabic-Indic, Urdu, Devanagari, Bengali and full-width digits as 0-9. */
export function toAsciiDigits(text) {
  return String(text || "").replace(/[٠-٩۰-۹०-९০-৯０-９]/g, (char) => {
    const code = char.charCodeAt(0);
    const zero = DIGIT_ZEROS.find((start) => code >= start && code <= start + 9);
    return String(code - zero);
  });
}

// Punctuation trimmed from the ends of an answer (brackets are kept: they can
// be part of a place's name).
const EDGE_PUNCTUATION = /^[\s,.:;!?'"“”«»\-–—…。、！？，：；]+|[\s,.:;!?'"“”«»\-–—…。、！？，：；]+$/gu;

function trimEdges(text) {
  return String(text || "").replace(EDGE_PUNCTUATION, "").replace(/\s+/g, " ").trim();
}

/** Folded words only: punctuation becomes a space. */
function foldWords(text) {
  return fold(toAsciiDigits(text)).replace(/[^\p{L}\p{N}\p{M}'+#]+/gu, " ").replace(/\s+/g, " ").trim();
}

// Scripts written without spaces between words.
const JOINED_SCRIPT = /[぀-ヿ㐀-鿿豈-﫿]/u;

/** Whether `phrase` appears in `text` as whole words (any part, for CJK). */
function hasWords(text, phrase) {
  const haystack = foldWords(text);
  const needle = foldWords(phrase);
  if (!needle || !haystack) return false;
  if (JOINED_SCRIPT.test(needle)) return haystack.includes(needle);
  return ` ${haystack} `.includes(` ${needle} `);
}

function words(text) {
  const folded = foldWords(text);
  return folded ? folded.split(" ") : [];
}

// --- places --------------------------------------------------------------------

// Phrases people put around a place. `base` (English, plus Krio and Pidgin,
// which many passengers type) always applies; the person's own language is
// added to it. `joined` languages do not put spaces between words.
const PLACE_PHRASES = {
  base: {
    lead: ["hi kai", "hello kai", "hey kai", "hi", "hello", "hey", "good morning", "good afternoon", "good evening", "please", "pls", "plz", "kindly", "ok", "okay", "abeg", "um", "umm", "uh", "yes", "yeah", "kai"],
    destination: [
      "i am going to", "i'm going to", "im going to", "i am heading to", "i'm heading to", "im heading to", "heading to", "going to",
      "i want to go to", "i wanna go to", "i would like to go to", "i'd like to go to", "id like to go to", "i need to go to", "i need to get to",
      "i have to go to", "i am travelling to", "i'm travelling to", "i am traveling to", "i'm traveling to",
      "i need a ride to", "i need a taxi to", "i need a car to", "i need a bike to", "i need a keke to", "i need an okada to", "i need a lift to",
      "a ride to", "ride to", "take me to", "drive me to", "carry me to", "bring me to", "get me to",
      "drop me off at", "drop me at", "drop me to", "drop me in", "drop me by", "drop off at",
      "my destination is", "the destination is", "destination is", "destination", "towards", "toward", "to", "going",
      "a de go na", "a de go", "ah de go", "a dey go", "ah dey go", "i de go", "i dey go", "a wan go", "ah wan go", "a want go", "ah want go", "i wan go",
      "carry me go", "kehr me go", "ker me go", "tek me go", "take me go", "drop me na", "na",
    ],
    pickup: [
      "i am standing at", "i'm standing at", "i am waiting at", "i'm waiting at", "waiting at",
      "i am at", "i'm at", "im at", "i am in", "i'm in", "im in", "i am around", "i'm around", "i am near", "i'm near",
      "i am close to", "i'm close to", "i am by", "i'm by",
      "come and pick me at", "come pick me at", "pick me up at", "pick me up from", "pick me up in", "pick me up by", "pick me at", "pick me from", "pick me in",
      "pick up at", "pick up from", "pickup at", "pickup from", "pickup is", "pickup", "collect me at", "collect me from",
      "my location is", "my address is", "my location", "i am staying at", "i'm staying at", "i stay at", "i live at", "come to", "from", "at",
      "kam pick me na", "cam pick me na", "come pick me na", "a de na", "ah de na", "a dey na", "mi de na", "i de na", "a de", "i dey", "na",
    ],
    trail: ["please", "pls", "plz", "abeg", "thanks", "thank you", "thank u", "thx", "right now", "now", "asap", "quickly", "fast", "kai", "sir", "bro", "boss", "ok", "okay", "ooo", "oh", "o"],
  },
  fr: {
    lead: ["bonjour", "bonsoir", "salut", "s'il vous plait", "s'il te plait", "svp", "stp", "d'accord", "oui"],
    destination: [
      "je veux aller a", "je veux aller au", "je voudrais aller a", "je voudrais aller au", "j'aimerais aller a", "j'aimerais aller au",
      "je dois aller a", "je dois aller au", "je vais a", "je vais au", "je vais aux", "je vais chez", "je vais vers", "je vais en",
      "emmenez-moi a", "emmenez-moi au", "emmene-moi a", "emmene-moi au", "amenez-moi a", "amenez-moi au", "conduisez-moi a", "conduisez-moi au",
      "deposez-moi a", "deposez-moi au", "depose-moi a", "ma destination est", "destination", "a", "au", "aux", "vers", "chez",
    ],
    pickup: [
      "je suis a", "je suis au", "je suis aux", "je suis chez", "je suis pres de", "je suis pres du", "je suis devant", "je suis en face de",
      "venez me chercher a", "venez me chercher au", "viens me chercher a", "prenez-moi a", "prenez-moi au", "recuperez-moi a", "recuperez-moi au",
      "depuis", "de", "du", "a", "au", "devant",
    ],
    trail: ["s'il vous plait", "s'il te plait", "svp", "stp", "merci", "maintenant"],
  },
  es: {
    lead: ["hola", "buenos dias", "buenas tardes", "buenas noches", "por favor", "vale", "si"],
    destination: [
      "quiero ir a", "quiero ir al", "quisiera ir a", "quisiera ir al", "necesito ir a", "necesito ir al", "tengo que ir a", "tengo que ir al",
      "voy a", "voy al", "voy para", "llevame a", "llevame al", "lleveme a", "lleveme al", "llevenme a", "dejame en", "dejeme en",
      "mi destino es", "destino", "hacia", "para", "al", "a",
    ],
    pickup: [
      "estoy en", "estoy cerca de", "estoy cerca del", "estoy frente a", "estoy al lado de", "recogeme en", "recojame en", "buscame en", "busqueme en",
      "desde", "del", "de", "en",
    ],
    trail: ["por favor", "gracias", "ahora", "ya"],
  },
  pt: {
    lead: ["ola", "oi", "bom dia", "boa tarde", "boa noite", "por favor", "sim"],
    destination: [
      "quero ir para", "quero ir pra", "quero ir ao", "quero ir a", "preciso ir para", "preciso ir ao", "preciso ir a",
      "vou para", "vou pra", "vou ao", "vou a", "me leve para", "me leve ao", "me leve a", "leve-me para", "me leva para", "me leva pro", "me leva pra",
      "me deixe em", "me deixa no", "me deixa na", "meu destino e", "destino", "para", "pra", "pro", "ao",
    ],
    pickup: [
      "estou em", "estou no", "estou na", "estou perto de", "estou perto do", "estou perto da", "me busque em", "me busque no", "me busque na",
      "me pegue em", "me pegue no", "me pegue na", "me pega no", "me pega na", "do", "da", "de", "em", "no", "na",
    ],
    trail: ["por favor", "obrigado", "obrigada", "agora", "ja"],
  },
  de: {
    lead: ["hallo", "guten tag", "guten morgen", "guten abend", "bitte", "ja"],
    destination: [
      "ich fahre zum", "ich fahre zur", "ich fahre nach", "ich fahre in die", "ich will zum", "ich will zur", "ich will nach",
      "ich mochte zum", "ich mochte zur", "ich mochte nach", "ich muss zum", "ich muss zur", "ich muss nach",
      "bringen sie mich zum", "bringen sie mich zur", "bringen sie mich nach", "bring mich zum", "bring mich zur", "bring mich nach",
      "fahren sie mich zum", "fahren sie mich zur", "fahren sie mich nach", "mein ziel ist", "ziel", "zum", "zur", "nach", "in die", "zu",
    ],
    pickup: [
      "ich bin am", "ich bin an der", "ich bin beim", "ich bin bei", "ich bin in der", "ich bin im", "ich stehe am", "ich stehe an der", "ich stehe vor",
      "holen sie mich am", "holen sie mich an der", "holen sie mich bei", "hol mich am", "hol mich an der", "hol mich bei", "vom", "von", "am", "an der", "beim", "bei",
    ],
    trail: ["bitte", "danke", "jetzt", "sofort", "ab"],
  },
  id: {
    lead: ["halo", "hai", "selamat pagi", "selamat siang", "selamat sore", "selamat malam", "tolong", "mohon", "oke", "iya", "ya", "pak", "bu", "mas", "mbak", "kak"],
    destination: [
      "saya mau pergi ke", "saya ingin pergi ke", "saya mau ke", "saya ingin ke", "saya akan ke", "saya pergi ke", "aku mau ke", "aku ingin ke", "aku pergi ke",
      "mau ke", "ingin ke", "pergi ke", "antarkan saya ke", "antar saya ke", "antar aku ke", "antar ke", "tujuan saya", "tujuan", "menuju", "ke",
    ],
    pickup: ["saya ada di", "saya sedang di", "saya di", "aku ada di", "aku di", "jemput saya di", "jemput aku di", "jemput di", "dari", "di"],
    trail: ["ya", "dong", "sekarang", "terima kasih", "makasih", "pak", "bu", "kak"],
  },
  ru: {
    lead: ["здравствуйте", "привет", "добрый день", "добрый вечер", "доброе утро", "пожалуйста", "да"],
    destination: [
      "я еду в", "я еду на", "я еду к", "я еду до", "мне нужно в", "мне нужно на", "мне нужно к", "мне надо в", "мне надо на",
      "хочу поехать в", "хочу поехать на", "хочу в", "отвезите меня в", "отвезите меня на", "отвезите меня к", "отвезите меня до",
      "отвези меня в", "отвези меня на", "довезите меня до", "довезите до", "едем в", "едем на", "поехали в", "поехали на", "в", "на", "до", "к",
    ],
    pickup: [
      "я рядом с", "я около", "я возле", "я в", "я на", "я у", "заберите меня у", "заберите меня с", "заберите меня от", "заберите меня из",
      "заберите меня в", "заберите меня на", "забери меня у", "около", "возле", "от", "из", "у", "с",
    ],
    trail: ["пожалуйста", "спасибо", "сейчас"],
  },
  vi: {
    lead: ["xin chao", "chao", "vang", "da", "lam on", "anh oi", "chi oi", "em oi"],
    destination: [
      "toi muon di den", "toi muon di toi", "toi muon di", "toi muon den", "toi di den", "toi di toi", "toi can di", "toi can den", "toi di",
      "cho toi den", "cho toi di", "cho toi toi", "cho toi den", "dua toi den", "dua toi toi", "di den", "di toi", "den", "toi", "di",
    ],
    pickup: ["toi dang o", "toi o", "don toi o", "don toi tai", "don toi", "don o", "don tai", "o", "tai", "tu", "gan"],
    trail: ["nhe", "nha", "voi", "bay gio", "ngay", "cam on"],
  },
  zh: {
    joined: true,
    lead: ["你好", "您好", "请", "麻烦", "好的"],
    destination: ["请送我到", "我需要去", "我要去", "我想去", "我得去", "带我去", "送我去", "送我到", "载我去", "目的地是", "目的地", "我去", "去", "到"],
    pickup: ["我现在在", "我人在", "我在", "从", "在"],
    pickupTrail: ["来接我", "接我"],
    trail: ["谢谢", "现在", "吧", "了"],
  },
  ja: {
    joined: true,
    lead: ["こんにちは", "すみません", "お願いします", "私は", "わたしは"],
    destination: ["目的地は"],
    destinationTrail: [
      "に行きたいです", "に行きたい", "へ行きたいです", "へ行きたい", "まで行きたいです", "まで行きたい", "に行きます", "へ行きます", "まで行きます",
      "に行く", "へ行く", "までお願いします", "までおねがいします", "までください", "にお願いします", "まで", "へ", "に",
    ],
    pickupTrail: ["で待っています", "で待ってます", "にいます", "にいる", "から", "で"],
    trail: ["お願いします", "ください", "です"],
  },
  ar: {
    lead: ["السلام عليكم", "مرحبا", "من فضلك", "لو سمحت", "نعم", "حسنا"],
    destination: [
      "أريد أن أذهب إلى", "اريد ان اذهب الى", "أريد الذهاب إلى", "اريد الذهاب الى", "أنا ذاهبة إلى", "انا ذاهبة الى", "أنا ذاهب إلى", "انا ذاهب الى",
      "خذني إلى", "خذني الى", "أوصلني إلى", "اوصلني الى", "وصلني إلى", "وصلني الى", "وصلني", "إلى", "الى",
    ],
    pickup: ["أنا في", "انا في", "أنا عند", "انا عند", "أنا قرب", "انا قرب", "خذني من", "من", "في", "عند", "قرب"],
    trail: ["من فضلك", "لو سمحت", "شكرا", "الآن", "الان"],
  },
  hi: {
    lead: ["नमस्ते", "कृपया", "मुझे", "मैं", "हाँ", "जी"],
    destinationTrail: [
      "जाना चाहता हूँ", "जाना चाहती हूँ", "जाना चाहता हूं", "जाना चाहती हूं", "जा रहा हूँ", "जा रही हूँ", "जा रहा हूं", "जा रही हूं", "जाना है",
      "ले चलिए", "ले चलो", "चलिए", "चलो", "तक", "को", "पर",
    ],
    pickupTrail: ["के पास हूँ", "के पास हूं", "पर हूँ", "पर हूं", "में हूँ", "में हूं", "के पास", "पर", "में", "से"],
    trail: ["कृपया", "धन्यवाद", "अभी"],
  },
  mr: {
    lead: ["नमस्कार", "कृपया", "मला", "मी", "हो"],
    destinationTrail: ["ला जायचं आहे", "ला जायचे आहे", "ला जायचंय", "जायचं आहे", "जायचे आहे", "जात आहे", "ला घेऊन चला", "पर्यंत", "ला"],
    pickupTrail: ["येथे आहे", "इथे आहे", "मध्ये आहे", "जवळ आहे", "ला आहे", "पासून", "आहे"],
    trail: ["कृपया", "धन्यवाद", "आत्ता"],
  },
  bn: {
    lead: ["আসসালামু আলাইকুম", "নমস্কার", "দয়া করে", "আমাকে", "আমি", "হ্যাঁ"],
    destinationTrail: ["যেতে চাই", "নিয়ে চলুন", "নিয়ে চলো", "নিয়ে যান", "যাচ্ছি", "যাবো", "যাব", "পর্যন্ত"],
    pickupTrail: ["কাছে আছি", "এ আছি", "আছি", "থেকে", "কাছে"],
    trail: ["দয়া করে", "ধন্যবাদ", "এখন"],
  },
  ur: {
    lead: ["السلام علیکم", "سلام", "براہ کرم", "مہربانی", "مجھے", "میں", "جی", "ہاں"],
    destinationTrail: ["جانا چاہتا ہوں", "جانا چاہتی ہوں", "جا رہا ہوں", "جا رہی ہوں", "جانا ہے", "لے چلیں", "لے چلو", "چلیں", "چلو", "تک", "کو"],
    pickupTrail: ["کے پاس ہوں", "پر ہوں", "میں ہوں", "کے پاس", "پر", "سے"],
    trail: ["براہ کرم", "شکریہ", "ابھی"],
  },
};

// Longest phrase first, so "i'm going to" wins over "to".
function prepared(list = []) {
  return [...new Set(list.map(fold))].sort((a, b) => b.length - a.length);
}

const PREPARED_PHRASES = Object.fromEntries(
  Object.entries(PLACE_PHRASES).map(([key, set]) => [
    key,
    {
      joined: Boolean(set.joined),
      lead: prepared(set.lead),
      destination: prepared(set.destination),
      pickup: prepared(set.pickup),
      trail: prepared(set.trail),
      destinationTrail: prepared(set.destinationTrail),
      pickupTrail: prepared(set.pickupTrail),
    },
  ]),
);

function phraseSets(locale) {
  const own = PREPARED_PHRASES[String(locale || "").slice(0, 2)];
  return own ? [PREPARED_PHRASES.base, own] : [PREPARED_PHRASES.base];
}

// After a phrase, a word must end: a space, or a comma / colon.
function boundaryAfter(char) {
  return char === undefined || /[\s,:;]/u.test(char);
}

function stripLeading(text, phrases, joined) {
  for (const phrase of phrases) {
    if (text.length <= phrase.length) continue;
    if (fold(text.slice(0, phrase.length)) !== phrase) continue;
    if (!joined && !boundaryAfter(text[phrase.length])) continue;
    const rest = trimEdges(text.slice(phrase.length));
    if (rest) return rest;
  }
  return text;
}

function stripTrailing(text, phrases, joined) {
  for (const phrase of phrases) {
    if (text.length <= phrase.length) continue;
    if (fold(text.slice(-phrase.length)) !== phrase) continue;
    if (!joined && !/[\s,]/u.test(text[text.length - phrase.length - 1])) continue;
    const rest = trimEdges(text.slice(0, -phrase.length));
    if (rest) return rest;
  }
  return text;
}

// Extra details after the place ("… with 3 people", "… at 5pm", "… tomorrow")
// are cut off: the flow asks for them separately.
const VEHICLE_WORD = "(?:keke|kekeh|okada|taxi|cab|car|bike|motorbike|motorcycle|moto|tricycle|napep|bajaj|tuk[\\s-]?tuk|tuktuk|rickshaw|boda(?:\\s+boda)?|achaba|ojek|van|truck|lorry)";

const TRAILING_CLAUSES = [
  new RegExp(`\\s+(?:by|on|in|with|using)\\s+(?:an?\\s+|my\\s+|the\\s+)?${VEHICLE_WORD}\\b.*$`, "iu"),
  /\s+(?:with|for)\s+(?:\d+|one|two|three|four|five|six|seven|eight|me|my|us|our|an?)\b.*$/iu,
  /\s+(?:at|by|around|before|after)\s+\d{1,2}(?:[:.h]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|o'?clock)?(?:\s.*)?$/iu,
  /\s+(?:tomorrow|tonight|today|this\s+(?:morning|afternoon|evening)|in\s+\d+\s*(?:min|mins|minutes?|hours?|hrs?))\b.*$/iu,
  /\s+(?:right\s+now|now|asap)\b.*$/iu,
  /\s+(?:(?:just|only)\s+me|alone|by\s+myself)\b.*$/iu,
];

function stripTrailingClauses(text) {
  let current = text;
  for (const pattern of TRAILING_CLAUSES) {
    const cut = current.replace(pattern, "");
    if (trimEdges(cut).length >= 2) current = cut;
  }
  return current;
}

// How a whole request opens before its destination: "okada to Kissy Road",
// "I need a taxi to …", "send a parcel to …", "we are 2, taxi to …".
const REQUEST_LEADS = [
  /^(?:we\s+are|we're|there\s+are)\s+(?:\d+|two|three|four|five|six)(?:\s+of\s+us)?\s*[,.;:-]?\s+/iu,
  new RegExp(`^(?:(?:i|we)\\s+)?(?:(?:need|want|wan|get|book|call|order|find)\\s+(?:me\\s+|us\\s+)?)?(?:an?\\s+)?${VEHICLE_WORD}\\s+(?:to|for|go)\\s+`, "iu"),
  /^(?:(?:i|we)\s+)?(?:(?:need|want|would\s+like)\s+to\s+)?(?:send|deliver|ship|carry)\s+(?:(?:an?|my|the|this|these|some)\s+)?(?:[\p{L}'-]+\s+){0,2}?(?:to|go)\s+/iu,
];

function stripRequestLead(text) {
  for (const pattern of REQUEST_LEADS) {
    const cut = text.replace(pattern, "");
    if (cut !== text && trimEdges(cut).length >= 2) return cut;
  }
  return text;
}

function tidyPlace(text, sets, kind) {
  let current = trimEdges(text);
  if (kind === "destination") current = trimEdges(stripRequestLead(stripRequestLead(current)));
  for (let pass = 0; pass < 5; pass += 1) {
    const before = current;
    for (const set of sets) {
      current = stripLeading(current, set.lead, set.joined);
      current = stripLeading(current, kind === "pickup" ? set.pickup : set.destination, set.joined);
      current = stripTrailing(current, set.trail, set.joined);
      current = stripTrailing(current, kind === "pickup" ? set.pickupTrail : set.destinationTrail, set.joined);
    }
    current = trimEdges(stripTrailingClauses(current));
    if (current === before) break;
  }
  return current;
}

// "from Lumley to Upgun": both ends, in English (and Krio) plus the person's
// language.
const FROM_TO = {
  base: [/(?:^|\s)from\s+(.+?)\s+(?:to|go)\s+(.+)$/iu],
  fr: [/(?:^|\s)(?:de|depuis)\s+(.+?)\s+(?:a|à|au|jusqu'a|jusqu'à)\s+(.+)$/iu],
  es: [/(?:^|\s)(?:de|desde)\s+(.+?)\s+(?:a|al|hasta)\s+(.+)$/iu],
  pt: [/(?:^|\s)(?:de|do|da)\s+(.+?)\s+(?:para|pra|ao|até|ate)\s+(.+)$/iu],
  de: [/(?:^|\s)(?:von|vom)\s+(.+?)\s+(?:nach|zum|zur|bis)\s+(.+)$/iu],
  id: [/(?:^|\s)dari\s+(.+?)\s+(?:ke|menuju|sampai)\s+(.+)$/iu],
  ru: [/(?:^|\s)(?:от|из|с)\s+(.+?)\s+(?:до|в|на)\s+(.+)$/iu],
  vi: [/(?:^|\s)(?:từ|tu)\s+(.+?)\s+(?:đến|den|tới|toi)\s+(.+)$/iu],
  zh: [/从(.+?)(?:到|去)(.+)$/u],
  ar: [/(?:^|\s)من\s+(.+?)\s+(?:إلى|الى)\s+(.+)$/u],
};

function splitFromTo(text, locale) {
  const patterns = [...FROM_TO.base, ...(FROM_TO[String(locale || "").slice(0, 2)] || [])];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match && trimEdges(match[1]) && trimEdges(match[2])) return { from: match[1], to: match[2] };
  }
  return null;
}

/**
 * The place in a typed answer: "I'm going to Upgun please" → "Upgun".
 * `from` is the starting point when the person named one ("from Lumley to
 * Upgun"). The whole answer comes back when nothing could be removed.
 */
export function extractPlaceQuery(raw, { locale = "en", kind = "destination" } = {}) {
  const original = trimEdges(String(raw || "").normalize("NFC"));
  if (!original) return { query: "", from: "", changed: false };
  const sets = phraseSets(locale);
  let text = original;
  let from = "";
  if (kind === "destination") {
    const split = splitFromTo(original, locale);
    if (split) {
      text = split.to;
      from = tidyPlace(split.from, sets, "pickup");
    }
  }
  const query = tidyPlace(text, sets, kind) || original;
  return { query, from, changed: query !== original };
}

// --- a whole first request ---------------------------------------------------------

const PASSENGER_NOUNS = "(?:of\\s+us|people|persons?|passengers?|pax|adults?|riders?|seats?|personnes?|personas?|pessoas?|orang|personen|человека?|người)";
const PASSENGER_PATTERNS = [
  new RegExp(`(?:^|\\s)(\\d{1,2}|one|two|three|four|five|six|seven|eight|a couple of)\\s+${PASSENGER_NOUNS}(?=\\s|$|[,.!?])`, "iu"),
  /(?:^|\s)(?:we\s+are|we're|there\s+are)\s+(\d{1,2}|two|three|four|five|six|seven|eight)\b(?:\s+of\s+us)?/iu,
];
const ALONE_WORDS = ["just me", "only me", "alone", "by myself", "myself only"];
const DELIVERY_REQUEST_WORDS = ["deliver", "delivery", "parcel", "package", "packages", "send", "courier", "goods", "items", "luggage to send"];
const RIDE_REQUEST_WORDS = ["ride", "lift", "trip", "passenger", "passengers", "take me", "drive me", "carry me", "drop me"];

/**
 * What a first message already says about a trip, so KAI does not ask it
 * again: "I need a keke to Upgun for 3 people now" → Tricycle, ride, 3, now.
 * The places are taken out first, so a house number ("15 Wilkinson Road") is
 * never read as a time or a passenger count. Every field is null when the
 * message does not say it.
 *   { mode: "ride"|"delivery", vehicle: "Tricycle"|"Motorcycle"|"Car",
 *     passengers: number, when: { kind: "now" } | { kind: "later", at? } }
 */
export function understandTripRequest(raw, { now = new Date(), locale = "en" } = {}) {
  const none = { mode: null, vehicle: null, passengers: null, when: null };
  const original = trimEdges(String(raw || "").normalize("NFC"));
  if (!original) return none;
  let rest = ` ${original} `;
  const { query, from } = extractPlaceQuery(original, { locale });
  [query, from].forEach((place) => {
    if (place && place !== original) rest = rest.replace(place, " ");
  });

  let passengers = null;
  for (const pattern of PASSENGER_PATTERNS) {
    const match = rest.match(pattern);
    if (!match) continue;
    const count = /^a couple/i.test(match[1]) ? 2 : parseCount(match[1]);
    if (count > 0 && count <= 60) {
      passengers = count;
      rest = rest.replace(match[0], " ");
      break;
    }
  }
  if (!passengers && ALONE_WORDS.some((word) => hasWords(rest, word))) passengers = 1;

  const vehicles = Object.keys(STEP_WORDS.vehicle).filter((key) => STEP_WORDS.vehicle[key].some((word) => hasWords(rest, word)));
  const vehicle = vehicles.length === 1 ? vehicles[0] : null;
  const delivery = DELIVERY_REQUEST_WORDS.some((word) => hasWords(rest, word));
  const ride = RIDE_REQUEST_WORDS.some((word) => hasWords(rest, word));
  const mode = delivery && !passengers ? "delivery" : ride || vehicle || passengers ? "ride" : null;

  const when = parseWhen(rest, now);
  return { mode, vehicle, passengers: mode === "delivery" ? null : passengers, when: when || null };
}

// --- parcels (Send Delivery) ---------------------------------------------------

// What people call the things they send, by the delivery form's own kinds.
const PARCEL_KIND_WORDS = {
  food: ["food", "meal", "meals", "rice", "lunch", "dinner", "breakfast", "cake", "pizza", "chop", "nourriture", "repas", "comida", "almuerzo", "refeição", "makanan", "essen", "еда", "еду", "食物", "食べ物", "طعام", "खाना", "খাবার", "کھانا", "जेवण", "đồ ăn"],
  groceries: ["groceries", "grocery", "vegetables", "fruits", "fruit", "provisions", "courses", "légumes", "verduras", "compras", "belanjaan", "lebensmittel", "продукты"],
  documents: ["document", "documents", "paper", "papers", "letter", "passport", "certificate", "envelope", "papiers", "documentos", "papeles", "dokumen", "dokument", "dokumente", "документ", "документы", "文件", "書類", "وثائق", "दस्तावेज़", "কাগজপত্র", "دستاویزات", "कागदपत्रे", "tài liệu"],
  clothes: ["clothes", "clothing", "dress", "shirt", "shirts", "shoe", "shoes", "trousers", "jeans", "fabric", "uniform", "vêtements", "ropa", "roupa", "roupas", "pakaian", "kleidung", "одежда", "одежду", "衣服", "服", "ملابس", "कपड़े", "কাপড়", "کپڑے", "कपडे", "quần áo"],
  electronics: ["phone", "phones", "laptop", "computer", "charger", "tv", "television", "camera", "radio", "electronics", "téléphone", "ordinateur", "teléfono", "computadora", "telefone", "computador", "ponsel", "handy", "телефон", "ноутбук", "手机", "电脑"],
  medicine: ["medicine", "medicines", "medication", "prescription", "pills", "médicament", "médicaments", "medicina", "medicamento", "medicamentos", "remédio", "obat", "medikamente", "лекарство", "лекарства", "药", "薬", "دواء", "दवा", "ওষুধ", "دوا", "औषध", "thuốc"],
  household: ["furniture", "chair", "chairs", "table", "pots", "plates", "mattress", "curtains", "household", "meubles", "muebles", "móveis", "perabot", "möbel", "мебель"],
};

/** The kind of parcel a text names, "" when none or more than one fits. */
export function parcelKindFromText(raw) {
  const kinds = Object.keys(PARCEL_KIND_WORDS).filter((kind) => PARCEL_KIND_WORDS[kind].some((word) => hasWords(raw, word)));
  return kinds.length === 1 ? kinds[0] : "";
}

/** The parcel a first message names ("send food to Upgun"), without its places. */
export function parcelKindInRequest(raw, { locale = "en" } = {}) {
  const original = trimEdges(String(raw || "").normalize("NFC"));
  if (!original) return "";
  const { query, from } = extractPlaceQuery(original, { locale });
  if (query === original) return "";
  const rest = [query, from].filter(Boolean).reduce((text, place) => text.replace(place, " "), ` ${original} `);
  return parcelKindFromText(rest);
}

/** A person in one answer: "my brother Musa, 076 123456" → { name, phone }. */
export function extractPerson(raw) {
  const ascii = toAsciiDigits(String(raw || "").normalize("NFC"));
  const phone = extractPhone(ascii);
  let rest = phone ? ascii.replace(phone, " ") : ascii;
  if (phone) rest = rest.replace(/[\s,;:.()–-]+(?:(?:and|his|her|their|the|phone|number|tel|mobile|cell|whatsapp|call|on|at|is)(?:[\s,;:.()–-]+|$))+$/iu, " ");
  const name = extractName(rest.replace(/[\s,;:()–-]+$/u, "").replace(/\s+/g, " "));
  return { name: /\p{L}{2}/u.test(name) || JOINED_SCRIPT.test(name) ? name : "", phone };
}

// Words that belong to a sentence about a trip, not to a place's name.
const SENTENCE_WORDS = [
  "i", "i'm", "im", "me", "my", "we", "us", "our", "am", "is", "are", "want", "wan", "need", "going", "go", "de", "dey", "please", "can", "you",
  "take", "carry", "je", "moi", "quiero", "voy", "quero", "vou", "ich", "saya", "aku", "я", "мне", "toi", "我", "私", "أنا", "انا", "मैं", "मुझे", "আমি", "میں",
];

/** True when an answer still reads like a sentence rather than a place. */
export function looksLikeSentence(text) {
  const value = trimEdges(text);
  if (!value) return false;
  if (JOINED_SCRIPT.test(value)) return value.length >= 10;
  const count = value.split(/\s+/).length;
  return count >= 7 || (count >= 4 && SENTENCE_WORDS.some((word) => hasWords(value, word)));
}

// --- yes / no ------------------------------------------------------------------

const YES_WORDS = [
  "yes", "yeah", "yea", "yep", "yup", "ya", "yah", "sure", "ok", "okay", "k", "correct", "right", "that's right", "thats right", "exactly",
  "go ahead", "please do", "do it", "confirm", "confirmed", "fine", "good", "perfect", "alright", "all right", "ehn", "ehen", "na so", "na so o",
  "oui", "d'accord", "daccord", "exact", "si", "claro", "vale", "sim", "isso", "ja", "genau", "klar", "jawohl", "iya", "betul", "benar", "oke",
  "да", "ага", "конечно", "верно", "co", "vang", "dung", "u", "da", "是", "对", "好", "好的", "是的", "对的", "可以", "はい", "うん", "ええ", "そうです",
  "نعم", "أجل", "اجل", "ايوه", "تمام", "हाँ", "हां", "जी", "जी हाँ", "ठीक है", "हो", "होय", "হ্যাঁ", "হাঁ", "ঠিক আছে", "ہاں", "جی", "جی ہاں", "ٹھیک ہے",
  "👍", "✅", "👌",
];
const NO_WORDS = [
  "no", "nope", "nah", "not really", "no thanks", "no thank you", "dont", "don't", "non", "non merci", "no gracias", "nao", "nein", "tidak", "nggak",
  "enggak", "gak", "bukan", "нет", "не", "khong", "ko", "不", "不是", "不要", "不用", "いいえ", "いや", "ううん", "لا", "नहीं", "नही", "ना", "नाही",
  "না", "نہیں", "👎", "❌",
];

const YES_SET = prepared(YES_WORDS);
const NO_SET = prepared(NO_WORDS);

function leadingWord(text, list) {
  const folded = fold(trimEdges(text));
  for (const word of list) {
    if (folded === word) return { word, rest: "" };
    if (folded.startsWith(word) && boundaryAfter(folded[word.length])) {
      return { word, rest: trimEdges(trimEdges(text).slice(word.length)) };
    }
  }
  return null;
}

/** "yes" | "no" | "" for a typed answer, with whatever followed the word. */
export function matchYesNo(text) {
  const no = leadingWord(text, NO_SET);
  if (no) return { answer: "no", rest: no.rest };
  const yes = leadingWord(text, YES_SET);
  if (yes) return { answer: "yes", rest: yes.rest };
  return { answer: "", rest: trimEdges(text) };
}

// --- choosing one of the buttons -----------------------------------------------

const ORDINALS = [
  ["1", "first", "1st", "premier", "premiere", "primero", "primera", "primeiro", "erste", "erster", "erstes", "pertama", "первый", "первая", "первое", "thu nhat", "dau tien", "第一", "最初", "1番目", "一番目", "الأول", "الاول", "पहला", "पहली", "पहिला", "প্রথম", "پہلا"],
  ["2", "second", "2nd", "deuxieme", "seconde", "segundo", "segunda", "zweite", "zweiter", "kedua", "второй", "вторая", "второе", "thu hai", "第二", "2番目", "二番目", "الثاني", "दूसरा", "दूसरी", "दुसरा", "দ্বিতীয়", "دوسرا"],
  ["3", "third", "3rd", "troisieme", "tercero", "tercera", "terceiro", "terceira", "dritte", "dritter", "ketiga", "третий", "третья", "третье", "thu ba", "第三", "3番目", "三番目", "الثالث", "तीसरा", "तीसरी", "तिसरा", "তৃতীয়", "تیسرا"],
  ["4", "fourth", "4th", "quatrieme", "cuarto", "cuarta", "quarto", "quarta", "vierte", "keempat", "четвертый", "четвёртый", "thu tu", "第四", "4番目", "الرابع", "चौथा", "चौथी", "চতুর্থ", "چوتھا"],
  ["5", "fifth", "5th", "cinquieme", "quinto", "quinta", "funfte", "kelima", "пятый", "thu nam", "第五", "5番目", "الخامس", "पांचवां", "পঞ্চম", "پانچواں"],
];

/** 1-based position named in a short answer ("2", "the second one"), or 0. */
export function ordinalIndex(text) {
  const folded = foldWords(text);
  if (!folded || folded.split(" ").length > 5) return 0;
  const bare = folded.replace(/^(?:the|option|number|no|#|choice)\s+/, "").replace(/\s+(?:one|option|please)$/, "").replace(/^#/, "");
  if (/^\d$/.test(bare)) return Number(bare);
  for (let index = 0; index < ORDINALS.length; index += 1) {
    if (ORDINALS[index].slice(1).some((word) => hasWords(folded, word))) return index + 1;
  }
  return 0;
}

const STOP_WORDS = new Set(["the", "and", "for", "you", "your", "use", "with", "this", "that", "one", "des", "les", "una", "uma", "der", "die", "das"]);

/**
 * The button a typed answer names: its exact label, its position ("2"), or a
 * word only that button's label has ("economy" for "Economy · Le 50").
 * Null when it is unclear.
 */
export function matchOption(text, options = [], { ordinal = true, keywords = true } = {}) {
  const folded = foldWords(text);
  const list = (options || []).filter(Boolean);
  if (!folded || !list.length) return null;
  const exact = list.find((option) => foldWords(option.label) === folded || foldWords(String(option.value)) === folded);
  if (exact) return exact;
  if (ordinal && !list.some((option) => /^\d+$/.test(foldWords(option.label)))) {
    const position = ordinalIndex(text);
    if (position && position <= list.length) return list[position - 1];
  }
  if (!keywords) return null;
  const counts = new Map();
  const labelWords = list.map((option) => {
    const unique = [...new Set(words(option.label))].filter((word) => (word.length >= 3 || JOINED_SCRIPT.test(word)) && !STOP_WORDS.has(word) && !/^\d+$/.test(word));
    unique.forEach((word) => counts.set(word, (counts.get(word) || 0) + 1));
    return unique;
  });
  const hits = list.filter((option, index) => labelWords[index].some((word) => counts.get(word) === 1 && hasWords(folded, word)));
  return hits.length === 1 ? hits[0] : null;
}

// --- numbers -------------------------------------------------------------------

const NUMBER_WORDS = {
  1: ["one", "a", "an", "single", "wan", "un", "une", "uno", "una", "um", "uma", "eins", "ein", "eine", "satu", "один", "одна", "mot", "一", "一个", "一位", "ひとり", "一人", "واحد", "एक", "এক", "ایک"],
  2: ["two", "couple", "a couple", "tu", "deux", "dos", "dois", "duas", "zwei", "dua", "два", "двое", "hai", "两", "两个", "二", "ふたり", "二人", "اثنين", "اثنان", "दो", "दोन", "দুই", "دو"],
  3: ["three", "tri", "trois", "tres", "tres", "drei", "tiga", "три", "трое", "ba", "三", "三个", "三人", "ثلاثة", "तीन", "তিন", "تین"],
  4: ["four", "fo", "quatre", "cuatro", "quatro", "vier", "empat", "четыре", "четверо", "bon", "四", "四个", "四人", "أربعة", "اربعة", "चार", "চার", "چار"],
  5: ["five", "fayv", "cinq", "cinco", "funf", "lima", "пять", "пятеро", "nam", "五", "五个", "五人", "خمسة", "पांच", "पाच", "পাঁচ", "پانچ"],
  6: ["six", "seis", "sechs", "enam", "шесть", "sau", "六", "六人", "ستة", "छह", "सहा", "ছয়", "چھ"],
  7: ["seven", "sept", "siete", "sete", "sieben", "tujuh", "семь", "bay", "七", "سبعة", "सात", "সাত", "سات"],
  8: ["eight", "huit", "ocho", "oito", "acht", "delapan", "восемь", "tam", "八", "ثمانية", "आठ", "আট", "آٹھ"],
};
const ALONE_PHRASES = ["just me", "only me", "me alone", "alone", "myself", "only one", "just one", "na me one", "me one", "seul", "seule", "solo", "sozinho", "sozinha", "allein", "sendiri", "один", "một mình", "mot minh", "我一个人", "一人で", "وحدي", "अकेला", "अकेली", "একা", "اکیلا"];

/** How many passengers an answer names ("we are 3", "two of us", "just me"). */
export function parseCount(text) {
  const ascii = toAsciiDigits(text);
  const digits = ascii.match(/\d+/);
  if (digits) return Number(digits[0]);
  if (ALONE_PHRASES.some((phrase) => hasWords(ascii, phrase))) return 1;
  for (const [count, list] of Object.entries(NUMBER_WORDS)) {
    if (list.some((word) => word.length > 1 && hasWords(ascii, word))) return Number(count);
  }
  return null;
}

/** A money amount: "Le 50,000", "50k", "1.5k", "20 000". Null when none. */
export function parseAmount(text) {
  const ascii = toAsciiDigits(text).toLowerCase();
  const match = ascii.match(/(\d[\d.,\s]*\d|\d)\s*(k|thousand|m|million)?\b/u);
  if (!match) return null;
  let number = match[1].replace(/\s+/g, "");
  if (/^\d{1,3}([.,]\d{3})+$/.test(number)) number = number.replace(/[.,]/g, "");
  else number = number.replace(/,(?=\d{1,2}$)/, ".").replace(/,/g, "");
  let value = Number(number);
  if (!Number.isFinite(value)) return null;
  if (match[2] === "k" || match[2] === "thousand") value *= 1_000;
  if (match[2] === "m" || match[2] === "million") value *= 1_000_000;
  return value > 0 ? value : null;
}

/** Hours for an hourly booking: "2 hours", "1.5", "an hour", "half an hour". */
export function parseHours(text) {
  const ascii = toAsciiDigits(text).toLowerCase();
  if (/\bhalf an? hour\b/.test(ascii)) return 0.5;
  const decimal = ascii.match(/\d+(?:[.,]\d+)?/);
  let hours = decimal ? Number(decimal[0].replace(",", ".")) : parseCount(ascii);
  if (!hours) return null;
  if (/\band a half\b/.test(ascii)) hours += 0.5;
  return hours > 0 ? hours : null;
}

// --- names, phones, codes --------------------------------------------------------

const NAME_LEAD = prepared([
  "you can call me", "they should ask for", "my name is", "my name's", "the name is", "name is", "call me", "ask for", "it's", "its", "it is", "this is",
  "i am", "i'm", "im", "mi nem na", "me nem na", "na me", "na mi",
  "je m'appelle", "mon nom est", "moi c'est", "c'est", "je suis", "me llamo", "mi nombre es", "soy", "meu nome e", "me chamo", "sou",
  "ich heisse", "ich heiße", "mein name ist", "ich bin", "nama saya", "nama aku", "saya", "aku", "меня зовут", "я",
  "toi ten la", "ten toi la", "toi la", "ten la", "我的名字是", "我叫", "我是", "わたしは", "私は", "اسمي", "أنا", "انا",
  "मेरा नाम", "मैं", "माझे नाव", "मी", "আমার নাম", "আমি", "میرا نام", "میں",
]);
const NAME_TRAIL = prepared(["here", "please", "thanks", "です", "है", "हूँ", "हूं", "आहे", "ہے", "ہوں"]);

/** The name in "my name is John" (as typed; all-lower-case Latin is capitalised). */
export function extractName(raw) {
  const original = trimEdges(String(raw || "").normalize("NFC"));
  if (!original) return "";
  let name = original;
  for (let pass = 0; pass < 3; pass += 1) {
    const before = name;
    name = stripLeading(name, NAME_LEAD, JOINED_SCRIPT.test(name));
    name = stripTrailing(name, NAME_TRAIL, JOINED_SCRIPT.test(name));
    if (name === before) break;
  }
  if (/^[a-z\s.'-]+$/.test(name)) name = name.replace(/(^|[\s'-])([a-z])/g, (match, gap, letter) => `${gap}${letter.toUpperCase()}`);
  return name.slice(0, 80);
}

/** The phone number inside an answer ("my number is 076 123 456"), or "". */
export function extractPhone(raw) {
  const ascii = toAsciiDigits(raw);
  const candidates = ascii.match(/\+?\d[\d\s\-().]{5,}\d/g) || [];
  const best = candidates.sort((a, b) => b.replace(/\D/g, "").length - a.replace(/\D/g, "").length)[0];
  return best ? best.trim() : "";
}

/** An operator code inside an answer ("his code is kt-685b8" → "KT-685B8"). */
export function extractOperatorCode(raw) {
  const text = String(raw || "").trim();
  const kt = text.match(/\bkt[-\s]?[a-z0-9]{3,}\b/i);
  if (kt) return kt[0].toUpperCase();
  const mixed = text.split(/[\s,.;:]+/).find((token) => token.length >= 4 && /\d/.test(token) && /[a-z]/i.test(token));
  return (mixed || text).toUpperCase();
}

// --- when ----------------------------------------------------------------------

const NOW_WORDS = ["now", "right now", "asap", "immediately", "straight away", "as soon as possible", "now now", "naw", "rait naw", "maintenant", "tout de suite", "ahora", "agora", "jetzt", "sofort", "sekarang", "сейчас", "сразу", "bay gio", "ngay", "现在", "马上", "今すぐ", "今", "الآن", "الان", "حالا", "अभी", "आत्ता", "आता", "এখন", "ابھی"];
const LATER_WORDS = ["later", "schedule", "schedule it", "plus tard", "mas tarde", "mais tarde", "spater", "später", "nanti", "позже", "sau", "稍后", "以后", "後で", "あとで", "لاحقا", "لاحقًا", "बाद में", "नंतर", "পরে", "بعد میں"];
const TODAY_WORDS = ["today", "tonight", "this morning", "this afternoon", "this evening", "aujourd'hui", "ce soir", "hoy", "esta noche", "hoje", "heute", "hari ini", "сегодня", "hom nay", "今天", "今晚", "今日", "اليوم"];
const TOMORROW_WORDS = ["tomorrow", "tmr", "tmrw", "tomorow", "tumara", "demain", "manana", "amanha", "morgen", "besok", "завтра", "ngay mai", "明天", "明日", "غدا", "غداً", "بكرة", "उद्या", "আগামীকাল"];
const MORNING_WORDS = ["morning", "am", "matin", "manana", "manha", "morgens", "pagi", "утром", "sang", "上午", "早上", "朝", "صباحا", "सुबह", "सकाळी", "সকালে", "صبح"];
const EVENING_WORDS = ["afternoon", "evening", "tonight", "night", "pm", "soir", "tarde", "noche", "noite", "abends", "nachmittags", "sore", "malam", "siang", "вечером", "днем", "chieu", "下午", "晚上", "今晚", "午後", "夜", "مساء", "شام", "रात", "संध्याकाळी", "সন্ধ্যায়", "রাতে", "رات"];

function anyWord(text, list) {
  return list.some((word) => hasWords(text, word));
}

/** "YYYY-MM-DDTHH:mm" in local time, as the booking form stores it. */
export function toLocalDateTimeValue(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * When the passenger wants the pickup:
 *   { kind: "now" }                 "now", "asap"
 *   { kind: "later", at: Date }     "in 30 minutes", "tomorrow at 9", "5:30pm"
 *   { kind: "later" }               "later", "tomorrow" (no time yet)
 *   null                            nothing recognisable
 * `at` may be in the past ("today at 6am" said at noon): the flow checks.
 */
export function parseWhen(raw, now = new Date()) {
  const text = fold(toAsciiDigits(raw)).replace(/\s+/g, " ").trim();
  if (!text) return null;

  const relative = text.match(/(?:^|\s)(?:in|dans|en|em|dalam)\s+(\d+(?:[.,]\d+)?|an?|une?|half an?|one|two|three)\s*(min|mins|minute|minutes|minuto|minutos|minuten|menit|h|hr|hrs|hour|hours|heure|heures|hora|horas|stunde|stunden|jam)\b/u)
    || text.match(/(\d+(?:[.,]\d+)?)\s*(menit|jam)\s+lagi\b/u);
  if (relative) {
    const amountWord = relative[1];
    const amount = /^half/.test(amountWord) ? 0.5 : /^(an?|une?|one)$/.test(amountWord) ? 1 : amountWord === "two" ? 2 : amountWord === "three" ? 3 : Number(amountWord.replace(",", "."));
    const minutes = /^(h|hr|hrs|hour|hours|heure|heures|hora|horas|stunde|stunden|jam)$/.test(relative[2]) ? amount * 60 : amount;
    if (minutes > 0) return { kind: "later", at: new Date(now.getTime() + Math.round(minutes) * 60_000) };
  }

  const tomorrow = anyWord(text, TOMORROW_WORDS) && !/\bpor la manana\b/.test(text);
  const today = anyWord(text, TODAY_WORDS);
  const morning = anyWord(text, MORNING_WORDS) && !(tomorrow && /\bmanana\b/.test(text) && !/\bpor la manana\b/.test(text));
  const evening = anyWord(text, EVENING_WORDS);

  let hour = null;
  let minute = 0;
  let meridiem = "";
  if (/\b(noon|midday|midi|mediodia)\b/.test(text)) hour = 12;
  else if (/\b(midnight|minuit|medianoche)\b/.test(text)) hour = 0;
  // Of the numbers in the answer, the one that is a time: "for 3 people
  // tomorrow at 9" is 9 o'clock, not 3.
  const AT_WORD = /(?:^|\s)(?:at|a las|as|a|um|pukul|jam|в|luc|by|around)\s*$/u;
  let clock = null;
  let clockScore = 0;
  for (const match of text.matchAll(/(\d{1,2})(?:\s*[:.h]\s*(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|o'?clock|uhr|heures?|h\b|点|時半|時)?(?=\s|$|[^\d])/gu)) {
    if (match.index > 0 && /\d/.test(text[match.index - 1])) continue;
    const score = match[2] || match[3] ? 3 : AT_WORD.test(text.slice(0, match.index)) ? 2 : tomorrow || today ? 1 : 0;
    if (score && score >= clockScore) {
      clock = match;
      clockScore = score;
    }
  }
  if (hour === null && clock) {
    hour = Number(clock[1]);
    minute = clock[2] ? Number(clock[2]) : clock[3] === "時半" ? 30 : 0;
    meridiem = /^a/.test(clock[3] || "") ? "am" : /^p/.test(clock[3] || "") ? "pm" : "";
  }
  if (hour !== null && (hour > 23 || minute > 59)) hour = null;

  if (hour === null) {
    if (anyWord(text, NOW_WORDS) && !tomorrow) return { kind: "now" };
    if (tomorrow || anyWord(text, LATER_WORDS) || today) return { kind: "later" };
    return null;
  }

  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (!meridiem && hour < 12 && evening && !morning) hour += 12;

  const at = new Date(now);
  at.setSeconds(0, 0);
  at.setHours(hour, minute);
  if (tomorrow) {
    at.setDate(at.getDate() + 1);
  } else if (at.getTime() <= now.getTime()) {
    // "at 5" said at 3pm means 5pm; otherwise the same time tomorrow — unless
    // the person said "today", in which case the flow says it has passed.
    if (!meridiem && !morning && hour < 12 && hour + 12 > now.getHours()) at.setHours(hour + 12, minute);
    else if (!today) at.setDate(at.getDate() + 1);
  }
  return { kind: "later", at };
}

// --- one answer, by question ------------------------------------------------------

const STEP_WORDS = {
  method: {
    open: ["open", "open booking", "anyone", "any driver", "any operator", "any rider", "nearby", "first available"],
    operator: ["operator", "code", "specific", "my driver", "my rider", "particular", "choose an operator"],
  },
  mode: {
    ride: ["ride", "trip", "passenger", "passengers", "people", "lift"],
    delivery: ["delivery", "deliver", "package", "parcel", "send", "sending", "item", "items", "goods", "courier"],
  },
  billing: {
    distance: ["distance", "km", "kilometre", "kilometer", "per km", "by distance"],
    time: ["hour", "hours", "hourly", "per hour", "by the hour", "by time", "time"],
  },
  fare: {
    economy: ["economy", "cheap", "cheapest", "lowest", "low", "budget"],
    average: ["average", "normal", "medium", "middle", "standard", "fair"],
    priority: ["priority", "fast", "fastest", "quick", "urgent", "highest", "high", "premium"],
    custom: ["my own", "own amount", "custom", "other amount", "my price"],
  },
  vehicle: {
    Tricycle: ["keke", "kekeh", "tricycle", "napep", "bajaj", "tuk tuk", "tuktuk", "tuk-tuk", "rickshaw", "auto"],
    Motorcycle: ["okada", "bike", "motorbike", "motorcycle", "boda", "boda boda", "achaba", "moto", "ojek"],
    Car: ["taxi", "car", "cab", "van", "sedan", "saloon"],
  },
  pickup: {
    __current: ["current location", "my current location", "my location", "where i am", "here", "gps", "use my location"],
    __pin: ["pin", "drop a pin", "map", "on the map"],
  },
  destination: {
    __pin: ["pin", "drop a pin", "map", "on the map"],
  },
  pickupConfirm: {
    pin: ["pin", "map", "adjust", "move it"],
    other: ["another", "other", "different", "somewhere else", "elsewhere", "another place"],
  },
  handover: {
    me: ["me", "myself", "i will", "i'll", "na me", "moi", "yo", "eu", "ich", "saya", "я", "我"],
    other: ["someone else", "somebody else", "another person", "other person", "someone", "somebody"],
  },
  parcelSize: {
    small: ["small", "little", "tiny", "light", "bag", "envelope"],
    medium: ["medium", "box", "normal", "average"],
    large: ["large", "big", "huge", "heavy", "two hands"],
  },
  fragile: {
    yes: ["fragile", "breakable", "glass", "eggs", "it can", "careful"],
    no: ["cannot", "can't", "won't", "strong"],
  },
  note: {
    __none: ["no note", "nothing", "none", "no", "nope", "nah", "no thanks", "nothing else", "n/a"],
  },
  summary: {
    review: ["send", "review", "book", "book it", "confirm", "go", "go ahead", "looks good", "all good", "done"],
    restart: ["start over", "restart", "start again", "begin again", "from the beginning"],
  },
};
STEP_WORDS.dropoffConfirm = STEP_WORDS.pickupConfirm;
STEP_WORDS.receives = STEP_WORDS.handover;

function stepWordMatch(step, text, options) {
  const table = STEP_WORDS[step];
  if (!table) return null;
  const keys = Object.keys(table).filter((key) => table[key].some((word) => hasWords(text, word)));
  if (keys.length !== 1) return null;
  return options.find((option) => String(option.value) === keys[0]) || null;
}

const CHANGE_WORDS = ["change", "edit", "fix", "correct", "update", "wrong", "modify", "changer", "modifier", "cambiar", "mudar", "alterar", "andern", "ändern", "ubah", "ganti", "изменить", "doi", "改", "修改", "変更", "تغيير", "बदलें", "बदला", "পরিবর্তন", "تبدیل"];

/**
 * What a typed answer means for the current question. One of:
 *   { option }   one of the question's buttons
 *   { value }    a typed value for the step (already cleaned)
 *   { at }       a pickup time (Date)
 *   { amount }   an own fare amount (fare question)
 *   { search }   a place to look up (location questions)
 *   { person }   who hands over or receives a parcel: { name, phone }
 *   { parcel }   what is sent, in their own words: { kind, description }
 *   { edit }     a summary row to change; { edit: "" } = which one?
 *   null         not understood: ask again
 */
export function understandTripAnswer(step, raw, { options = [], rows = [], now = new Date() } = {}) {
  const text = String(raw || "").normalize("NFC").trim();
  if (!text) return null;
  const list = options || [];
  const yesNo = () => matchYesNo(text);

  switch (step) {
    case "destination":
    case "pickup": {
      const option = matchOption(text, list, { keywords: false }) || (words(text).length <= 4 ? stepWordMatch(step, text, list) : null);
      return option ? { option } : { search: text };
    }
    case "pickupConfirm":
    case "dropoffConfirm": {
      const byWord = stepWordMatch(step, text, list);
      if (byWord) return { option: byWord };
      const { answer, rest } = yesNo();
      if (answer === "yes") return { option: list.find((option) => option.value === "yes") };
      if (answer === "no") return rest.length >= 2 ? { search: rest } : { option: list.find((option) => option.value === "other") };
      const option = matchOption(text, list, { keywords: false });
      return option ? { option } : { search: text };
    }
    case "contact": {
      const { answer } = yesNo();
      if (answer === "yes") return { option: list.find((option) => option.value === "yes") };
      if (answer === "no" || anyWord(text, CHANGE_WORDS)) return { option: list.find((option) => option.value === "change") };
      const option = matchOption(text, list);
      return option ? { option } : null;
    }
    case "when": {
      const when = parseWhen(text, now);
      if (when?.kind === "now") return { option: list.find((option) => option.value === "now") };
      if (when?.at) return { at: when.at };
      if (when?.kind === "later") return { option: list.find((option) => option.value === "later") };
      const option = matchOption(text, list);
      return option ? { option } : null;
    }
    case "whenAt": {
      const when = parseWhen(text, now);
      if (when?.at) return { at: when.at };
      if (when?.kind === "now") return { value: "__now" };
      return null;
    }
    case "passengers": {
      const count = parseCount(text);
      return count ? { value: String(count) } : null;
    }
    case "hours": {
      const hours = parseHours(text);
      return hours ? { value: String(hours) } : null;
    }
    case "amount": {
      const amount = parseAmount(text);
      return amount ? { value: String(amount) } : null;
    }
    case "fare": {
      const option = matchOption(text, list) || stepWordMatch(step, text, list);
      if (option) return { option };
      const amount = parseAmount(text);
      return amount ? { amount } : null;
    }
    case "name":
      return { value: extractName(text) };
    case "phone":
      return { value: extractPhone(text) || text };
    case "operatorCode": {
      // Next to a code, only "open booking instead" is ever offered.
      const option = matchOption(text, list, { ordinal: false });
      return option ? { option } : { value: extractOperatorCode(text) };
    }
    case "handover":
    case "receives": {
      const option = matchOption(text, list, { ordinal: false, keywords: false }) || (words(text).length <= 4 ? stepWordMatch(step, text, list) : null);
      if (option) return { option };
      const person = extractPerson(text);
      return person.name ? { person } : null;
    }
    case "giverName":
    case "receiverName": {
      const person = extractPerson(text);
      return person.name ? { person } : null;
    }
    case "ownName":
      return { value: extractName(text) };
    case "giverPhone":
    case "receiverPhone":
    case "ownPhone": {
      const phone = extractPhone(text);
      if (phone) return { value: phone };
      const same = yesNo().answer === "yes" ? list[0] : null;
      return same ? { option: same } : { value: text };
    }
    case "parcelKind": {
      const option = matchOption(text, list, { ordinal: false, keywords: false });
      return option ? { option } : { parcel: { kind: parcelKindFromText(text) || "other", description: text } };
    }
    case "fragile": {
      const { answer } = yesNo();
      const option = answer ? list.find((item) => item.value === answer) : stepWordMatch(step, text, list);
      return option ? { option } : null;
    }
    case "note": {
      const none = stepWordMatch(step, text, [{ value: "__none" }]) && words(text).length <= 3;
      return none ? { value: "__none" } : { value: text };
    }
    case "package":
      return { value: text };
    case "summary": {
      // Longest label first: "pickup time" is not "pickup".
      const unhyphenated = text.replace(/-/g, "");
      const row = [...rows]
        .sort((a, b) => String(b.label).length - String(a.label).length)
        .find((item) => item.key && (hasWords(text, item.label) || hasWords(unhyphenated, String(item.label).replace(/-/g, ""))));
      if (row) return { edit: row.key };
      if (anyWord(text, CHANGE_WORDS)) return { edit: "" };
      const { answer } = yesNo();
      if (answer === "yes") return { option: list.find((option) => option.value === "review") };
      const option = stepWordMatch(step, text, list) || matchOption(text, list);
      return option ? { option } : null;
    }
    default: {
      const option = stepWordMatch(step, text, list) || matchOption(text, list);
      return option ? { option } : null;
    }
  }
}

// --- distance ------------------------------------------------------------------

/** Straight-line distance in metres between two { lat, lng } points. */
export function distanceMeters(a, b) {
  const lat1 = Number(a?.lat);
  const lng1 = Number(a?.lng);
  const lat2 = Number(b?.lat);
  const lng2 = Number(b?.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const toRadians = (value) => (value * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "850 m", "2.4 km", "12 km" — in the person's number format. */
export function formatDistanceShort(meters, locale = "en") {
  const value = Number(meters);
  if (!Number.isFinite(value) || value < 0) return "";
  let format;
  try {
    format = (digits) => new Intl.NumberFormat(locale || "en", { maximumFractionDigits: digits });
  } catch {
    format = (digits) => new Intl.NumberFormat("en", { maximumFractionDigits: digits });
  }
  if (value < 1000) return `${format(0).format(Math.max(10, Math.round(value / 10) * 10))} m`;
  const km = value / 1000;
  return `${format(km < 10 ? 1 : 0).format(km)} km`;
}
