import assert from "node:assert/strict";
import test from "node:test";

import { prepareFormValues, registerAiScreen, snapshotAiScreen } from "./aiScreenContext.js";
import {
  attachFormGuideFile,
  cancelFormGuide,
  chooseFormGuideOption,
  editFormGuideRow,
  getFormGuideFlow,
  setFormGuideDocumentReader,
  setFormGuideTiming,
  startFormGuide,
  submitFormGuidePin,
  submitFormGuideText,
  toggleFormGuideOption,
} from "./formGuideFlow.js";
import { KAI_FORM_GUIDE_COPY } from "../../../i18n/kaiFormGuide.js";

// The fake screens have no React render to wait for.
setFormGuideTiming({ renderWait: 1 });
// Wait until KAI has finished what an answer or insert started.
const settle = async () => {
  for (let tries = 0; tries < 100; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (!getFormGuideFlow().busy) return;
  }
};

const kai = () => getFormGuideFlow().transcript.filter((entry) => entry.from === "kai").map((entry) => entry.text);
const lastKai = () => kai().slice(-1)[0];
const question = () => getFormGuideFlow().question;
const photo = (name = "logo.png") => ({ name, size: 2048, type: "image/png" });

// A small one-screen form: choosing "vendor" reveals a supply field, the way
// the real UrMall registration does.
function fakeRegistration() {
  const form = { kind: "retail", name: "", tags: [], delivery: "no", minOrder: "" };
  const applied = [];
  const unregister = registerAiScreen(() => ({
    id: "fake-registration",
    title: "Test registration",
    form: {
      fields: () => [
        { key: "identity.kind", label: "Business type", type: "select", options: [{ value: "retail", label: "Shop" }, { value: "vendor", label: "Vendor" }], value: form.kind, sectionLabel: "Identity" },
        { key: "identity.name", label: "Business name", type: "text", required: true, value: form.name, sectionLabel: "Identity" },
        { key: "identity.logo", label: "Logo", type: "image", value: "", sectionLabel: "Identity" },
        ...(form.kind === "vendor" ? [{ key: "identity.minOrder", label: "Minimum order", type: "number", min: 1, value: form.minOrder, sectionLabel: "Identity" }] : []),
        { key: "ops.tags", label: "Tags", type: "multiselect", options: ["Food", "Drinks", "Snacks"], value: form.tags, sectionLabel: "Operations" },
        { key: "ops.delivery", label: "Offers delivery", type: "boolean", value: form.delivery, sectionLabel: "Operations" },
      ],
      apply: (values) => {
        applied.push(values);
        Object.entries(values).forEach(([key, value]) => {
          form[key.split(".")[1]] = value;
        });
      },
    },
  }));
  return { form, applied, unregister };
}

// A registration shown as three screens: details (name, logo), location
// (city, map pin) and a review. Next checks the screen like the real ones.
function fakeWizard({ confirmOnLocation = false } = {}) {
  const form = { step: 0, name: "", logo: null, city: "", pin: null, confirmed: false, checkingUntil: 0, advancedAt: 0 };
  const errors = {};
  const applied = [];
  const unregister = registerAiScreen(() => ({
    id: "fake-wizard",
    title: "Wizard registration",
    form: {
      fields: () => [
        { key: "details.name", label: "Business name", type: "text", required: true, value: form.name, sectionLabel: "Details", step: 0 },
        { key: "details.logo", label: "Logo", type: "image", attach: true, value: form.logo?.name || "", sectionLabel: "Details", step: 0 },
        { key: "location.city", label: "City", type: "text", required: true, value: form.city, sectionLabel: "Location", step: 1 },
        { key: "location.pin", label: "Exact map location (use Locate me or Drop a pin)", type: "pin", attach: true, value: form.pin ? "set" : "", sectionLabel: "Location", step: 1 },
      ],
      apply: (values) => {
        applied.push({ step: form.step, values });
        if (values["details.name"]) form.name = values["details.name"];
        if (values["details.logo"]) form.logo = values["details.logo"];
        if (values["location.city"]) form.city = values["location.city"];
        if (values["location.pin"]) form.pin = values["location.pin"];
      },
      wizard: {
        step: () => form.step,
        count: () => 3,
        advance: () => {
          form.advancedAt = Date.now();
          Object.keys(errors).forEach((key) => delete errors[key]);
          if (form.step === 0 && !form.name) errors["details.name"] = "Business name is required.";
          else if (form.step === 0 && /^\d+$/.test(form.name)) errors["details.name"] = "Use letters, not only numbers.";
          if (form.step === 1 && !form.city) errors["location.city"] = "City is required.";
          if (Object.keys(errors).length) return false;
          if (form.step === 1 && confirmOnLocation && !form.confirmed) return "confirm";
          form.step += 1;
          return true;
        },
        errors: () => Object.entries(errors).map(([key, message]) => ({ key, message })),
        busy: () => Date.now() < form.checkingUntil,
        confirmText: () => "Are these answers true?",
        confirmLabel: () => "Yes, continue",
        confirm: () => {
          form.confirmed = true;
          form.step += 1;
        },
      },
    },
  }));
  return { form, applied, unregister };
}

