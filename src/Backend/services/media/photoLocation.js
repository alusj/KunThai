// Removes where a photo was taken (its GPS location) before it is uploaded,
// without re-encoding it: the pixels and every other detail stay exactly as
// they were, including the rotation tag phones rely on to show it upright.
//
// A photo that is resized (imageOptimization.js) is drawn on a canvas and
// keeps no details at all. This is for the photos that are not: small ones,
// ones a re-encode would make bigger, and ones that could not be decoded.
//
// - JPEG: the GPS section of the EXIF block is emptied in place, and XMP
//   blocks (which can repeat the location) are removed.
// - PNG: the same inside an eXIf chunk (checksum rewritten); XMP and raw
//   EXIF/XMP text chunks are removed.
// - WebP: the same inside its EXIF chunk; its XMP chunk is removed.
// Anything else (or a file it cannot read) is returned unchanged.

const GPS_IFD_TAG = 0x8825;
const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const XMP_HEADERS = ["http://ns.adobe.com/xap/1.0/\0", "http://ns.adobe.com/xmp/extension/\0"];

function startsWith(bytes, at, expected) {
  if (at + expected.length > bytes.length) return false;
  for (let index = 0; index < expected.length; index += 1) {
    const want = typeof expected === "string" ? expected.charCodeAt(index) : expected[index];
    if (bytes[at + index] !== want) return false;
  }
  return true;
}

/**
 * Empties the GPS section of the TIFF structure in bytes[start, end) in place.
 * Returns true when a location was found and removed.
 */
export function clearTiffLocation(bytes, start, end) {
  if (end - start < 8) return false;
  const little = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
  const big = bytes[start] === 0x4d && bytes[start + 1] === 0x4d;
  if (!little && !big) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const inside = (offset, length) => offset >= 0 && length >= 0 && start + offset + length <= end;
  const u16 = (offset) => view.getUint16(start + offset, little);
  const u32 = (offset) => view.getUint32(start + offset, little);
  if (u16(2) !== 42) return false;

  const ifd0 = u32(4);
  if (!inside(ifd0, 2)) return false;
  const count = u16(ifd0);
  let gpsIfd = -1;
  for (let entry = 0; entry < count; entry += 1) {
    const at = ifd0 + 2 + entry * 12;
    if (!inside(at, 12)) return false;
    if (u16(at) === GPS_IFD_TAG) gpsIfd = u32(at + 8);
  }
  if (gpsIfd < 0 || !inside(gpsIfd, 2)) return false;

  const gpsCount = u16(gpsIfd);
  if (!inside(gpsIfd + 2, gpsCount * 12)) return false;
  for (let entry = 0; entry < gpsCount; entry += 1) {
    const at = gpsIfd + 2 + entry * 12;
    const size = (TYPE_SIZES[u16(at + 2)] || 1) * u32(at + 4);
    // Values over 4 bytes live elsewhere in the block: clear them too.
    if (size > 4) {
      const valueAt = u32(at + 8);
      if (inside(valueAt, size)) bytes.fill(0, start + valueAt, start + valueAt + size);
    }
  }
  // No entries left, and the cleared bytes read as "no next section".
  bytes.fill(0, start + gpsIfd, start + gpsIfd + 2 + gpsCount * 12);
  return gpsCount > 0;
}

function stripJpeg(input) {
  const bytes = new Uint8Array(input);
  const drop = [];
  let changed = false;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    // Start of the image data, or its end: no more blocks to read.
    if (marker === 0xda || marker === 0xd9) break;
    if (marker >= 0xd0 && marker <= 0xd7) { at += 2; continue; }
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2 || at + 2 + length > bytes.length) break;
    const data = at + 4;
    const end = at + 2 + length;
    if (marker === 0xe1) {
      if (startsWith(bytes, data, EXIF_HEADER)) {
        if (clearTiffLocation(bytes, data + EXIF_HEADER.length, end)) changed = true;
      } else if (XMP_HEADERS.some((header) => startsWith(bytes, data, header))) {
        drop.push([at, end]);
      }
    }
    at = end;
  }
  if (!drop.length) return { bytes, changed };
  return { bytes: without(bytes, drop), changed: true };
}

