// "Made with KAI" label — the pure rules behind it.
//
// When text written by KAI (KAFT Artificial Intelligence) is used in
// something public — an Explore post, a Swip caption, a UrMall product — the
// published item carries a small KAI label. Tapping it explains that KAI
// helped and that the person who published it reviewed it.
//
// The label follows what is actually published, not a button press: every
// piece of text KAI puts into a field is remembered (recordKaiInsert), and at
// publish time kaiTextStillUsed() checks whether a fair part of it is still
// there. Someone who asks KAI for a caption, then deletes it and writes their
// own, gets no label. Once published, the database keeps the label for good
// (migration 20261214113700): editing the text later cannot remove it.
//
// No React and no Supabase here, so it runs in plain Node tests.

export const KAI_INSERT_LIMIT = 20;
const SHINGLE = 8;
const MAX_SHINGLES = 240;
// Share of a KAI text that must still be present for the label to apply.
export const KAI_KEEP_SHARE = 0.3;

function normalizeText(value) {
  return String(value || "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Remembers one piece of KAI text put into `field` (newest last). Returns a
// new list; empty text is ignored.
export function recordKaiInsert(list, field, text) {
  const value = String(text || "").trim();
  const current = Array.isArray(list) ? list.filter((entry) => entry && entry.field && entry.text) : [];
  if (!value || !field) return current;
  const next = [...current.filter((entry) => !(entry.field === field && entry.text === value)), { field: String(field), text: value.slice(0, 4000) }];
  return next.slice(-KAI_INSERT_LIMIT);
}

// How much of `inserted` still appears in `finalText` (0..1).
export function kaiShareKept(finalText, inserted) {
  const target = normalizeText(finalText);
  const source = normalizeText(inserted);
  if (!source || !target) return 0;
  if (source.length <= SHINGLE + 2) return target.includes(source) ? 1 : 0;
  const count = source.length - SHINGLE + 1;
  const step = Math.max(1, Math.ceil(count / MAX_SHINGLES));
  let total = 0;
  let found = 0;
  for (let index = 0; index < count; index += step) {
    total += 1;
    if (target.includes(source.slice(index, index + SHINGLE))) found += 1;
  }
  return total ? found / total : 0;
}

// True when any remembered KAI text is still (largely) in its field.
// `fields` maps a field name to the text being published, e.g.
// { body: "...", title: "..." }.
export function kaiTextStillUsed(fields = {}, inserts = []) {
  if (!Array.isArray(inserts) || !inserts.length) return false;
  return inserts.some((entry) => {
    if (!entry?.field || !(entry.field in fields)) return false;
    return kaiShareKept(fields[entry.field], entry.text) >= KAI_KEEP_SHARE;
  });
}

// Whether a post or product row shows the label. Posts carry the flag in
// their own column and, as a copy, in media_meta.kai (so the label also
// works where the column is not installed yet).
export function isKaiAssisted(item) {
  if (!item || typeof item !== "object") return false;
  if (item.ai_assisted === true || item.aiAssisted === true) return true;
  const meta = item.media_meta || item.mediaMeta;
  return Boolean(meta && typeof meta === "object" && meta.kai === true);
}
