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
