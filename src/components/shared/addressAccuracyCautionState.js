// `pinned`: the address arrived together with an exact map point (KAI
// inserting the person's own dropped pin), so there is nothing to warn about.
// Typing an address by hand clears the old pin first, so it still opens.
export function shouldOpenAddressAccuracyCaution({
  address = "",
  previousAddress = "",
  dismissed = false,
  pinned = false,
} = {}) {
  const nextValue = String(address).trim();
  const previousValue = String(previousAddress).trim();

  return !dismissed && !pinned && Boolean(nextValue) && nextValue !== previousValue;
}
