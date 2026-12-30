import { useEffect, useRef } from "react";
import { dropEarlyUpload } from "../services/media/earlyUpload";

// A picked file, or a recording kept as a data: address.
const isFile = (value) => (typeof Blob !== "undefined" && value instanceof Blob) || (typeof value === "string" && value.startsWith("data:"));

// Uploads the files of a form as soon as they are picked, and deletes the
// ones taken off again or left behind (earlyUploadCore.js).
//
//   useEarlyUploads([[logoFile, startLogoUpload], [idFile, startIdUpload]]);
//
// Each entry is a file (anything else is skipped), the function that starts
// its upload and returns the upload's key, and, for a video, a text naming the
// part of it that is used: another part is another upload. The form's save
// stays as it is.
export function useEarlyUploads(entries) {
  const startedRef = useRef(new Map()); // file -> { part, key }

  useEffect(() => {
    const started = startedRef.current;
    const present = new Set();
    for (const [file, start, part = ""] of entries) {
      if (!isFile(file) || present.has(file)) continue;
      present.add(file);
      const known = started.get(file);
      if (known?.part === part) continue;
      if (known) dropEarlyUpload(file, { key: known.key });
      started.set(file, { part, key: start(file) });
    }
    for (const file of [...started.keys()]) {
      if (present.has(file)) continue;
      started.delete(file);
      dropEarlyUpload(file);
    }
  });

  useEffect(() => () => {
    for (const file of startedRef.current.keys()) dropEarlyUpload(file);
    startedRef.current = new Map();
  }, []);
}
