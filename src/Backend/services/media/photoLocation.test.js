import test from "node:test";
import assert from "node:assert/strict";
import { crc32, stripLocationFromBytes, stripPhotoLocation } from "./photoLocation.js";

const ascii = (text) => Array.from(text, (char) => char.charCodeAt(0));
const text = (bytes) => String.fromCharCode(...bytes);

// A TIFF/EXIF block like a phone writes: rotation tag + a GPS section with
// latitude 51° 30' 26" N and longitude 0° 7' 39" W.
function tiff({ little = true, withGps = true } = {}) {
  const bytes = new Uint8Array(128);
  const view = new DataView(bytes.buffer);
  bytes.set(little ? ascii("II") : ascii("MM"), 0);
  view.setUint16(2, 42, little);
  view.setUint32(4, 8, little);
  const entries = withGps ? 2 : 1;
  view.setUint16(8, entries, little);
  // Orientation = 6 (rotate 90°)
  view.setUint16(10, 0x0112, little);
  view.setUint16(12, 3, little);
  view.setUint32(14, 1, little);
  view.setUint16(18, 6, little);
  if (withGps) {
    view.setUint16(22, 0x8825, little);
    view.setUint16(24, 4, little);
    view.setUint32(26, 1, little);
    view.setUint32(30, 38, little);
  }
  if (!withGps) return bytes;
  view.setUint16(38, 3, little);
  // GPSLatitudeRef "N"
  view.setUint16(40, 1, little);
  view.setUint16(42, 2, little);
  view.setUint32(44, 2, little);
  bytes.set(ascii("N\0"), 48);
  // GPSLatitude (3 rationals at 80)
  view.setUint16(52, 2, little);
  view.setUint16(54, 5, little);
  view.setUint32(56, 3, little);
  view.setUint32(60, 80, little);
  // GPSLongitude (3 rationals at 104)
  view.setUint16(64, 4, little);
  view.setUint16(66, 5, little);
  view.setUint32(68, 3, little);
  view.setUint32(72, 104, little);
  [51, 1, 30, 1, 26, 1].forEach((value, index) => view.setUint32(80 + index * 4, value, little));
  [0, 1, 7, 1, 39, 1].forEach((value, index) => view.setUint32(104 + index * 4, value, little));
  return bytes;
}

function readTiff(bytes, start, little) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const orientation = view.getUint16(start + 18, little);
  const gpsCount = view.getUint16(start + 38, little);
  const latitude = Array.from({ length: 6 }, (_, index) => view.getUint32(start + 80 + index * 4, little));
  return { orientation, gpsCount, latitude, ref: bytes[start + 48] };
}

