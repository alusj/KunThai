import assert from "node:assert/strict";
import test from "node:test";

import { deleteObjects, presignUpload, presignUrl, r2Config, signHeaders, uriEncode } from "./r2.js";

// AWS's own Signature V4 examples (S3 docs, "Authenticating Requests").
const AWS = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  region: "us-east-1",
  now: Date.UTC(2013, 4, 24),
};

test("presigned URL matches AWS's published example", () => {
  const url = presignUrl({
    ...AWS,
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    headers: { host: "examplebucket.s3.amazonaws.com" },
    expires: 86400,
  });
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404(&|$)/);
  assert.match(url, /X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request/);
});

test("header-signed request matches AWS's published example", () => {
  const headers = signHeaders({
    ...AWS,
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    headers: { range: "bytes=0-9" },
  });
  assert.match(headers.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
});

test("R2 stays off unless switched on and fully set up", () => {
  const full = {
    MEDIA_STORAGE_PROVIDER: "r2",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "id",
    R2_SECRET_ACCESS_KEY: "secret",
    MEDIA_PUBLIC_BASE_URL: "https://media.kunthai.app/",
  };
  assert.equal(r2Config({}), null);
  assert.equal(r2Config({ ...full, MEDIA_STORAGE_PROVIDER: "supabase" }), null);
  assert.equal(r2Config({ ...full, R2_SECRET_ACCESS_KEY: "" }), null);
  assert.equal(r2Config({ ...full, MEDIA_PUBLIC_BASE_URL: "http://media.kunthai.app" }), null);
  const config = r2Config(full);
  assert.equal(config.bucket, "kunthai-public-media");
  assert.equal(config.publicBase, "https://media.kunthai.app");
  assert.equal(config.endpoint, "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com");
});

test("an upload link signs the size, type and cache header", () => {
  const config = r2Config({
    MEDIA_STORAGE_PROVIDER: "r2",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "id",
    R2_SECRET_ACCESS_KEY: "secret",
    MEDIA_PUBLIC_BASE_URL: "https://media.kunthai.app",
  });
  const link = presignUpload(config, "explore-media/u1/video 1.mp4", { contentType: "video/mp4", size: 1234, now: AWS.now });
  assert.equal(link.method, "PUT");
  assert.match(link.uploadUrl, /^https:\/\/0123456789abcdef0123456789abcdef\.r2\.cloudflarestorage\.com\/kunthai-public-media\/explore-media\/u1\/video%201\.mp4\?/);
  assert.match(link.uploadUrl, /X-Amz-SignedHeaders=cache-control%3Bcontent-length%3Bcontent-type%3Bhost/);
  assert.match(link.uploadUrl, /X-Amz-Expires=900/);
  assert.deepEqual(Object.keys(link.headers), ["Content-Type", "Cache-Control"]);
});

test("delete treats a missing file as deleted and reports failures", async () => {
  const config = r2Config({
    MEDIA_STORAGE_PROVIDER: "r2",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: "id",
    R2_SECRET_ACCESS_KEY: "secret",
    MEDIA_PUBLIC_BASE_URL: "https://media.kunthai.app",
  });
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push([init.method, url, Boolean(init.headers.authorization)]);
    return { ok: url.endsWith("a.jpg"), status: url.endsWith("b.jpg") ? 404 : url.endsWith("a.jpg") ? 204 : 500 };
  };
  const result = await deleteObjects(config, ["explore-media/u1/a.jpg", "explore-media/u1/b.jpg", "explore-media/u1/c.jpg"], { fetchImpl });
  assert.deepEqual(result, { deleted: 2, failed: ["explore-media/u1/c.jpg"] });
  assert.ok(seen.every(([method, , signed]) => method === "DELETE" && signed));
});

test("uriEncode follows S3's rules", () => {
  assert.equal(uriEncode("a b/c(1)*!", true), "a%20b/c%281%29%2A%21");
  assert.equal(uriEncode("a/b"), "a%2Fb");
});
