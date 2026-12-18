import { Capacitor } from "@capacitor/core";

// A kept post's photo and video, as real files on the iPhone.
//
// The outbox keeps a post in the page's own database so a restart can finish
// it. On the iPhone that database kept only a pointer to the prepared clip
// (which lives in the page's memory), not its bytes: after a restart every try
// ended with "This video can no longer be read" and the post was given up on
// (read off a phone's log, 2026-11-16). So on the iPhone the files are written
// into the app's own folder first, the record names them, and the next start
// reads them back from there. Android stores the files in the database
// correctly and is left as it is.

const ENABLED = (() => {
  try {
    return Capacitor.getPlatform() === "ios";
  } catch {
    return false;
  }
})();
const FOLDER = "kt-post-outbox";
const FILE_FIELDS = ["video_file", "image_file"];
const CHUNK_BYTES = 3 * 1024 * 1024;

async function filesystem() {
  return import("@capacitor/filesystem");
}

// { __ktOutboxFile, name, type, size }: what the record holds for a file
// that is on disk.
export function isStoredFileRef(value) {
  return Boolean(value && typeof value === "object" && typeof value.__ktOutboxFile === "string" && value.__ktOutboxFile);
}

function isFileLike(value) {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

export function storedFileName(recordId, field, file) {
  const id = String(recordId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const extension = (/\.([a-z0-9]{2,5})$/i.exec(String(file?.name || ""))?.[1] || (field === "video_file" ? "mp4" : "jpg")).toLowerCase();
  return id ? `${id}.${field}.${extension}` : "";
}

function chunkAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error || new Error("File could not be read."));
    reader.readAsDataURL(blob);
  });
}

async function writeFile(name, file) {
  const { Filesystem, Directory } = await filesystem();
  const path = `${FOLDER}/${name}`;
  await Filesystem.writeFile({ path, directory: Directory.Data, data: await chunkAsBase64(file.slice(0, CHUNK_BYTES)), recursive: true });
  for (let offset = CHUNK_BYTES; offset < file.size; offset += CHUNK_BYTES) {
    await Filesystem.appendFile({ path, directory: Directory.Data, data: await chunkAsBase64(file.slice(offset, offset + CHUNK_BYTES)) });
  }
  const { size } = await Filesystem.stat({ path, directory: Directory.Data });
  if (Number(size) !== Number(file.size)) throw new Error(`File was stored short (${size} of ${file.size} bytes).`);
}

// The record with its files written to disk and named instead of held. A file
// that cannot be written stays in the record as it was.
export async function storeRecordFiles(record) {
  if (!ENABLED || !record?.id || !record.postInput) return record;
  const postInput = { ...record.postInput };
  for (const field of FILE_FIELDS) {
    const file = postInput[field];
    if (!isFileLike(file) || !file.size) continue;
    const name = storedFileName(record.id, field, file);
    if (!name) continue;
    try {
      await writeFile(name, file);
      postInput[field] = {
        __ktOutboxFile: name,
        name: file.name || name,
        type: file.type || (field === "video_file" ? "video/mp4" : "image/jpeg"),
        size: file.size,
      };
    } catch {
      await removeFile(name);
    }
  }
  return { ...record, postInput };
}

async function readFile(ref) {
  const { Filesystem, Directory } = await filesystem();
  const { uri } = await Filesystem.getUri({ path: `${FOLDER}/${ref.__ktOutboxFile}`, directory: Directory.Data });
  // Asked for as a byte range: the iPhone answers a plain request for a local
  // file with no status at all (see nativeVideoCompression.js).
  const response = await fetch(Capacitor.convertFileSrc(uri), { headers: { Range: "bytes=0-" } });
  if (!response.ok && response.status !== 0) throw new Error("The saved file could not be read.");
  const blob = await response.blob();
  if (!blob.size || (Number(ref.size) > 0 && blob.size !== Number(ref.size))) {
    throw new Error(`The saved file was read short (${blob.size} of ${ref.size} bytes).`);
  }
  return new File([blob], ref.name || ref.__ktOutboxFile, { type: ref.type || blob.type, lastModified: Date.now() });
}

// The post as the publisher needs it: named files read back from disk.
export async function loadRecordFiles(postInput) {
  if (!postInput) return postInput;
  let loaded = postInput;
  for (const field of FILE_FIELDS) {
    if (!isStoredFileRef(postInput[field])) continue;
    if (loaded === postInput) loaded = { ...postInput };
    loaded[field] = await readFile(postInput[field]);
  }
  return loaded;
}

async function removeFile(name) {
  try {
    const { Filesystem, Directory } = await filesystem();
    await Filesystem.deleteFile({ path: `${FOLDER}/${name}`, directory: Directory.Data });
  } catch {
    // Already gone.
  }
}

// The post is finished with (published or discarded): its files go.
export async function removeRecordFiles(recordId) {
  if (!ENABLED || !recordId) return;
  try {
    const { Filesystem, Directory } = await filesystem();
    const { files } = await Filesystem.readdir({ path: FOLDER, directory: Directory.Data });
    const prefix = `${String(recordId).replace(/[^a-zA-Z0-9_-]/g, "")}.`;
    await Promise.all((files || []).filter((item) => item.name.startsWith(prefix)).map((item) => removeFile(item.name)));
  } catch {
    // No folder yet.
  }
}

// Files whose post is no longer in the outbox (the app was closed between
// the two steps) are cleared at the next start.
export async function removeOrphanFiles(keptIds = []) {
  if (!ENABLED) return;
  try {
    const { Filesystem, Directory } = await filesystem();
    const { files } = await Filesystem.readdir({ path: FOLDER, directory: Directory.Data });
    const kept = new Set(keptIds.map((id) => String(id).replace(/[^a-zA-Z0-9_-]/g, "")));
    await Promise.all((files || []).filter((item) => !kept.has(item.name.split(".")[0])).map((item) => removeFile(item.name)));
  } catch {
    // No folder yet.
  }
}
