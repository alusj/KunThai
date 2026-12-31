import { createHash, timingSafeEqual } from "node:crypto";

// Constant-time comparison of a presented secret with the expected one, so the
// time a wrong guess takes says nothing about how close it was.
export function secretMatches(presented, expected) {
  if (!expected) return false;
  const a = createHash("sha256").update(String(presented || "")).digest();
  const b = createHash("sha256").update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

/** True when the Authorization header is exactly "Bearer <secret>". */
export function bearerMatches(authorization, secret) {
  if (!secret) return false;
  return secretMatches(String(authorization || ""), `Bearer ${secret}`);
}
