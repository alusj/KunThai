import assert from "node:assert/strict";
import test from "node:test";

import {
  attachQuotePhotos,
  buildQuoteDraft,
  cancelQuoteFlow,
  chooseQuoteOption,
  editQuoteAnswer,
  getQuoteFlow,
  matchServiceCategory,
  quoteSummaryRows,
  setQuoteFlowServices,
  startServiceQuote,
  submitQuoteText,
} from "./quoteFlow.js";

const LABELS = { plumbing: "Plumbing", electrical: "Electrical", cooling: "AC & fridge repair" };

function provider(patch = {}) {
  return {
    userId: "11111111-1111-4111-8111-111111111111",
    businessName: "Kamara Fix-It",
    person: { name: "Ibrahim Kamara" },
    categories: ["plumbing", "electrical"],
    certifiedCategories: [],
    pricingType: "quote",
    rate: null,
    currency: "SLE",
    ratingAvg: 4.6,
    ratingCount: 12,
    completedJobs: 30,
    distanceKm: 2.4,
    status: "live",
    ...patch,
  };
}

let opened = [];
function useFakeServices(patch = {}) {
  opened = [];
  setQuoteFlowServices({
    locale: () => "en",
    loadProvider: async (item) => item,
    categoryLabel: (key) => LABELS[key] || key,
    areaGuess: () => "Freetown",
    formatWhen: () => "Wed 16 Dec, 10:00",
    sendLabel: () => "Send request",
    previewUrl: (file) => `blob:${file.name}`,
    openRequest: (payload) => opened.push(payload),
    ...patch,
  });
}

const photo = (name, type = "image/jpeg") => ({ name, type, size: 1000 });
const kaiLines = () => getQuoteFlow().transcript.filter((entry) => entry.from === "kai").map((entry) => entry.text);
const lastKai = () => kaiLines().at(-1);

test("a job in people's words finds the UrMall service type", () => {
  assert.equal(matchServiceCategory("I need a plumber"), "plumbing");
  assert.equal(matchServiceCategory("my AC is not cooling"), "cooling");
  assert.equal(matchServiceCategory("fix my phone screen"), "device_repair");
  assert.equal(matchServiceCategory("someone to braid my hair"), "hair_beauty");
  assert.equal(matchServiceCategory("need a mechanic for my car"), "auto_repair");
  assert.equal(matchServiceCategory("je cherche un plombier"), "plumbing");
  assert.equal(matchServiceCategory("necesito un electricista"), "electrical");
  assert.equal(matchServiceCategory("hello there"), "");
  // Only the provider's own services count when a list is given.
  assert.equal(matchServiceCategory("the lights keep going off", ["plumbing", "electrical"]), "electrical");
  assert.equal(matchServiceCategory("I need a plumber", ["electrical"]), "");
});

