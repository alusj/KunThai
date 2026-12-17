// Copy for the forms KAI fills in and hands over ("Request a quote", the order
// form, UrRide's booking forms). {action} is the form's own send button.

const en = { note: "I filled the fields marked KAI. Check them, then tap {action}." };
const fr = { note: "J'ai rempli les champs marqués KAI. Vérifiez-les, puis touchez {action}." };
const es = { note: "Rellené los campos marcados con KAI. Revísalos y luego toca {action}." };
const pt = { note: "Preenchi os campos marcados com KAI. Confira-os e depois toque em {action}." };
const zh = { note: "我已填写标有 KAI 的项目。请核对后点按“{action}”。" };
const ar = { note: "ملأتُ الحقول المميزة بـ KAI. راجعها، ثم اضغط {action}." };
const hi = { note: "मैंने KAI से चिह्नित फ़ील्ड भर दिए हैं। उन्हें जाँचें, फिर {action} पर टैप करें।" };
const bn = { note: "KAI চিহ্নিত ঘরগুলো আমি পূরণ করেছি। সেগুলো দেখে নিন, তারপর {action} চাপুন।" };
const id = { note: "Saya sudah mengisi kolom bertanda KAI. Periksa, lalu ketuk {action}." };
const ur = { note: "میں نے KAI والے خانے بھر دیے ہیں۔ انہیں دیکھ لیں، پھر {action} دبائیں۔" };
const ru = { note: "Я заполнил поля с меткой KAI. Проверьте их и нажмите «{action}»." };
const de = { note: "Ich habe die mit KAI markierten Felder ausgefüllt. Prüfe sie und tippe dann auf {action}." };
const ja = { note: "KAI の印がある項目を入力しました。確認してから「{action}」をタップしてください。" };
const mr = { note: "KAI खूण असलेली फील्ड मी भरली आहेत. ती तपासा, मग {action} वर टॅप करा." };
const vi = { note: "Tôi đã điền các ô có nhãn KAI. Hãy kiểm tra rồi nhấn {action}." };

export const KAI_HANDOFF_COPY = { en, fr, es, pt, zh, ar, hi, bn, id, ur, ru, de, ja, mr, vi };

/** Copy in the person's language (falls back to English). */
export function handoffCopy(locale, key, vars = null) {
  const template = (KAI_HANDOFF_COPY[locale] || en)[key] ?? en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
}
