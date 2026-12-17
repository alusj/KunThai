// "Share to Explore": a normal Explore post carrying a card that opens the
// item or Service profile in UrMall (rendered by FeedPost via UrMallChatCard).
import { createExplorePost } from "../../../Backend/services/explore/postService";

export async function shareCardToExplore({ kind = "item", id, title, price = null, currency = "", imageUrl = "", text = "" }) {
  return createExplorePost({
    body: String(text || title || "").trim(),
    post_type: "post",
    post_privacy: "public",
    media_meta: {
      urmallCard: {
        kind: kind === "service" ? "service" : "item",
        id: String(id || ""),
        title: String(title || "").slice(0, 80),
        price: price == null ? null : Number(price),
        currency,
        imageUrl,
      },
    },
  });
}
