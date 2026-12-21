// Service profiles store one comma-separated column, up to 120 characters.
export function serviceSkills(...values) {
  const items = new Map();
  for (const value of values) {
    for (const part of String(value || "").split(/[,،，\n]/)) {
      const skill = part.trim().replace(/\s+/g, " ");
      const key = skill.toLowerCase();
      if (skill && !items.has(key)) items.set(key, skill);
    }
  }
  return [...items.values()];
}
