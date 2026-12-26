import assert from "node:assert/strict";
import test from "node:test";

import {
  distanceMeters,
  extractName,
  extractOperatorCode,
  extractPerson,
  extractPhone,
  extractPlaceQuery,
  formatDistanceShort,
  looksLikeSentence,
  matchOption,
  understandTripRequest,
  matchYesNo,
  parcelKindFromText,
  parcelKindInRequest,
  parseAmount,
  parseCount,
  parseHours,
  parseWhen,
  understandTripAnswer,
} from "./tripAnswerParsing.js";

const place = (text, options) => extractPlaceQuery(text, options).query;

test("the place is taken out of a sentence, in English and Krio", () => {
  assert.equal(place("i am going to UpGun"), "UpGun");
  assert.equal(place("I'm going to Upgun please"), "Upgun");
  assert.equal(place("Hi KAI, take me to Lumley Beach."), "Lumley Beach");
  assert.equal(place("I need a keke to Kissy Road"), "Kissy Road");
  assert.equal(place("a de go Upgun o"), "Upgun");
  assert.equal(place("abeg carry me go Congo Cross"), "Congo Cross");
  assert.equal(place("Destination: Juba Hill"), "Juba Hill");
  assert.equal(place("Upgun"), "Upgun");
  // Details the flow asks for later are dropped from the search.
  assert.equal(place("going to Aberdeen with 3 people"), "Aberdeen");
  assert.equal(place("to Wilberforce at 5pm"), "Wilberforce");
  assert.equal(place("take me to Tower Hill tomorrow"), "Tower Hill");
  // A place's own words stay.
  assert.equal(place("Tower Hill"), "Tower Hill");
  assert.equal(place("Hi-Tech Plaza"), "Hi-Tech Plaza");
  assert.equal(place("12 Wilkinson Road, Freetown"), "12 Wilkinson Road, Freetown");
});

test("a pickup answer keeps only the place", () => {
  assert.equal(place("I'm at Lumley roundabout", { kind: "pickup" }), "Lumley roundabout");
  assert.equal(place("pick me up from the main gate of FBC", { kind: "pickup" }), "the main gate of FBC");
  assert.equal(place("a de na Kissy", { kind: "pickup" }), "Kissy");
});

test("'from A to B' names both ends", () => {
  const result = extractPlaceQuery("I'm going from Lumley to Upgun");
  assert.equal(result.query, "Upgun");
  assert.equal(result.from, "Lumley");
});

test("other languages: the person's own phrases are understood", () => {
  assert.equal(place("je vais à la Gare du Nord", { locale: "fr" }), "la Gare du Nord");
  assert.equal(place("je vais a la gare", { locale: "fr" }), "la gare");
  assert.equal(place("quiero ir al aeropuerto por favor", { locale: "es" }), "aeropuerto");
  assert.equal(place("ich möchte nach Berlin Mitte", { locale: "de" }), "Berlin Mitte");
  assert.equal(place("saya mau ke Monas", { locale: "id" }), "Monas");
  assert.equal(place("我要去王府井", { locale: "zh" }), "王府井");
  assert.equal(place("渋谷駅に行きたいです", { locale: "ja" }), "渋谷駅");
  assert.equal(place("أريد الذهاب إلى المطار", { locale: "ar" }), "المطار");
  assert.equal(place("मुझे कनॉट प्लेस जाना है", { locale: "hi" }), "कनॉट प्लेस");
  assert.equal(place("tôi muốn đi Bến Thành", { locale: "vi" }), "Bến Thành");
});

test("a long answer with sentence words still reads as a sentence", () => {
  assert.equal(looksLikeSentence("Upgun"), false);
  assert.equal(looksLikeSentence("Lumley Beach Road Freetown"), false);
  assert.equal(looksLikeSentence("my sister lives near the big mosque"), true);
});

test("yes and no in many languages, with what followed", () => {
  assert.equal(matchYesNo("yeah").answer, "yes");
  assert.equal(matchYesNo("Yes please").answer, "yes");
  assert.equal(matchYesNo("oui").answer, "yes");
  assert.equal(matchYesNo("👍").answer, "yes");
  assert.equal(matchYesNo("nope").answer, "no");
  assert.deepEqual(matchYesNo("no, I'm at Lumley"), { answer: "no", rest: "I'm at Lumley" });
  // A street number is not a "no".
  assert.equal(matchYesNo("No. 5 Wilkinson Road").answer, "");
  assert.equal(matchYesNo("Upgun").answer, "");
});

