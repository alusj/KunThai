// "Share to Explore": a normal Explore post carrying a card that opens the
// item or Service profile in UrMall (rendered by FeedPost via UrMallChatCard).
import { createExplorePost } from "../../../Backend/services/explore/postService";

// imageUrls: up to 4 photos (work photos of a service, an item's photos),
// shown as a row in the card; an Explore post itself holds only one picture.
export async function shareCardToExplore({ kind = "item", id, title, price = null, currency = "", imageUrl = "", imageUrls = [], text = "" }) {
  const photos = (Array.isArray(imageUrls) ? imageUrls : [])
    .filter((url) => typeof url === "string" && /^https:\/\//.test(url))
    .slice(0, 4);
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
        imageUrl: imageUrl || photos[0] || "",
        ...(photos.length > 1 ? { imageUrls: photos } : {}),
      },
    },
  });
}
