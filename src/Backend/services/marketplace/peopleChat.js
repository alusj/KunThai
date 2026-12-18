// Chat for "From people" listings and Service profiles. A chat about an item
// or a provider (card) is its own UrMall / Services chat in Explore Messages:
// one per buyer and item, apart from any personal chat with that person. It
// starts with a card of the item or service so both sides see what it is about.
import {
  requestConversationOpen,
  sendExploreMessage,
  startExploreConversation,
  startUrMallTopicConversation,
} from "../explore/messageService";
import { getCurrentUserProfile } from "../explore/profileService";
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
export async function startPeopleChat({ recipient, card = null, text = "", withUserId = "" }) {
  const me = await getCurrentUserProfile();
  if (!me?.id) throw new Error(t("urmallPeople.errors.signIn"));
  if (!recipient?.id || recipient.id === me.id) throw new Error(t("urmallPeople.errors.ownItem"));
  const kind = card?.kind === "service" ? "service" : "item";
  const conversation = card?.id
    ? await startUrMallTopicConversation(me, {
      kind,
      id: String(card.id),
      withUserId,
      owner: { name: recipient.name, username: recipient.username, avatarUrl: recipient.avatarUrl },
    }).catch((error) => { throw chatError(error); })
    : await startExploreConversation(me, {
      userId: recipient.id,
      displayName: recipient.name,
      username: recipient.username,
      avatarUrl: recipient.avatarUrl,
    });
  if (!String(text || "").trim()) {
    requestConversationOpen(conversation.id);
    requestExploreScreen("Messages");
    return conversation;
  }
  await sendExploreMessage(
    conversation.id,
    me,
    {
      body: String(text || "").trim() || t("urmallPeople.chat.defaultItem", { title: card?.title || "" }),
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
  requestConversationOpen(conversation.id);
  requestExploreScreen("Messages");
  return conversation;
}