test("buttons can be named by label, position or a word only they have", () => {
  const fares = [
    { value: "economy", label: "Economy · Le 50" },
    { value: "average", label: "Average · Le 70" },
    { value: "priority", label: "Priority · Le 90" },
    { value: "custom", label: "My own amount" },
  ];
  assert.equal(matchOption("economy", fares).value, "economy");
  assert.equal(matchOption("the average one please", fares).value, "average");
  assert.equal(matchOption("2", fares).value, "average");
  assert.equal(matchOption("the third one", fares).value, "priority");
  assert.equal(matchOption("something", fares), null);
  // Number buttons are matched by their number, not their position.
  const seats = [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }));
  assert.equal(matchOption("3", seats).value, "3");
});

test("numbers, amounts and hours as people type them", () => {
  assert.equal(parseCount("we are 3"), 3);
  assert.equal(parseCount("two of us"), 2);
  assert.equal(parseCount("just me"), 1);
  assert.equal(parseCount("٣"), 3);
  assert.equal(parseCount("nobody knows"), null);
  assert.equal(parseAmount("Le 50,000"), 50000);
  assert.equal(parseAmount("50k"), 50000);
  assert.equal(parseAmount("1.5k"), 1500);
  assert.equal(parseAmount("20 000"), 20000);
  assert.equal(parseAmount("12.50"), 12.5);
  assert.equal(parseAmount("none"), null);
  assert.equal(parseHours("2 hours"), 2);
  assert.equal(parseHours("an hour and a half"), 1.5);
  assert.equal(parseHours("half an hour"), 0.5);
});

test("names, phone numbers and operator codes inside sentences", () => {
  assert.equal(extractName("my name is john kamara"), "John Kamara");
  assert.equal(extractName("I'm Fatmata"), "Fatmata");
  assert.equal(extractName("Aminata"), "Aminata");
  assert.equal(extractName("je m'appelle Marie"), "Marie");
  assert.equal(extractPhone("my number is 076 123 456"), "076 123 456");
  assert.equal(extractPhone("+232 76 123456 please"), "+232 76 123456");
  assert.equal(extractOperatorCode("his code is kt-685b8"), "KT-685B8");
  assert.equal(extractOperatorCode("685B8"), "685B8");
});

test("pickup times: now, in a while, tomorrow at a time", () => {
  const now = new Date(2026, 11, 12, 15, 0); // Sat 12 Dec 2026, 15:00
  assert.deepEqual(parseWhen("now", now), { kind: "now" });
  assert.deepEqual(parseWhen("asap please", now), { kind: "now" });
  assert.equal(parseWhen("in 30 minutes", now).at.getTime(), new Date(2026, 11, 12, 15, 30).getTime());
  assert.equal(parseWhen("in an hour", now).at.getTime(), new Date(2026, 11, 12, 16, 0).getTime());
  assert.equal(parseWhen("tomorrow at 9", now).at.getTime(), new Date(2026, 11, 13, 9, 0).getTime());
  assert.equal(parseWhen("tomorrow 9pm", now).at.getTime(), new Date(2026, 11, 13, 21, 0).getTime());
  assert.equal(parseWhen("for 3 people tomorrow at 9", now).at.getTime(), new Date(2026, 11, 13, 9, 0).getTime());
  // "at 5" said at 3pm is 5pm today; "at 10am" already passed is tomorrow.
  assert.equal(parseWhen("at 5", now).at.getTime(), new Date(2026, 11, 12, 17, 0).getTime());
  assert.equal(parseWhen("at 10am", now).at.getTime(), new Date(2026, 11, 13, 10, 0).getTime());
  assert.equal(parseWhen("17:30", now).at.getTime(), new Date(2026, 11, 12, 17, 30).getTime());
  assert.equal(parseWhen("tonight at 8", now).at.getTime(), new Date(2026, 11, 12, 20, 0).getTime());
  assert.equal(parseWhen("demain à 8h", now).at.getTime(), new Date(2026, 11, 13, 8, 0).getTime());
  assert.deepEqual(parseWhen("later", now), { kind: "later" });
  assert.deepEqual(parseWhen("tomorrow", now), { kind: "later" });
  assert.equal(parseWhen("Upgun", now), null);
});

