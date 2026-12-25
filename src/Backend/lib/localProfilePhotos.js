// The two most recently uploaded profile images are already on this device.
// Keep their optimized bytes available across editor, profile and feed mounts
// while the new public URL and its thumbnail propagate.
const latestByType = new Map();

export function rememberLocalProfilePhoto(type, publicUrl, file) {
  if (!publicUrl || !(file instanceof Blob)) return;
  const localUrl = URL.createObjectURL(file);
  const previous = latestByType.get(type);
  if (previous) URL.revokeObjectURL(previous.localUrl);
  latestByType.set(type, { publicUrl, localUrl });
}

export function localProfilePhotoUrl(publicUrl) {
  for (const entry of latestByType.values()) {
    if (entry.publicUrl === publicUrl) return entry.localUrl;
  }
  return "";
}

// Pictures changed since the app opened: old address -> new one. Lists that
// were loaded before the change still carry the old address; they show the
// new picture without being loaded again.
const replacedBy = new Map();

export function noteReplacedPhoto(oldUrl, newUrl) {
  if (!oldUrl || !newUrl || oldUrl === newUrl) return;
  replacedBy.set(oldUrl, newUrl);
  // Never a circle: the new picture is the current one.
  replacedBy.delete(newUrl);
}

export function currentPhotoUrl(url) {
  let current = url;
  for (let step = 0; step < 20 && replacedBy.has(current); step += 1) current = replacedBy.get(current);
  return current;
}
