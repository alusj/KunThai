import { prepareVideoForUpload } from "./nativeVideoCompression";

const prepared = new WeakMap(); // picked file -> { part, promise }

// Cutting and shrinking a video takes the phone a while: a try that lost its
// connection, or the save after an early upload that did, uses the same result.
export function prepareVideoOnce(file, options = {}) {
  const part = JSON.stringify([options.trimStart ?? null, options.trimEnd ?? null, options.profile || ""]);
  const known = prepared.get(file);
  if (known?.part === part) return known.promise;
  const promise = prepareVideoForUpload(file, options);
  const entry = { part, promise };
  prepared.set(file, entry);
  promise.catch(() => {
    if (prepared.get(file) === entry) prepared.delete(file);
  });
  return promise;
}
