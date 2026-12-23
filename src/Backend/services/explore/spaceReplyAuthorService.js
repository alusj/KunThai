import supabase from "../../lib/supabaseClient";
import { managedSpaceIds } from "./spaceReplyAuthorModel";

// The Spaces the signed-in person owns or administers. Explore keeps it up to
// date; the "who wrote this" button shows only on those Spaces' replies. The
// database checks again before it answers.
const listeners = new Set();
let managed = new Set();

export function setManagedSpaces(spaces = []) {
  const next = managedSpaceIds(spaces);
  if (next.size === managed.size && [...next].every((id) => managed.has(id))) return;
  managed = next;
  listeners.forEach((listener) => listener());
}

export function subscribeManagedSpaces(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function managesSpace(spaceId) {
  return Boolean(spaceId) && managed.has(spaceId);
}

/** Who wrote a Space's reply: kind is "message" or "comment". Null when this person may not know. */
export async function fetchSpaceReplyAuthor(kind, id) {
  const { data, error } = await supabase.rpc("explore_space_reply_author", { p_kind: kind, p_id: id });
  if (error) throw error;
  return data || null;
}
