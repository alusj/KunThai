// The rules behind useProfilePictures.jsx, without React or the DOM.

// A picture that can be shown (not initials, not a colour preset).
export function isPicture(url) {
  return typeof url === "string" && /^(https?:|blob:|data:)/i.test(url);
}

export function isPictureFile(file) {
  return Boolean(file) && String(file.type || "").startsWith("image/");
}

// The picture to draw. `picked` is one the owner just chose for `subject`
// (their shop, company or driver profile): it stays on screen while it saves
// and until the profile behind it reports a picture that is neither the old
// one nor this one.
export function shownPicture(url, picked, subject) {
  if (!picked || picked.subject !== subject) return url || "";
  const current = url || "";
  return current === picked.was || (picked.saved && current === picked.saved) ? picked.url : current;
}
