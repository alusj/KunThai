// Chat for "From people" listings and Service profiles: a person-to-person
// Explore conversation that starts with a card of the item or service, so both
// sides see what the chat is about. Opens in Explore Messages.
import { requestConversationOpen, sendExploreMessage, startExploreConversation } from "../explore/messageService";
import { getCurrentUserProfile } from "../explore/profileService";
import { requestExploreScreen } from "../notificationBannerService";
import { t } from "../../../i18n/index.js";

// card: { kind: "item" | "service", id, title, price?, currency?, imageUrl? }
// With no card and no text it only opens the chat (nothing is sent).
export async function startPeopleChat({ recipient, card = null, text = "" }) {
  const me = await getCurrentUserProfile();
  if (!me?.id) throw new Error(t("urmallPeople.errors.signIn"));
  if (!recipient?.id || recipient.id === me.id) throw new Error(t("urmallPeople.errors.ownItem"));
  const conversation = await startExploreConversation(me, {
    userId: recipient.id,
    displayName: recipient.name,
    username: recipient.username,
    avatarUrl: recipient.avatarUrl,
  });
  if (!card && !String(text || "").trim()) {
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
          kind: card?.kind === "service" ? "service" : "item",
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