test("each booking question reads its own kind of answer", () => {
  const confirm = [{ value: "yes", label: "Yes, pick me up here" }, { value: "pin", label: "Adjust on the map" }, { value: "other", label: "Choose another place" }];
  assert.equal(understandTripAnswer("pickupConfirm", "yeah", { options: confirm }).option.value, "yes");
  assert.equal(understandTripAnswer("pickupConfirm", "move it on the map", { options: confirm }).option.value, "pin");
  assert.deepEqual(understandTripAnswer("pickupConfirm", "no, I'm at Lumley", { options: confirm }), { search: "I'm at Lumley" });
  assert.equal(understandTripAnswer("pickupConfirm", "no", { options: confirm }).option.value, "other");

  const pickup = [{ value: "__current", label: "Use my current location" }, { value: "__pin", label: "Drop a pin on the map" }, { value: "saved:1", label: "Home" }];
  assert.equal(understandTripAnswer("pickup", "home", { options: pickup }).option.value, "saved:1");
  assert.equal(understandTripAnswer("pickup", "my current location", { options: pickup }).option.value, "__current");
  assert.deepEqual(understandTripAnswer("pickup", "I'm at the big mosque near the market", { options: pickup }), { search: "I'm at the big mosque near the market" });

  const when = [{ value: "now", label: "Now" }, { value: "later", label: "Schedule for later" }];
  assert.equal(understandTripAnswer("when", "right now", { options: when }).option.value, "now");
  assert.ok(understandTripAnswer("when", "in 20 minutes", { options: when }).at instanceof Date);
  assert.equal(understandTripAnswer("when", "later", { options: when }).option.value, "later");

  const vehicles = [{ value: "Motorcycle", label: "Bike" }, { value: "Tricycle", label: "Tricycle" }, { value: "Car", label: "Taxi" }];
  assert.equal(understandTripAnswer("vehicle", "a keke please", { options: vehicles }).option.value, "Tricycle");
  assert.equal(understandTripAnswer("vehicle", "okada", { options: vehicles }).option.value, "Motorcycle");

  const modes = [{ value: "ride", label: "Ride" }, { value: "delivery", label: "Delivery" }];
  assert.equal(understandTripAnswer("mode", "I want to send a package", { options: modes }).option.value, "delivery");

  assert.deepEqual(understandTripAnswer("passengers", "we are 4"), { value: "4" });
  assert.deepEqual(understandTripAnswer("name", "my name is Ibrahim"), { value: "Ibrahim" });
  assert.deepEqual(understandTripAnswer("note", "nothing"), { value: "__none" });
  assert.deepEqual(understandTripAnswer("note", "no, call me when you reach the gate"), { value: "no, call me when you reach the gate" });

  const fares = [{ value: "economy", label: "Economy · Le 50" }, { value: "average", label: "Average · Le 70" }, { value: "custom", label: "My own amount" }];
  assert.equal(understandTripAnswer("fare", "the cheapest", { options: fares }).option.value, "economy");
  assert.deepEqual(understandTripAnswer("fare", "I'll pay 60", { options: fares }), { amount: 60 });

  const rows = [{ key: "pickup", label: "Pickup" }, { key: "when", label: "Pickup time" }, { key: "dropoff", label: "Drop-off" }];
  const summary = [{ value: "review", label: "Review & send" }, { value: "restart", label: "Start over" }];
  assert.deepEqual(understandTripAnswer("summary", "change the pickup time", { options: summary, rows }), { edit: "when" });
  assert.deepEqual(understandTripAnswer("summary", "change dropoff", { options: summary, rows }), { edit: "dropoff" });
  assert.deepEqual(understandTripAnswer("summary", "I want to change something", { options: summary, rows }), { edit: "" });
  assert.equal(understandTripAnswer("summary", "yes send it", { options: summary, rows }).option.value, "review");
  assert.equal(understandTripAnswer("summary", "start over", { options: summary, rows }).option.value, "restart");
});

test("distances are measured and written short", () => {
  const meters = distanceMeters({ lat: 8.4844, lng: -13.2344 }, { lat: 8.4657, lng: -13.2317 });
  assert.ok(meters > 2000 && meters < 2200, `got ${meters}`);
  assert.equal(formatDistanceShort(850), "850 m");
  assert.equal(formatDistanceShort(2412), "2.4 km");
  assert.equal(formatDistanceShort(12_600), "13 km");
  assert.equal(formatDistanceShort(2412, "fr"), "2,4 km");
  assert.equal(distanceMeters(null, { lat: 1, lng: 1 }), null);
});

test("one sentence: the place comes out of requests that start with a vehicle or a parcel", () => {
  assert.equal(extractPlaceQuery("okada to Kissy Road in 20 minutes").query, "Kissy Road");
  assert.equal(extractPlaceQuery("send a parcel to 15 Wilkinson Road tomorrow by bike").query, "15 Wilkinson Road");
  assert.equal(extractPlaceQuery("we are 2, taxi to the airport at 6pm").query, "the airport");
  assert.equal(extractPlaceQuery("take me to 22 Main Street just me").query, "22 Main Street");
  assert.equal(extractPlaceQuery("I need a keke to Upgun for 3 people now").query, "Upgun");
});

