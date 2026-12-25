// The first picture of the last few Swip clips. Only three players are kept
// built, so sliding back to an earlier clip loads it again; its picture is
// shown meanwhile instead of black. Small copies (about 1 MB each), in
// memory only.
const KEPT_STILLS = 6;
const STILL_WIDTH = 360;
const stills = new Map();

export function keepSwipStill(key, source, width, height) {
  if (!key || !width || !height) return;
  const scale = Math.min(1, STILL_WIDTH / Math.min(width, height));
  const copy = stills.get(key) || document.createElement("canvas");
  copy.width = Math.round(width * scale);
  copy.height = Math.round(height * scale);
  try {
    copy.getContext("2d").drawImage(source, 0, 0, copy.width, copy.height);
  } catch {
    // Nothing to draw yet: the card loads as it did before.
    stills.delete(key);
    return;
  }
  stills.delete(key);
  stills.set(key, copy);
  if (stills.size > KEPT_STILLS) stills.delete(stills.keys().next().value);
}

// Draws the kept picture on the card's canvas; false when there is none.
export function drawKeptSwipStill(key, canvas) {
  const copy = stills.get(key);
  if (!copy || !canvas) return false;
  canvas.width = copy.width;
  canvas.height = copy.height;
  canvas.getContext("2d")?.drawImage(copy, 0, 0);
  return true;
}
