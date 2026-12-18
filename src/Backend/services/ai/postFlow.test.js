import assert from "node:assert/strict";
import test from "node:test";

import { KAI_POST_FLOW_COPY } from "../../../i18n/kaiPostFlow.js";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch.js";
import {
  cancelPostFlow,
  choosePostOption,
  getPostFlow,
  isPostRequest,
  mediaKindOf,
  onPostHandOff,
  postAboutFromText,
  postFlowWantsText,
  setPostFlowServices,
  startPostFlow,
  submitPostMedia,
  submitPostText,
} from "./postFlow.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let writes = [];
let opened = [];
let released = [];
function useServices({ fail = false } = {}) {
  writes = [];
  opened = [];
  released = [];
  setPostFlowServices({
    locale: () => "en",
    writePost: async (request) => {
      writes.push(request);
      if (fail) throw new Error("offline");
      const versions = ["Fresh bread from 7am!", "Our ovens are warm.", "Come taste Saturday."];
      const body = request.change ? `${request.previous} (shorter)` : versions[request.variant % versions.length];
      return { body: `${body} #bakery`, title: "Bakery opens", topic: { slug: "food", name: "Food" } };
    },
    openComposer: (post) => opened.push(post),
    previewUrl: (file) => `blob:test/${file.name}`,
    releaseUrl: (url) => released.push(url),
  });
}

function lastKai() {
  return [...getPostFlow().transcript].reverse().find((entry) => entry.from === "kai");
}

test("'write a post' is recognised in every language, but how-to questions are not", () => {
  const requests = [
    "Help me write a post about our bakery",
    "Write a caption for my beach photo",
    "Écris une publication sur notre boulangerie",
    "Escribe una publicación sobre mi tienda",
    "Escreva uma postagem sobre o restaurante",
    "Kannst du einen Beitrag über unser Café schreiben?",
    "Tolong buat postingan tentang toko kue kami",
    "Напиши пост про нашу пекарню",
    "Viết bài đăng về quán cà phê của tôi",
    "帮我写一条关于新店开业的帖子",
    "新しいカフェについての投稿を書いて",
    "اكتب منشورًا عن مخبزنا الجديد",
    "हमारी नई बेकरी के बारे में एक पोस्ट लिखो",
    "আমাদের নতুন বেকারি নিয়ে একটি পোস্ট লিখুন",
    "ہماری نئی بیکری کے بارے میں ایک پوسٹ لکھیں",
  ];
  requests.forEach((text) => assert.equal(isPostRequest(text), true, text));

  ["How do I create a post?", "怎么写帖子", "Delete my post", "make changes to my post", "Find posts about football", "What's the weather?"].forEach(
    (text) => assert.equal(isPostRequest(text), false, text),
  );
});

test("the subject is taken from the request when it gives one", () => {
  assert.equal(postAboutFromText("Help me write a post about our bakery opening on Saturday"), "our bakery opening on Saturday");
  assert.equal(postAboutFromText("Can you write me a post for my shop's new shoes?"), "my shop's new shoes");
  assert.equal(postAboutFromText("Schreib mir einen Beitrag über unser neues Café"), "unser neues Café");
  assert.equal(postAboutFromText("Kannst du einen Beitrag über unser Café schreiben?"), "unser Café");
  assert.equal(postAboutFromText("Напиши пост про нашу новую пекарню"), "нашу новую пекарню");
  assert.equal(postAboutFromText("帮我写一条关于新店开业的帖子"), "新店开业");
  assert.equal(postAboutFromText("新しいカフェについての投稿を書いて"), "新しいカフェ");
  assert.equal(postAboutFromText("हमारी नई बेकरी के बारे में एक पोस्ट लिखो"), "हमारी नई बेकरी");
  // No subject: KAI asks.
  assert.equal(postAboutFromText("write a post"), "");
  assert.equal(postAboutFromText("Write me a post please"), "");
  assert.equal(postAboutFromText("Écris une courte publication"), "");
});