test("one sentence: vehicle, passengers and time are read from a whole request", () => {
  const now = new Date(2026, 11, 15, 12, 0);
  const read = (text) => {
    const result = understandTripRequest(text, { now });
    const when = result.when?.at ? `${result.when.at.getDate()}@${result.when.at.getHours()}:${String(result.when.at.getMinutes()).padStart(2, "0")}` : result.when?.kind || null;
    return { ...result, when };
  };
  assert.deepEqual(read("I need a keke to Upgun for 3 people now"), { mode: "ride", vehicle: "Tricycle", passengers: 3, when: "now" });
  assert.deepEqual(read("book me a taxi from Lumley to Aberdeen tomorrow at 9am"), { mode: "ride", vehicle: "Car", passengers: null, when: "16@9:00" });
  assert.deepEqual(read("okada to Kissy Road in 20 minutes"), { mode: "ride", vehicle: "Motorcycle", passengers: null, when: "15@12:20" });
  assert.deepEqual(read("we are 2, taxi to the airport at 6pm"), { mode: "ride", vehicle: "Car", passengers: 2, when: "15@18:00" });
  // A house number is not a time, and a parcel has no passengers.
  assert.deepEqual(read("send a parcel to 15 Wilkinson Road tomorrow by bike"), { mode: "delivery", vehicle: "Motorcycle", passengers: null, when: "later" });
  assert.deepEqual(read("take me to 22 Main Street just me"), { mode: "ride", vehicle: null, passengers: 1, when: null });
  // Only a place: nothing else to fill.
  assert.deepEqual(read("I want to go to Upgun"), { mode: null, vehicle: null, passengers: null, when: null });
  assert.deepEqual(read(""), { mode: null, vehicle: null, passengers: null, when: null });
});

test("a person's name and number are read from one answer", () => {
  assert.deepEqual(extractPerson("Musa Kamara 076 123456"), { name: "Musa Kamara", phone: "076 123456" });
  assert.deepEqual(extractPerson("fatmata, her number is +232 77 000111"), { name: "Fatmata", phone: "+232 77 000111" });
  assert.deepEqual(extractPerson("Musa"), { name: "Musa", phone: "" });
  assert.deepEqual(extractPerson("076123456"), { name: "", phone: "076123456" });
  assert.deepEqual(extractPerson("محمد 076123456"), { name: "محمد", phone: "076123456" });
});

test("what is sent is sorted into the delivery form's kinds, in the person's own words", () => {
  assert.equal(parcelKindFromText("2 cooked meals"), "food");
  assert.equal(parcelKindFromText("my passport and some papers"), "documents");
  assert.equal(parcelKindFromText("a laptop"), "electronics");
  assert.equal(parcelKindFromText("car parts"), "");
  assert.equal(parcelKindFromText("shoes and a phone"), "");
  assert.equal(parcelKindInRequest("send food to Upgun"), "food");
  // A place's name is never read as the parcel.
  assert.equal(parcelKindInRequest("send a parcel to Rice Market"), "");
  assert.equal(parcelKindInRequest(""), "");
});

test("each delivery question reads its own kind of answer", () => {
  const who = [{ value: "me", label: "Me" }, { value: "other", label: "Someone else" }];
  assert.equal(understandTripAnswer("handover", "me", { options: who }).option.value, "me");
  assert.equal(understandTripAnswer("handover", "someone else", { options: who }).option.value, "other");
  assert.deepEqual(understandTripAnswer("receives", "Musa 076 123456", { options: who }), { person: { name: "Musa", phone: "076 123456" } });
  assert.equal(understandTripAnswer("receiverName", "076123456"), null);
  assert.deepEqual(understandTripAnswer("receiverPhone", "it is 076 123456"), { value: "076 123456" });
  const own = [{ value: "+232 76 123456", label: "+232 76 123456" }];
  assert.equal(understandTripAnswer("ownPhone", "yes", { options: own }).option.value, "+232 76 123456");

  const kinds = [{ value: "food", label: "Food" }, { value: "other", label: "Something else" }];
  assert.equal(understandTripAnswer("parcelKind", "food", { options: kinds }).option.value, "food");
  assert.deepEqual(understandTripAnswer("parcelKind", "2 cooked meals", { options: kinds }), { parcel: { kind: "food", description: "2 cooked meals" } });
  assert.deepEqual(understandTripAnswer("parcelKind", "car parts", { options: kinds }), { parcel: { kind: "other", description: "car parts" } });

  const sizes = [{ value: "small", label: "Small" }, { value: "medium", label: "Medium" }, { value: "large", label: "Large" }];
  assert.equal(understandTripAnswer("parcelSize", "it is quite big", { options: sizes }).option.value, "large");
  const breaks = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];
  assert.equal(understandTripAnswer("fragile", "no", { options: breaks }).option.value, "no");
  assert.equal(understandTripAnswer("fragile", "it's glass", { options: breaks }).option.value, "yes");

  const open = [{ value: "__open", label: "Open booking" }];
  assert.equal(understandTripAnswer("operatorCode", "open booking", { options: open }).option.value, "__open");
  assert.deepEqual(understandTripAnswer("operatorCode", "KT-12345", { options: open }), { value: "KT-12345" });
});
