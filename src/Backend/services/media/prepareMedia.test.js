import test from "node:test";
import assert from "node:assert/strict";
import { MEDIA_PROFILES, mediaProfile, videoSettings } from "./mediaProfiles.js";
import { MediaTooLargeError, prepareMedia } from "./prepareMedia.js";
import { optimizeImageFile } from "../marketplace/imageOptimization.js";

// A JPEG whose EXIF block holds a GPS section (latitude 51/1).
function jpegWithLocation(padBytes = 0) {
  const tiff = new Uint8Array(80);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49], 0);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, 0x8825, true);
  view.setUint16(12, 4, true);
  view.setUint32(14, 1, true);
  view.setUint32(18, 26, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 2, true);
  view.setUint16(30, 5, true);
  view.setUint32(32, 1, true);
  view.setUint32(36, 48, true);
  view.setUint32(48, 51, true);
  view.setUint32(52, 1, true);
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const length = exif.length + 2;
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe1, length >> 8, length & 0xff, ...exif,
    // A comment block padding the file to the wanted size.
    ...(padBytes ? [0xff, 0xfe, 0xff, 0xff, ...new Uint8Array(0xfffd)] : []),
    0xff, 0xda, 0, 2, ...new Uint8Array(Math.max(0, padBytes - 0x10000)), 0xff, 0xd9,
  ]);
}

async function gpsCount(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return new DataView(bytes.buffer).getUint16(12 + 26, true);
}

test("every gateway in the plan has its settings; documents keep the most detail", () => {
  assert.deepEqual(videoSettings("post"), { maxShortSide: 720, bitrate: 1_500_000 });
  assert.deepEqual(videoSettings("product"), { maxShortSide: 720, bitrate: 1_200_000 });
  assert.equal(MEDIA_PROFILES.post.image.maxSide, 1080);
  assert.equal(MEDIA_PROFILES.product.image.maxSide, 1600);
  assert.equal(MEDIA_PROFILES.avatar.image.maxSide, 512);
  assert.equal(MEDIA_PROFILES.cover.image.maxSide, 1280);
  assert.equal(MEDIA_PROFILES.transport.maxBytes, 10 * 1024 * 1024);
  const documentSettings = MEDIA_PROFILES.document.image;
  for (const [name, profile] of Object.entries(MEDIA_PROFILES)) {
    if (name === "document") continue;
    assert.ok(profile.image.maxSide <= documentSettings.maxSide, name);
    assert.ok(profile.image.quality <= documentSettings.quality, name);
  }
  // Unknown names and places without video fall back to the old settings.
  assert.equal(mediaProfile("nope"), MEDIA_PROFILES.default);
  assert.deepEqual(videoSettings("transport"), MEDIA_PROFILES.default.video);
});

test("a small photo keeps its pixels but loses its location", async () => {
  const photo = new File([jpegWithLocation()], "shop.jpg", { type: "image/jpeg" });
  assert.equal(await gpsCount(photo), 1);
  const ready = await prepareMedia(photo, "transport");
  assert.equal(ready.name, "shop.jpg");
  assert.equal(ready.size, photo.size);
  assert.equal(await gpsCount(ready), 0);
  // Prepared once: a second pass hands the same file back.
  assert.equal(await optimizeImageFile(ready, "transport"), ready);
});

test("a photo that cannot be re-encoded here still loses its location", async () => {
  // Over the skip size, and no canvas in this test: the original is kept.
  const photo = new File([jpegWithLocation(400 * 1024)], "big.jpg", { type: "image/jpeg" });
  const ready = await prepareMedia(photo, "post");
  assert.equal(await gpsCount(ready), 0);
});

test("PDFs pass untouched; videos stay as picked outside the app", async () => {
  const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "licence.pdf", { type: "application/pdf" });
  assert.equal(await prepareMedia(pdf, "document"), pdf);
  const video = new File([new Uint8Array(16)], "clip.mp4", { type: "video/mp4" });
  assert.equal(await prepareMedia(video, "post"), video);
  assert.equal(await prepareMedia(null, "post"), null);
});

test("a file still over the place's limit is refused with a clear message", async () => {
  const heavy = new File([new Uint8Array(11 * 1024 * 1024)], "scan.pdf", { type: "application/pdf" });
  await assert.rejects(prepareMedia(heavy, "transport"), (error) => {
    assert.ok(error instanceof MediaTooLargeError);
    assert.equal(error.code, "MEDIA_TOO_LARGE");
    assert.match(error.message, /up to 10 MB/);
    return true;
  });
  // The same file fits a 20 MB document bucket.
  assert.equal(await prepareMedia(heavy, "document"), heavy);
});