test("KAI asks what the post is about, takes the person's photo, writes it and opens the composer filled in", async () => {
  useServices();
  let closed = 0;
  const stop = onPostHandOff(() => {
    closed += 1;
  });

  startPostFlow("Write a post with me", { fromPrompt: true });
  let flow = getPostFlow();
  assert.equal(flow.active, true);
  assert.equal(flow.transcript[0].from, "user");
  assert.equal(flow.question.step, "about");
  assert.equal(postFlowWantsText(), true);

  submitPostText("Our bakery opens on Saturday with free tasting");
  flow = getPostFlow();
  assert.equal(flow.question.step, "media");
  assert.deepEqual(flow.question.options.map((option) => option.value), ["pick", "none"]);

  // "pick" is the file chooser in the chat UI: tapping it here does nothing.
  choosePostOption("pick");
  assert.equal(getPostFlow().question.step, "media");

  // Not a photo or video: asked again.
  submitPostMedia({ name: "notes.pdf", type: "application/pdf" });
  assert.equal(getPostFlow().question.step, "media");
  assert.equal(lastKai().text, KAI_POST_FLOW_COPY.en.badMedia);

  submitPostMedia({ name: "bread.jpg", type: "image/jpeg" });
  flow = getPostFlow();
  const mediaMessage = flow.transcript.findLast((entry) => entry.from === "user");
  assert.deepEqual(mediaMessage.card, { type: "media", kind: "image", url: "blob:test/bread.jpg" });
  assert.equal(flow.question.step, "tone");

  submitPostText("friendly");
  assert.equal(getPostFlow().busy, KAI_POST_FLOW_COPY.en.writing);
  assert.equal(postFlowWantsText(), false);
  await settle();

  flow = getPostFlow();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].about, "Our bakery opens on Saturday with free tasting");
  assert.equal(writes[0].tone, "friendly");
  assert.equal(writes[0].media.kind, "image");
  assert.equal(writes[0].variant, 0);
  assert.equal(flow.question.step, "draft");
  const card = lastKai().card;
  assert.equal(card.type, "draft");
  assert.equal(card.body, "Fresh bread from 7am! #bakery");
  assert.equal(card.title, "Bakery opens");
  assert.equal(card.topic, "Food");
  assert.deepEqual(card.media, { kind: "image", url: "blob:test/bread.jpg" });

  // Another version: the next caption.
  choosePostOption("another");
  await settle();
  assert.equal(writes[1].variant, 1);
  assert.equal(lastKai().card.body, "Our ovens are warm. #bakery");

  // Typed at the post: what to change, even when it starts like a button.
  submitPostText("use more emojis");
  await settle();
  assert.equal(writes[2].change, "use more emojis");
  assert.equal(opened.length, 0);
  choosePostOption("another");
  await settle();
  writes.splice(2, 2);
  submitPostText("make it shorter");
  await settle();
  assert.equal(writes[2].change, "make it shorter");
  assert.equal(writes[2].previous, "Our ovens are warm. #bakery");
  assert.equal(lastKai().card.body, "Our ovens are warm. #bakery (shorter) #bakery");

  choosePostOption("use");
  flow = getPostFlow();
  assert.equal(opened.length, 1);
  assert.equal(opened[0].body, "Our ovens are warm. #bakery (shorter) #bakery");
  assert.equal(opened[0].title, "Bakery opens");
  assert.equal(opened[0].topicSlug, "food");
  assert.equal(opened[0].file.name, "bread.jpg");
  assert.equal(opened[0].mediaKind, "image");
  assert.equal(flow.active, false);
  assert.equal(lastKai().text, KAI_POST_FLOW_COPY.en.opened);
  assert.equal(closed, 1);

  // "New chat" frees the photo's preview.
  cancelPostFlow({ silent: true });
  assert.deepEqual(released, ["blob:test/bread.jpg"]);
  assert.equal(getPostFlow().transcript.length, 0);
  stop();
});

test("a request that says what the post is about skips that question; 'no' skips the photo", async () => {
  useServices();
  startPostFlow("Help me write a post about our bakery opening on Saturday");
  let flow = getPostFlow();
  assert.equal(flow.data.about, "our bakery opening on Saturday");
  assert.equal(flow.question.step, "media");

  submitPostText("no thanks");
  assert.equal(getPostFlow().question.step, "tone");
  assert.equal(getPostFlow().data.media, null);

  choosePostOption("neutral");
  await settle();
  flow = getPostFlow();
  assert.equal(writes[0].tone, "neutral");
  assert.equal(writes[0].media, null);
  assert.equal(lastKai().card.media, null);
  cancelPostFlow({ silent: true });
});

test("when writing fails KAI offers to try again; Cancel posts nothing", async () => {
  useServices({ fail: true });
  startPostFlow("write a post about my shoe shop");
  choosePostOption("none");
  choosePostOption("professional");
  await settle();
  let flow = getPostFlow();
  assert.equal(flow.question.step, "failed");
  assert.equal(lastKai().text, KAI_POST_FLOW_COPY.en.writeFailed);

  useServices();
  choosePostOption("retry");
  await settle();
  assert.equal(getPostFlow().question.step, "draft");

  cancelPostFlow();
  flow = getPostFlow();
  assert.equal(flow.active, false);
  assert.equal(lastKai().text, KAI_POST_FLOW_COPY.en.cancelled);
  assert.equal(opened.length, 0);
  cancelPostFlow({ silent: true });
});

test("stopping while KAI writes drops the late answer", async () => {
  useServices();
  startPostFlow("write a post about my shoe shop");
  choosePostOption("none");
  choosePostOption("playful");
  cancelPostFlow();
  await settle();
  const flow = getPostFlow();
  assert.equal(flow.active, false);
  assert.equal(flow.transcript.some((entry) => entry.card?.type === "draft"), false);
  cancelPostFlow({ silent: true });
});

test("only one guided KAI flow runs at a time", () => {
  useServices();
  let otherCleared = 0;
  registerKaiFlow("test-other", () => {
    otherCleared += 1;
  });
  startPostFlow("write a post");
  assert.equal(otherCleared, 1);
  enterKaiFlow("test-other");
  assert.equal(getPostFlow().active, false);
  assert.equal(getPostFlow().transcript.length, 0);
  registerKaiFlow("test-other", () => {});
});

test("photos and videos are told apart by type or file name", () => {
  assert.equal(mediaKindOf({ type: "image/heic", name: "a.heic" }), "image");
  assert.equal(mediaKindOf({ type: "", name: "clip.MOV" }), "video");
  assert.equal(mediaKindOf({ type: "video/mp4", name: "x" }), "video");
  assert.equal(mediaKindOf({ type: "audio/mpeg", name: "song.mp3" }), "");
});

test("every language has every line of the post writer", () => {
  const keys = Object.keys(KAI_POST_FLOW_COPY.en).sort();
  assert.deepEqual(Object.keys(KAI_POST_FLOW_COPY).sort(), ["ar", "bn", "de", "en", "es", "fr", "hi", "id", "ja", "mr", "pt", "ru", "ur", "vi", "zh"]);
  for (const [locale, copy] of Object.entries(KAI_POST_FLOW_COPY)) {
    assert.deepEqual(Object.keys(copy).sort(), keys, locale);
    for (const key of keys) assert.ok(String(copy[key]).trim(), `${locale}.${key}`);
    // The opened message tells the person about the label.
    assert.match(copy.opened, /KAI/, locale);
  }
});