test("KAI fills a one-screen form question by question and only after Insert information", async () => {
  const { form, applied, unregister } = fakeRegistration();
  try {
    startFormGuide();
    assert.equal(question().key, "identity.kind");
    assert.match(kai()[0], /Test registration/);

    chooseFormGuideOption("vendor");
    assert.equal(question().key, "identity.name");
    submitFormGuideText("Supply House");
    // Logo is an image this screen does not let KAI insert: never asked.
    assert.equal(question().key, "__section");
    assert.equal(question().options[0].label, "Insert information");
    assert.deepEqual(applied, [], "nothing is filled before Insert information");

    chooseFormGuideOption("insert");
    await settle();
    assert.deepEqual(applied[0], { "identity.kind": "vendor", "identity.name": "Supply House" });
    assert.equal(form.kind, "vendor");

    // The vendor-only field appeared because of the first answer: asked now.
    assert.equal(question().key, "identity.minOrder");
    submitFormGuideText("zero");
    assert.match(lastKai(), /doesn't fit/, "a bad answer is asked again");
    submitFormGuideText("10");
    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.minOrder, "10");
    assert.ok(kai().some((text) => /add these yourself/i.test(text) && /Logo/.test(text)), "images are listed for the person");

    // Next section: multi-choice and yes/no.
    assert.ok(kai().some((text) => text.includes("Next: Operations")));
    assert.equal(question().kind, "multi");
    toggleFormGuideOption("Food");
    toggleFormGuideOption("Snacks");
    chooseFormGuideOption("__done");
    submitFormGuideText("no");
    chooseFormGuideOption("skip");
    assert.deepEqual(form.tags, [], "Don't insert leaves the section untouched");
    assert.equal(getFormGuideFlow().active, false);
    assert.match(lastKai(), /submit it yourself/);
  } finally {
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("a registration is filled one screen at a time, with photos, a pin and the form's own checks", async () => {
  const { form, applied, unregister } = fakeWizard();
  try {
    startFormGuide();
    assert.ok(kai().some((text) => text.includes("Screen 1 of 3: Details")));
    assert.equal(question().key, "details.name");
    chooseFormGuideOption("__skip");

    // The logo is asked for like any answer: the person picks the photo.
    assert.equal(question().kind, "upload");
    assert.equal(question().photo, true);
    attachFormGuideFile({ name: "notes.txt", size: 10, type: "text/plain" });
    assert.match(lastKai(), /Choose a photo/, "only a photo is taken for a photo");
    attachFormGuideFile(photo());
    assert.equal(question().key, "__section");
    assert.deepEqual(applied, [], "nothing goes in before Insert information");

    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.logo.name, "logo.png");
    // The required name was skipped: the form's own check keeps the screen,
    // and KAI asks for exactly that again.
    assert.equal(form.step, 0);
    assert.ok(kai().some((text) => text.includes("This screen still needs: Business name")));
    assert.equal(question().key, "details.name");
    submitFormGuideText("Kamara Stores");
    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.step, 1, "moved to the next screen after the insert");
    assert.ok(kai().some((text) => text.includes("Screen 2 of 3: Location")));
    assert.ok(applied.every((entry) => entry.step === 0), "screen 1 answers went in on screen 1 only");

    assert.equal(question().key, "location.city");
    submitFormGuideText("Freetown");
    assert.equal(question().kind, "pin");
    assert.match(lastKai(), /Set “Exact map location”/, "the bracketed hint is left out of the question");
    chooseFormGuideOption("__map");
    assert.equal(getFormGuideFlow().picker.start, "dropPin");
    submitFormGuidePin({ lat: 8.4844, lng: -13.2344, address: "Siaka Stevens Street" });
    assert.equal(getFormGuideFlow().picker, null);
    assert.equal(question().key, "__section");
    assert.deepEqual(question().options.map((option) => option.value), ["insert", "skip"]);

    // Tapping a line of the summary asks that one again.
    editFormGuideRow("location.city");
    assert.equal(question().key, "location.city");
    submitFormGuideText("Bo");
    assert.equal(question().key, "__section");
    const summary = [...getFormGuideFlow().transcript].reverse().find((entry) => entry.card?.type === "summary");
    assert.deepEqual(summary.card.rows.map((row) => row[1]), ["Siaka Stevens Street", "Bo"]);

    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.city, "Bo");
    assert.deepEqual(form.pin, { latitude: 8.4844, longitude: -13.2344, address: "Siaka Stevens Street", city: "", country: "" });
    assert.equal(form.step, 2);
    assert.equal(getFormGuideFlow().active, false);
    assert.match(lastKai(), /review screen/, "KAI stops at the review: the person submits");
  } finally {
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("KAI waits for the screen's own check before Next, and passes on the form's reason", async () => {
  const { form, unregister } = fakeWizard();
  try {
    startFormGuide();
    submitFormGuideText("123");
    chooseFormGuideOption("__skip");
    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.step, 0);
    assert.ok(kai().includes("This screen still needs: Business name (Use letters, not only numbers)."), kai().slice(-3).join(" | "));

    // The answer is checked a moment after it goes in (like a phone number
    // checked against other accounts): Next waits for that check.
    submitFormGuideText("Kamara Stores");
    form.checkingUntil = Date.now() + 80;
    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.step, 1, "Next waited for the check, then moved on");
    assert.ok(form.advancedAt >= form.checkingUntil, "Next was pressed only after the check finished");
  } finally {
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("a screen that asks for a confirmation is confirmed by the person in the chat", async () => {
  const { form, unregister } = fakeWizard({ confirmOnLocation: true });
  try {
    form.step = 1;
    form.name = "Kamara Stores";
    startFormGuide();
    assert.equal(question().key, "location.city", "KAI starts on the screen the person is on");
    submitFormGuideText("Freetown");
    chooseFormGuideOption("__skip");
    chooseFormGuideOption("insert");
    await settle();
    assert.equal(question().key, "__confirm");
    assert.equal(lastKai(), "Are these answers true?");
    assert.equal(form.step, 1, "nothing moves before the person confirms");
    submitFormGuideText("yes");
    await settle();
    assert.equal(form.confirmed, true);
    assert.equal(form.step, 2);
  } finally {
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("KAI's own fill only fills the screen shown, and says so to the model", () => {
  const { unregister } = fakeWizard();
  try {
    const prepared = prepareFormValues([
      { key: "details.name", value: "Kamara Stores" },
      { key: "location.city", value: "Freetown" },
      { key: "details.logo", value: "logo.png" },
    ]);
    assert.deepEqual(prepared.ready.map((item) => item.key), ["details.name"]);
    assert.deepEqual(prepared.skipped.map((item) => item.key), ["location.city", "details.logo"]);
    assert.match(prepared.skipped[0].reason, /one screen at a time/);
    const { facts } = snapshotAiScreen();
    assert.match(facts, /one screen at a time/);
    assert.match(facts, /location\.city \[text, required, on another screen/);
  } finally {
    unregister();
  }
});

// A one-screen form with a logo (never checked) and a licence KAI reads and
// compares with the operator's name.
function fakeDocuments() {
  const form = { name: "", logo: null, licence: null };
  const unregister = registerAiScreen(() => ({
    id: "urride-test-documents",
    title: "Document test",
    form: {
      fields: () => [
        { key: "op.name", label: "Operator name", type: "text", value: form.name, sectionLabel: "Operator" },
        { key: "op.logo", label: "Logo", type: "image", attach: true, check: false, value: form.logo?.name || "", sectionLabel: "Operator" },
        {
          key: "op.licence",
          label: "Driver licence (if available)",
          type: "file",
          attach: true,
          check: { compare: { name: "op.name" } },
          value: form.licence?.name || "",
          sectionLabel: "Operator",
        },
      ],
      apply: (values) => {
        if (values["op.name"]) form.name = values["op.name"];
        if (values["op.logo"]) form.logo = values["op.logo"];
        if (values["op.licence"]) form.licence = values["op.licence"];
      },
    },
  }));
  return { form, unregister };
}

const LICENCE = {
  kind: "document_check",
  looksLike: "a driving licence",
  matchesRequest: "yes",
  readable: "clear",
  documentKind: "driving_licence",
  holderName: "KAMARA Ibrahim",
  businessName: "",
  plateNumber: "",
  expiryDate: "2099-03-12",
  problems: [],
};
const pdf = (name = "licence.pdf") => ({ name, size: 4096, type: "application/pdf" });
const summaryRows = () => [...getFormGuideFlow().transcript].reverse().find((entry) => entry.card?.type === "summary")?.card.rows || [];

test("KAI reads a document before it goes in and says what it found", async () => {
  const calls = [];
  setFormGuideDocumentReader(async (request) => {
    calls.push(request);
    return { reading: LICENCE };
  });
  const { form, unregister } = fakeDocuments();
  try {
    startFormGuide();
    submitFormGuideText("Ibrahim Kamara");
    assert.equal(question().key, "op.logo");
    assert.doesNotMatch(lastKai(), /I read it/, "the logo is not read, so no notice yet");
    attachFormGuideFile(photo("logo.png"));
    assert.equal(calls.length, 0, "a logo is never sent to be read");

    assert.equal(question().key, "op.licence");
    assert.match(lastKai(), /\nBefore a document goes in, I read it/, "the person is told before the first one");
    attachFormGuideFile(pdf());
    assert.equal(getFormGuideFlow().busy, "reading");
    await settle();
    assert.deepEqual({ slot: calls[0].slot, photo: calls[0].photo, screenId: calls[0].screenId }, { slot: "Driver licence", photo: false, screenId: "urride-test-documents" });
    assert.match(lastKai(), /^Here's what I'll insert/);
    assert.ok(kai().some((text) => /^Checked: a driving licence\. Name on it: KAMARA Ibrahim · Valid until .*2099\.$/.test(text)), kai().slice(-3).join(" | "));
    const rows = summaryRows();
    assert.deepEqual(rows.map((row) => row[4]?.tone || null), [null, null, "ok"]);

    chooseFormGuideOption("insert");
    await settle();
    assert.equal(form.licence.name, "licence.pdf");
  } finally {
    setFormGuideDocumentReader(null);
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("a document with problems waits: another file, Use it anyway, or skip", async () => {
  let reading = { ...LICENCE, holderName: "Mohamed Sesay", expiryDate: "2020-01-31" };
  setFormGuideDocumentReader(async () => ({ reading }));
  const { unregister } = fakeDocuments();
  try {
    startFormGuide();
    submitFormGuideText("Ibrahim Kamara");
    chooseFormGuideOption("__skip");
    attachFormGuideFile(pdf("old.pdf"));
    await settle();
    const text = lastKai();
    assert.match(text, /^Please look at this file before it goes in:/);
    assert.match(text, /• It expired on .*2020\./);
    assert.match(text, /• The name on it \(Mohamed Sesay\) is different from “Operator name” \(Ibrahim Kamara\)\./);
    assert.match(text, /Choose another file, or use this one anyway\.$/);
    assert.equal(question().key, "op.licence");
    assert.deepEqual(question().options.map((option) => option.value), ["__keep", "__skip"]);

    // Another file: read again; this one is fine.
    reading = LICENCE;
    attachFormGuideFile(pdf("new.pdf"));
    await settle();
    assert.equal(question().key, "__section");
    assert.equal(summaryRows().find((row) => row[2] === "op.licence")[1], "new.pdf");

    // Change it back to the old one and keep it anyway.
    reading = { ...LICENCE, holderName: "Mohamed Sesay" };
    editFormGuideRow("op.licence");
    attachFormGuideFile(pdf("old.pdf"));
    await settle();
    submitFormGuideText("use it anyway");
    const row = summaryRows().find((item) => item[2] === "op.licence");
    assert.equal(row[1], "old.pdf");
    assert.deepEqual(row[4], { tone: "warn", text: "Please check this" });
  } finally {
    setFormGuideDocumentReader(null);
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("when KAI cannot read a file it is added unchecked, and Stop ends a slow read", async () => {
  setFormGuideDocumentReader(async () => {
    throw new Error("offline");
  });
  const { unregister } = fakeDocuments();
  try {
    startFormGuide();
    chooseFormGuideOption("__skip");
    chooseFormGuideOption("__skip");
    attachFormGuideFile(pdf());
    await settle();
    assert.ok(kai().includes("I couldn't check this file right now, so I've added it without a check."));
    assert.deepEqual(summaryRows()[0][4], { tone: "none", text: "Not checked" });
    cancelFormGuide({ silent: true });

    let aborted = false;
    setFormGuideDocumentReader(({ signal }) => new Promise(() => {
      signal?.addEventListener("abort", () => {
        aborted = true;
      });
    }));
    startFormGuide();
    chooseFormGuideOption("__skip");
    chooseFormGuideOption("__skip");
    attachFormGuideFile(pdf());
    assert.equal(getFormGuideFlow().busy, "reading");
    cancelFormGuide();
    assert.equal(aborted, true);
    assert.equal(getFormGuideFlow().active, false);
    assert.equal(getFormGuideFlow().busy, "");
    assert.match(lastKai(), /stopped/);
  } finally {
    setFormGuideDocumentReader(null);
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("if the person says no to KAI's permission prompt, KAI stops reading files for the rest of the guide", async () => {
  let calls = 0;
  setFormGuideDocumentReader(async () => {
    calls += 1;
    throw Object.assign(new Error("declined"), { code: "consent_declined" });
  });
  const { unregister } = fakeDocuments();
  try {
    startFormGuide();
    chooseFormGuideOption("__skip");
    chooseFormGuideOption("__skip");
    attachFormGuideFile(pdf());
    await settle();
    assert.equal(calls, 1);
    assert.ok(kai().includes("OK, I won't read your files this time. They go in without a check."));
    assert.deepEqual(summaryRows()[0][4], { tone: "none", text: "Not checked" });

    editFormGuideRow("op.licence");
    assert.doesNotMatch(lastKai(), /I read it/);
    attachFormGuideFile(pdf("other.pdf"));
    await settle();
    assert.equal(calls, 1, "not asked again in this run");
    assert.equal(summaryRows()[0][1], "other.pdf");
    assert.equal(summaryRows()[0][4] ?? null, null, "a file that was not read has no note");
  } finally {
    setFormGuideDocumentReader(null);
    cancelFormGuide({ silent: true });
    unregister();
  }
});

test("Stop ends the guide and New chat clears it completely", () => {
  const { applied, unregister } = fakeRegistration();
  try {
    startFormGuide();
    cancelFormGuide();
    assert.equal(getFormGuideFlow().active, false);
    assert.match(lastKai(), /stopped/);
    cancelFormGuide({ silent: true });
    assert.deepEqual(getFormGuideFlow().transcript, []);
    assert.deepEqual(applied, []);
  } finally {
    unregister();
  }
});

test("without a form on screen KAI says so instead of asking", () => {
  startFormGuide();
  assert.equal(getFormGuideFlow().active, false);
  assert.equal(lastKai(), KAI_FORM_GUIDE_COPY.en.noForm);
  cancelFormGuide({ silent: true });
});

test("guided form copy is complete in every language", () => {
  const placeholders = (text) => (text.match(/\{[A-Za-z0-9_]+\}/g) || []).sort();
  const english = KAI_FORM_GUIDE_COPY.en;
  // Every language present must be complete; which languages exist is owned
  // by the locale bundles (kaiFormGuide.test.js checks the selectable ones).
  assert.ok(Object.keys(KAI_FORM_GUIDE_COPY).length >= 10);
  for (const [locale, copy] of Object.entries(KAI_FORM_GUIDE_COPY)) {
    assert.deepEqual(Object.keys(copy), Object.keys(english), `${locale} keys`);
    for (const [key, source] of Object.entries(english)) {
      assert.ok(copy[key].trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(copy[key]), placeholders(source), `${locale}.${key} placeholders`);
    }
  }
});
