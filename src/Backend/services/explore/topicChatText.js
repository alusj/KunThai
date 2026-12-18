// Words for UrMall / Services chats (chats about one item or one service
// provider) in the reader's language: what the chat is about, and the
// "Abu sent you a message about iPhone 13" line used by banners.
import { t } from "../../../i18n/index.js";

function serviceName(key) {
  const path = `urmallPeople.serviceCategories.${key}`;
  const name = t(path);
  return name && name !== path ? name : "";
}

// The item's title, or the provider's services ("Plumbing, Painting").
export function topicTitle(conversation = {}) {
  const topic = conversation?.topic || {};
  if (conversation?.topicKind === "service") {
    const names = (topic.categories || []).map(serviceName).filter(Boolean);
    return names.join(", ") || topic.title || t("urmallPeople.inbox.yourService");
  }
  return topic.title || t("urmallPeople.inbox.yourItem");
}

// "Abu sent you a message about iPhone 13".
export function topicMessageLine(name, conversation = {}) {
  return t("urmallPeople.inbox.sentAbout", { name: name || t("urmallPeople.inbox.someone"), topic: topicTitle(conversation) });
}