function without(bytes, ranges) {
  const removed = ranges.reduce((sum, [from, to]) => sum + (to - from), 0);
  const out = new Uint8Array(bytes.length - removed);
  let read = 0;
  let write = 0;
  for (const [from, to] of ranges) {
    out.set(bytes.subarray(read, from), write);
    write += from - read;
    read = to;
  }
  out.set(bytes.subarray(read), write);
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes, from = 0, to = bytes.length) {
  let crc = 0xffffffff;
  for (let index = from; index < to; index += 1) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngTextKeyword(bytes, data, end) {
  let stop = data;
  while (stop < end && stop - data < 80 && bytes[stop] !== 0) stop += 1;
  return String.fromCharCode(...bytes.subarray(data, stop));
}

function stripPng(input) {
  const bytes = new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const drop = [];
  let changed = false;
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = at + 8;
    const end = data + length + 4;
    if (end > bytes.length) break;
    if (type === "eXIf") {
      const tiff = startsWith(bytes, data, EXIF_HEADER) ? data + EXIF_HEADER.length : data;
      if (clearTiffLocation(bytes, tiff, data + length)) {
        view.setUint32(data + length, crc32(bytes, at + 4, data + length));
        changed = true;
      }
    } else if (type === "iTXt" || type === "tEXt" || type === "zTXt") {
      const keyword = pngTextKeyword(bytes, data, data + length);
      if (keyword === "XML:com.adobe.xmp" || /^Raw profile type (exif|xmp|APP1)$/i.test(keyword)) drop.push([at, end]);
    }
    if (type === "IEND") break;
    at = end;
  }
  if (!drop.length) return { bytes, changed };
  return { bytes: without(bytes, drop), changed: true };
}

function stripWebp(input) {
  const bytes = new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const drop = [];
  let changed = false;
  let vp8xFlags = -1;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(at, at + 4));
    const length = view.getUint32(at + 4, true);
    const data = at + 8;
    const end = data + length + (length % 2);
    if (data + length > bytes.length) break;
    if (type === "VP8X") vp8xFlags = data;
    if (type === "EXIF") {
      const tiff = startsWith(bytes, data, EXIF_HEADER) ? data + EXIF_HEADER.length : data;
      if (clearTiffLocation(bytes, tiff, data + length)) changed = true;
    } else if (type === "XMP ") {
      drop.push([at, Math.min(end, bytes.length)]);
    }
    at = end;
  }
  if (!drop.length) return { bytes, changed };
  const out = without(bytes, drop);
  const outView = new DataView(out.buffer);
  outView.setUint32(4, out.length - 8, true);
  // The XMP chunk sat after VP8X, so the flags byte has not moved.
  if (vp8xFlags >= 0) out[vp8xFlags] &= ~0x04;
  return { bytes: out, changed: true };
}

/**
 * Location-free copy of a photo's bytes: { bytes, changed }. `changed` is
 * false (and `bytes` the same content) when there was nothing to remove.
 */
export function stripLocationFromBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpeg(bytes.slice());
    if (startsWith(bytes, 0, PNG_SIGNATURE)) return stripPng(bytes.slice());
    if (startsWith(bytes, 0, "RIFF") && startsWith(bytes, 8, "WEBP")) return stripWebp(bytes.slice());
  } catch {
    // Unreadable structure: leave the photo as it is.
  }
  return { bytes, changed: false };
}

/** The photo without its location, or the same file when it had none. */
export async function stripPhotoLocation(file) {
  if (!file || typeof file.arrayBuffer !== "function") return file;
  if (!/^image\/(jpeg|jpg|pjpeg|png|webp)$/i.test(String(file.type || ""))) return file;
  try {
    const { bytes, changed } = stripLocationFromBytes(new Uint8Array(await file.arrayBuffer()));
    if (!changed) return file;
    return new File([bytes], file.name || "photo", { type: file.type, lastModified: file.lastModified || Date.now() });
  } catch {
    return file;
  }
}
