// Chat for "From people" listings and Service profiles. A chat about an item
// or a provider (card) is its own UrMall / Services chat in Explore Messages:
// one per buyer and item, apart from any personal chat with that person. It
// starts with a card of the item or service so both sides see what it is about.
import {
  prefetchConversationMessages,
  requestConversationOpen,
  sendExploreMessage,
  startExploreConversation,
  startUrMallTopicConversation,
} from "../explore/messageService";
import { getCurrentUserProfile } from "../explore/profileService";
import supabase from "../../lib/supabaseClient";
import { requestExploreScreen } from "../notificationBannerService";
import { t } from "../../../i18n/index.js";

function chatError(error) {
  const text = String(error?.message || "");
  if (text.includes("KT_TOPIC_OWN")) return new Error(t("urmallPeople.errors.ownItem"));
  if (text.includes("KT_TOPIC_CLOSED") || text.includes("KT_TOPIC_MISSING")) return new Error(t("urmallPeople.errors.topicClosed"));
  if (text.includes("KT_PEOPLE_ACCOUNT_BLOCKED")) return new Error(t("urmallPeople.errors.blocked"));
  return error;
}

// card: { kind: "item" | "service", id, title, price?, currency?, imageUrl? }
// With no text it only opens the chat (nothing is sent). withUserId: the
// buyer or customer, when the seller / provider opens the chat (from a job).
// With no card it opens the personal chat with the recipient.
//
// The chat opens as soon as it exists; the message goes out from inside it
// (it shows at once, before the network finishes). Before, the screen waited
// for the profile, the chat, both profiles and the send, one after another:
// seconds with nothing happening, so people tapped again.
// introOnly: text is only a greeting ("Hi, I'm interested in…"), sent when
// the chat is still empty. Tapping Message again just opens the chat.
// onSendError: the message could not be sent (the chat is already open).
export async function startPeopleChat({ recipient, card = null, text = "", withUserId = "", introOnly = false, onSendError } = {}) {
  const myId = await signedInUserId();
  if (!myId) throw new Error(t("urmallPeople.errors.signIn"));
  if (!recipient?.id || recipient.id === myId) throw new Error(t("urmallPeople.errors.ownItem"));
  const kind = card?.kind === "service" ? "service" : "item";
  // Who I am, for the message: read alongside the chat, not before it.
  const mePromise = getCurrentUserProfile().catch(() => null);
  let conversation;
  if (card?.id) {
    conversation = await startUrMallTopicConversation({ id: myId }, {
      kind,
      id: String(card.id),
      withUserId,
      otherUserId: recipient.id,
      owner: { name: recipient.name, username: recipient.username, avatarUrl: recipient.avatarUrl },
    }).catch((error) => { throw chatError(error); });
  } else {
    const me = await mePromise;
    if (!me?.id) throw new Error(t("urmallPeople.errors.signIn"));
    conversation = await startExploreConversation(me, {
      userId: recipient.id,
      displayName: recipient.name,
      username: recipient.username,
      avatarUrl: recipient.avatarUrl,
    });
  }

  const prefetch = prefetchConversationMessages(conversation.id);
  requestConversationOpen(conversation.id, prefetch);
  requestExploreScreen("Messages");

  const body = String(text || "").trim();
  if (body) {
    sendIntoOpenChat({ conversation, prefetch, mePromise, recipient, card, kind, body, introOnly })
      .catch((error) => onSendError?.(error));
  }
  return conversation;
}

async function signedInUserId() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id || "";
  } catch {
    return "";
  }
}

// No message in the chat yet (when its first page could not be read). Unsure
// counts as not empty: a greeting twice is worse than none.
async function chatIsEmpty(conversationId) {
  const { count, error } = await supabase
    .from("explore_messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId);
  return !error && count === 0;
}

async function sendIntoOpenChat({ conversation, prefetch, mePromise, recipient, card, kind, body, introOnly }) {
  // The chat on screen shows its messages first; the new one lands after
  // them, never under a page that is still loading.
  const loaded = await prefetch?.promise?.catch(() => null);
  if (introOnly) {
    const messages = loaded?.page?.messages;
    const empty = Array.isArray(messages) ? messages.length === 0 : await chatIsEmpty(conversation.id);
    if (!empty) return;
  }
  const me = await mePromise;
  if (!me?.id) throw new Error(t("urmallPeople.errors.signIn"));
  await sendExploreMessage(
    conversation.id,
    me,
    {
      body,
      metadata: {
        urmallCard: card ? {
          kind,
          id: String(card?.id || ""),
          title: String(card?.title || "").slice(0, 80),
          price: card?.price == null ? null : Number(card.price),
          currency: card?.currency || "",
          imageUrl: card?.imageUrl || "",
        } : undefined,
      },
    },
    { deliverTo: [recipient.id] },
  );
}
