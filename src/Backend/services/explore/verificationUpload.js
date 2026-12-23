import supabase, { SUPABASE_API } from "../../lib/supabaseClient";

// Uploads one private verification file in a single request, with real
// progress for the card the applicant is looking at. Gives up when nothing
// has moved for a while, so a dead connection ends in "Try again" rather
// than a card that waits forever.
const STALL_MS = 45_000;

export async function uploadPrivateFile(bucket, path, file, onProgress, maxAge = 60) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Sign in to manage verification.");

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    let movedAt = Date.now();
    const watch = window.setInterval(() => {
      if (document.visibilityState === "hidden") movedAt = Date.now();
      else if (Date.now() - movedAt > STALL_MS) {
        request.abort();
        finish(reject, new Error("The upload did not finish. Try again."));
      }
    }, 2_000);
    function finish(settle, value) {
      window.clearInterval(watch);
      settle(value);
    }
    request.open("POST", `${SUPABASE_API.url}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`);
    request.setRequestHeader("authorization", `Bearer ${token}`);
    request.setRequestHeader("apikey", SUPABASE_API.anonKey);
    request.setRequestHeader("content-type", file.type);
    request.setRequestHeader("cache-control", `max-age=${maxAge}`);
    request.setRequestHeader("x-upsert", "false");
    request.upload.onprogress = (event) => {
      movedAt = Date.now();
      if (event.lengthComputable && event.total) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) finish(resolve, path);
      else finish(reject, new Error("The upload did not finish. Try again."));
    };
    request.onerror = () => finish(reject, new Error("The upload did not finish. Try again."));
    request.send(file);
  });
}
