// KAI's opening line: "Good evening, Ama." when the person's first name is
// known, "Good evening." when it is not.

/** The greeting for the time of day, as an ai.chat key. */
export function greetingKey(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "greetMorning";
  if (hour >= 12 && hour < 17) return "greetAfternoon";
  return "greetEvening";
}

/**
 * The first name the person gave at sign-up (kept on their own sign-in), first
 * word only. Never a display or business name, and never another person's
 * cached profile.
 */
export function firstNameFrom(user) {
  const name = String(user?.user_metadata?.first_name || "").trim();
  return name.split(/\s+/)[0].slice(0, 30);
}

/** The panel's sub line: "Shopping on UrMall", or just "Admin" when the role is the section. */
export function kaiWhereLine(t, section, role) {
  if (!role || role.toLowerCase() === String(section).toLowerCase()) {
    return role ? section : t("ai.chat.where", { section });
  }
  return t("ai.chat.whereRole", { role, section });
}
