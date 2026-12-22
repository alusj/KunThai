// `value` is the canonical English category stored/submitted to the safety
// backend; `key` resolves the translated label shown to the reader.
export const REPORT_CATEGORIES = [
  { value: "Content violation", key: "contentViolation" },
  { value: "Spam or scam", key: "spamScam" },
  { value: "Harassment or bullying", key: "harassment" },
  { value: "Hate speech", key: "hate" },
  { value: "Violence or dangerous acts", key: "violence" },
  { value: "Nudity or sexual content", key: "nudity" },
  { value: "False information", key: "falseInfo" },
  { value: "Intellectual property", key: "ip" },
  { value: "Something else", key: "other" },
];

const stopHere = (event) => event.stopPropagation();
const KEEP_EVENTS_HERE = {
  onPointerDown: stopHere,
  onPointerMove: stopHere,
  onPointerUp: stopHere,
  onTouchStart: stopHere,
  onTouchMove: stopHere,
  onTouchEnd: stopHere,
  onDoubleClick: stopHere,
  onWheel: stopHere,
};

// What is sent: the category, then the person's own words if they wrote any.
export function composeReportReason(category, details = "") {
  const text = String(details || "").trim();
  return text ? `${category} — ${text}` : category;
}