function segment(marker, payload) {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

// SOI, APP1 marker and length, "Exif\0\0".
const TIFF_IN_JPEG = 2 + 2 + 2 + 6;
const XMP = [...ascii("http://ns.adobe.com/xap/1.0/\0"), ...ascii('<x:xmpmeta exif:GPSLatitude="51,30.4N"/>')];
const IMAGE_DATA = [0xff, 0xda, 0, 4, 1, 2, 0x11, 0x22, 0x33, 0xff, 0x00, 0x44, 0xff, 0xd9];

function jpeg({ little = true, withGps = true, withXmp = true } = {}) {
  return new Uint8Array([
    0xff, 0xd8,
    ...segment(0xe1, [...ascii("Exif\0\0"), ...tiff({ little, withGps })]),
    ...(withXmp ? segment(0xe1, XMP) : []),
    ...segment(0xdb, [0, 1, 2, 3]),
    ...IMAGE_DATA,
  ]);
}

test("a JPEG loses its location and XMP, and keeps its rotation and pixels", () => {
  for (const little of [true, false]) {
    const original = jpeg({ little });
    const { bytes, changed } = stripLocationFromBytes(original);
    assert.equal(changed, true);
    assert.equal(bytes.length, original.length - (XMP.length + 4));
    assert.ok(!text(bytes).includes("xmpmeta"));
    const info = readTiff(bytes, TIFF_IN_JPEG, little);
    assert.equal(info.orientation, 6);
    assert.equal(info.gpsCount, 0);
    assert.deepEqual(info.latitude, [0, 0, 0, 0, 0, 0]);
    assert.equal(info.ref, 0);
    assert.deepEqual(Array.from(bytes.subarray(bytes.length - IMAGE_DATA.length)), IMAGE_DATA);
    // The original is not touched.
    assert.equal(readTiff(original, TIFF_IN_JPEG, little).gpsCount, 3);
  }
});

test("a JPEG without a location comes back unchanged", () => {
  const original = jpeg({ withGps: false, withXmp: false });
  const { bytes, changed } = stripLocationFromBytes(original);
  assert.equal(changed, false);
  assert.deepEqual(Array.from(bytes), Array.from(original));
});

test("broken or unknown files are left alone", () => {
  const broken = jpeg();
  // GPS section pointing far outside the block.
  new DataView(broken.buffer).setUint32(TIFF_IN_JPEG + 30, 9_999, true);
  assert.doesNotThrow(() => stripLocationFromBytes(broken));
  assert.equal(stripLocationFromBytes(new Uint8Array([1, 2, 3])).changed, false);
  assert.equal(stripLocationFromBytes(new Uint8Array([0xff, 0xd8, 0xff])).changed, false);
});

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(ascii(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return Array.from(out);
}

test("a PNG loses the location in its eXIf chunk (valid checksum) and its XMP chunk", () => {
  const original = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...pngChunk("IHDR", new Uint8Array(13)),
    ...pngChunk("eXIf", tiff()),
    ...pngChunk("iTXt", new Uint8Array([...ascii("XML:com.adobe.xmp\0\0\0\0\0"), ...ascii("<x:xmpmeta/>")])),
    ...pngChunk("IDAT", new Uint8Array([7, 7, 7])),
    ...pngChunk("IEND", new Uint8Array(0)),
  ]);
  const { bytes, changed } = stripLocationFromBytes(original);
  assert.equal(changed, true);
  assert.ok(!text(bytes).includes("xmpmeta"));
  const exifAt = 8 + 25;
  const view = new DataView(bytes.buffer);
  assert.equal(text(bytes.subarray(exifAt + 4, exifAt + 8)), "eXIf");
  const length = view.getUint32(exifAt);
  assert.equal(view.getUint32(exifAt + 8 + length), crc32(bytes, exifAt + 4, exifAt + 8 + length));
  assert.equal(readTiff(bytes, exifAt + 8, true).gpsCount, 0);
  assert.equal(readTiff(bytes, exifAt + 8, true).orientation, 6);
  assert.ok(text(bytes).includes("IDAT") && text(bytes).endsWith("IEND" + text(bytes.subarray(bytes.length - 4))));
});

function riffChunk(type, data) {
  const out = new Uint8Array(8 + data.length + (data.length % 2));
  out.set(ascii(type), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return Array.from(out);
}

test("a WebP loses the location in its EXIF chunk and its XMP chunk, with sizes and flags fixed", () => {
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x08 | 0x04; // EXIF + XMP present
  const body = [
    ...ascii("WEBP"),
    ...riffChunk("VP8X", vp8x),
    ...riffChunk("VP8L", new Uint8Array([1, 2, 3, 4, 5])),
    ...riffChunk("EXIF", tiff()),
    ...riffChunk("XMP ", new Uint8Array(ascii("<x:xmpmeta/>"))),
  ];
  const original = new Uint8Array([...ascii("RIFF"), 0, 0, 0, 0, ...body]);
  new DataView(original.buffer).setUint32(4, body.length, true);
  const { bytes, changed } = stripLocationFromBytes(original);
  assert.equal(changed, true);
  assert.ok(!text(bytes).includes("xmpmeta"));
  assert.equal(new DataView(bytes.buffer).getUint32(4, true), bytes.length - 8);
  assert.equal(bytes[20], 0x08);
  const exifAt = text(bytes).indexOf("EXIF");
  assert.equal(readTiff(bytes, exifAt + 8, true).gpsCount, 0);
});

test("stripPhotoLocation returns a new file only when something was removed", async () => {
  const withLocation = new File([jpeg()], "trip.jpg", { type: "image/jpeg" });
  const cleaned = await stripPhotoLocation(withLocation);
  assert.notEqual(cleaned, withLocation);
  assert.equal(cleaned.name, "trip.jpg");
  assert.equal(cleaned.type, "image/jpeg");
  assert.equal(readTiff(new Uint8Array(await cleaned.arrayBuffer()), TIFF_IN_JPEG, true).gpsCount, 0);

  const clean = new File([jpeg({ withGps: false, withXmp: false })], "a.jpg", { type: "image/jpeg" });
  assert.equal(await stripPhotoLocation(clean), clean);
  const pdf = new File([jpeg()], "a.pdf", { type: "application/pdf" });
  assert.equal(await stripPhotoLocation(pdf), pdf);
});