test("the guided request asks the form's questions and hands the answers to the provider's own form", async () => {
  useFakeServices();
  await startServiceQuote(provider());
  const flow = getQuoteFlow();
  assert.equal(flow.active, true);
  assert.match(kaiLines()[0], /ask Kamara Fix-It for a quote/);
  assert.equal(flow.transcript[0].card?.type, "provider");

  // Two services: which one.
  assert.equal(getQuoteFlow().question.step, "category");
  submitQuoteText("the lights");
  assert.equal(getQuoteFlow().question.step, "description");
  assert.equal(getQuoteFlow().data.category, "electrical");

  // Too short a description is asked again.
  submitQuoteText("fix");
  assert.equal(getQuoteFlow().question.step, "description");
  assert.match(lastKai(), /few more words/);
  submitQuoteText("Two sockets in the parlour stopped working");

  assert.equal(getQuoteFlow().question.step, "when");
  chooseQuoteOption("whenTomorrow");
  assert.equal(getQuoteFlow().question.step, "where");
  // The person's saved city is offered.
  assert.deepEqual(getQuoteFlow().question.options.map((option) => option.label), ["Freetown"]);
  submitQuoteText("Lumley, near the roundabout");

  // Photos are picked with the phone's picker; a typed yes can't open it.
  assert.equal(getQuoteFlow().question.step, "photos");
  assert.deepEqual(getQuoteFlow().question.options.map((option) => option.value), ["add", "none"]);
  chooseQuoteOption("add");
  assert.equal(getQuoteFlow().question.step, "photos");
  submitQuoteText("yes");
  assert.match(lastKai(), /Tap Add photos/);
  await attachQuotePhotos([photo("notes.pdf", "application/pdf")]);
  assert.match(lastKai(), /weren't photos/);
  // Five picked: a request carries four.
  await attachQuotePhotos(["a", "b", "c", "d", "e"].map((name) => photo(`${name}.jpg`)));
  assert.match(kaiLines().at(-2), /kept the first 4/);
  const added = getQuoteFlow().transcript.filter((entry) => entry.card?.type === "photos").at(-1);
  assert.equal(added.text, "Photos added: 4");
  assert.deepEqual(added.card.urls, ["blob:a.jpg", "blob:b.jpg", "blob:c.jpg", "blob:d.jpg"]);

  assert.equal(getQuoteFlow().question.step, "summary");
  assert.match(lastKai(), /Nothing is sent until you tap Send request/);
  assert.deepEqual(
    quoteSummaryRows().map(([label, value]) => [label, value]),
    [
      ["Provider", "Kamara Fix-It"],
      ["Service", "Electrical"],
      ["Job", "Two sockets in the parlour stopped working"],
      ["When", "Tomorrow"],
      ["Where", "Lumley, near the roundabout"],
      ["Photos", "4 added"],
    ],
  );
  assert.equal(buildQuoteDraft().photos.length, 4);

  // Changing the photos: four is the limit, so only keep or remove.
  editQuoteAnswer("photos");
  assert.deepEqual(getQuoteFlow().question.options.map((option) => option.value), ["keep", "remove"]);
  submitQuoteText("remove them");
  assert.equal(getQuoteFlow().question.step, "summary");
  assert.equal(quoteSummaryRows().at(-1)[1], "None");
  editQuoteAnswer("photos");
  await attachQuotePhotos([photo("tap.jpg")]);
  assert.equal(quoteSummaryRows().at(-1)[1], "1 added");

  // A summary line can be changed on its own.
  editQuoteAnswer("when");
  assert.equal(getQuoteFlow().question.step, "when");
  assert.match(lastKai(), /\nNow: Tomorrow\.$/, "the question first, what it is now under it");
  submitQuoteText("Saturday morning");
  assert.equal(getQuoteFlow().question.step, "summary");
  assert.equal(getQuoteFlow().data.preferredTime, "Saturday morning");

  // Nothing is sent: the filled form opens, and the person sends it there.
  submitQuoteText("yes");
  assert.equal(opened.length, 1);
  assert.deepEqual(opened[0].request, {
    category: "electrical",
    description: "Two sockets in the parlour stopped working",
    preferredTime: "Saturday morning",
    areaLabel: "Lumley, near the roundabout",
    photos: [photo("tap.jpg")],
  });
  assert.equal(opened[0].provider.userId, provider().userId);
  assert.equal(getQuoteFlow().active, false);
  assert.match(lastKai(), /tap Send request to send it to Kamara Fix-It/);
});

test("what the first message says is used: the service, the time, and the job offered as the description", async () => {
  useFakeServices();
  await startServiceQuote(provider(), { request: "I need a plumber tomorrow at 10am, my kitchen tap is leaking" });
  assert.match(kaiLines()[1], /From your message: Plumbing · Wed 16 Dec, 10:00\./);
  assert.equal(getQuoteFlow().data.category, "plumbing");

  // The description is the one question left before where: the message is one tap.
  const question = getQuoteFlow().question;
  assert.equal(question.step, "description");
  assert.equal(question.options.length, 1);
  chooseQuoteOption("message");
  assert.equal(getQuoteFlow().data.description, "I need a plumber tomorrow at 10am, my kitchen tap is leaking");
  assert.equal(getQuoteFlow().question.step, "where");
  chooseQuoteOption("guess");
  assert.equal(getQuoteFlow().question.step, "photos");
  submitQuoteText("no");
  assert.equal(getQuoteFlow().question.step, "summary");
  assert.equal(getQuoteFlow().data.photos.length, 0);
  assert.equal(getQuoteFlow().data.areaLabel, "Freetown");
  cancelQuoteFlow();
  assert.equal(getQuoteFlow().active, false);
  assert.equal(opened.length, 0);
  assert.match(lastKai(), /Nothing was sent/);
});

test("a provider with one service skips the service question; a paused one is not asked", async () => {
  useFakeServices();
  await startServiceQuote(provider({ categories: ["cooling"] }), { request: "AC" });
  assert.equal(getQuoteFlow().data.category, "cooling");
  assert.equal(getQuoteFlow().question.step, "description");
  // A one-word message is not offered as the job description.
  assert.equal(getQuoteFlow().question.options.length, 0);

  await startServiceQuote(provider({ status: "paused" }));
  assert.equal(getQuoteFlow().active, false);
  assert.match(lastKai(), /isn't taking requests/);

  // Offline: the provider as the card showed them is still asked.
  useFakeServices({ loadProvider: async () => { throw new Error("offline"); } });
  await startServiceQuote(provider());
  assert.equal(getQuoteFlow().question.step, "category");

  // Gone: the provider's profile no longer exists.
  useFakeServices({ loadProvider: async () => null });
  await startServiceQuote(provider());
  assert.equal(getQuoteFlow().active, false);
  assert.match(lastKai(), /couldn't open this provider/);
});
