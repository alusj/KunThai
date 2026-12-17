import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { KAI_INSERT_LIMIT, isKaiAssisted, kaiShareKept, kaiTextStillUsed, recordKaiInsert } from "./kaiLabel.js";
import { KAI_LABEL } from "../../../i18n/kaiLabel.js";

const CAPTION = "Fresh mangoes from our farm in Kumasi, picked this morning and ready for delivery across the city.";

test("recordKaiInsert keeps non-empty text, newest last, without duplicates", () => {
  let list = recordKaiInsert([], "body", "  ");
  assert.deepEqual(list, []);
  list = recordKaiInsert(list, "body", CAPTION);
  list = recordKaiInsert(list, "title", "Fresh mangoes");
  list = recordKaiInsert(list, "body", CAPTION);
  assert.deepEqual(list.map((entry) => entry.field), ["title", "body"]);
  for (let index = 0; index < KAI_INSERT_LIMIT + 5; index += 1) list = recordKaiInsert(list, "body", `text ${index}`);
  assert.equal(list.length, KAI_INSERT_LIMIT);
  assert.equal(recordKaiInsert(null, "body", "x").length, 1);
});

test("the label follows KAI text that is still in the post", () => {
  const inserts = recordKaiInsert([], "body", CAPTION);
  assert.equal(kaiTextStillUsed({ body: CAPTION, title: "" }, inserts), true);
  // lightly edited: still KAI's text
  assert.equal(kaiTextStillUsed({ body: `${CAPTION.replace("this morning", "today")} DM me!` }, inserts), true);
  // rewritten from scratch: no label
  assert.equal(kaiTextStillUsed({ body: "Selling my old bicycle, works well, call me." }, inserts), false);
  // deleted: no label
  assert.equal(kaiTextStillUsed({ body: "" }, inserts), false);
  // nothing from KAI: no label
  assert.equal(kaiTextStillUsed({ body: CAPTION }, []), false);
});

test("a KAI text only counts in the field it was put in", () => {
  const inserts = recordKaiInsert([], "title", "Fresh mangoes");
  assert.equal(kaiTextStillUsed({ title: "Fresh mangoes!", body: "" }, inserts), true);
  assert.equal(kaiTextStillUsed({ title: "My mangoes", body: "Fresh mangoes" }, inserts), false);
  assert.equal(kaiTextStillUsed({ body: "Fresh mangoes" }, inserts), false);
});

test("works for scripts without spaces", () => {
  const text = "今天早上从库马西农场采摘的新鲜芒果，可以送货到全市。";
  const inserts = recordKaiInsert([], "body", text);
  assert.equal(kaiTextStillUsed({ body: text }, inserts), true);
  assert.ok(kaiShareKept("完全不同的内容，出售旧自行车。", text) < 0.3);
});

test("isKaiAssisted reads the column, the mapped field or media_meta.kai", () => {
  assert.equal(isKaiAssisted({ ai_assisted: true }), true);
  assert.equal(isKaiAssisted({ aiAssisted: true }), true);
  assert.equal(isKaiAssisted({ media_meta: { kai: true } }), true);
  assert.equal(isKaiAssisted({ mediaMeta: { kai: true } }), true);
  assert.equal(isKaiAssisted({ media_meta: { kai: "true" } }), false);
  assert.equal(isKaiAssisted({ ai_assisted: false, media_meta: {} }), false);
  assert.equal(isKaiAssisted(null), false);
});

test("every locale carries every KAI label line, naming KAFT Artificial Intelligence", () => {
  const locales = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
  assert.deepEqual(Object.keys(KAI_LABEL).sort(), [...locales].sort());
  const keys = Object.keys(KAI_LABEL.en).sort();
  for (const locale of locales) {
    assert.deepEqual(Object.keys(KAI_LABEL[locale]).sort(), keys, locale);
    for (const key of keys) assert.ok(String(KAI_LABEL[locale][key]).trim(), `${locale}.${key}`);
    for (const key of ["post", "listing", "answer"]) {
      assert.match(KAI_LABEL[locale][key], /KAFT Artificial Intelligence \(KAI\)/, `${locale}.${key}`);
    }
    if (locale !== "en") {
      const copied = keys.filter((key) => KAI_LABEL[locale][key] === KAI_LABEL.en[key]);
      assert.deepEqual(copied, [], `${locale} copies English`);
    }
  }
});

test("the migration keeps the label once set", () => {
  const sql = readFileSync(new URL("../../../../supabase/migrations/20261214113700_kai_assisted_label.sql", import.meta.url), "utf8");
  assert.match(sql, /add column if not exists ai_assisted boolean not null default false/);
  assert.match(sql, /if tg_op = 'UPDATE' and old\.ai_assisted then\s+new\.ai_assisted := true;/);
  assert.match(sql, /create trigger explore_posts_zzz_keep_kai_label\s+before insert or update on public\.explore_posts/);
  assert.match(sql, /create trigger marketplace_products_zzz_keep_kai_label\s+before update on public\.marketplace_products/);
});
