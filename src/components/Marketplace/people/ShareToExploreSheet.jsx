// "Share to Explore" shows the post before it goes out: the text, which can
// be changed, and the card, drawn the way Explore draws them. Share spins
// until the post is made and further taps do nothing. Before, the first tap
// posted at once with no sign that anything happened.
import { useEffect, useRef, useState } from "react";
import { Loader2, Share2 } from "lucide-react";

import { getCurrentUserProfile } from "../../../Backend/services/explore/profileService";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import TextPostCanvas, { isTextCanvasPost } from "../../Explore/shared/TextPostCanvas";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { Avatar, FieldLabel, PeopleSheet, primaryButtonClass, secondaryButtonClass, textareaClass } from "./peopleUi";
import UrMallChatCard from "./UrMallChatCard";
import { shareCardToExplore } from "./shareToExplore";

// card: { kind: "item" | "service", id, title, price?, currency?, imageUrl? }
export default function ShareToExploreSheet({ open, onClose, card, defaultText = "", onShared }) {
  useI18n();
  const [text, setText] = useState(defaultText);
  const [sharing, setSharing] = useState(false);
  const sharingRef = useRef(false);
  const [me, setMe] = useState(null);

  // Each time it opens: the suggested text, and who the post will be from.
  useEffect(() => {
    if (!open) return undefined;
    setText(defaultText);
    let alive = true;
    getCurrentUserProfile()
      .then((profile) => { if (alive) setMe(profile); })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, defaultText]);

  if (!card?.id) return null;

  // What will be posted: an empty box posts the card's title (as before).
  const body = text.trim() || String(card.title || "").trim();
  const post = { body, media_meta: { urmallCard: card } };

  async function share() {
    if (sharingRef.current) return;
    sharingRef.current = true;
    setSharing(true);
    try {
      await shareCardToExplore({ ...card, text: body });
      showToast(t("urmallPeople.share.done"), "success");
      onShared?.();
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.shareFailed")), "danger");
    } finally {
      sharingRef.current = false;
      setSharing(false);
    }
  }

  return (
    <PeopleSheet
      open={open}
      onClose={() => { if (!sharingRef.current) onClose?.(); }}
      labelledBy="urmall-share-explore-title"
      eyebrow={t("urmallPeople.share.toExplore")}
      title={t("urmallPeople.share.previewTitle")}
    >
      <p className="mt-3 text-xs font-black uppercase tracking-[0.12em] text-gray-500">{t("urmallPeople.share.preview")}</p>
      <div className="mt-2 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm" data-share-preview="">
        <div className="flex items-center gap-2.5 px-4 pb-3 pt-3.5">
          <Avatar person={{ name: me?.name || "", avatarUrl: me?.avatar_url || "" }} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-black text-slate-950">{me?.name || ""}</span>
            <span className="block text-xs font-semibold text-slate-500">{t("urmallPeople.share.previewMeta")}</span>
          </span>
        </div>
        {isTextCanvasPost(post) ? (
          <div className="pb-1 pt-1">
            <TextPostCanvas post={post} />
          </div>
        ) : (
          <p className="kuntai-break whitespace-pre-wrap px-4 pb-4 text-base font-semibold leading-7 text-slate-900">{body}</p>
        )}
        {/* Only a picture here: tapping it must not leave for UrMall. */}
        <div className="pointer-events-none px-4 pb-4" inert="true">
          <UrMallChatCard card={card} variant="post" />
        </div>
      </div>

      <label className="mt-4 block">
        <FieldLabel>{t("urmallPeople.share.yourText")}</FieldLabel>
        <textarea
          rows={3}
          maxLength={1000}
          value={text}
          disabled={sharing}
          onChange={(event) => setText(event.target.value)}
          className={textareaClass}
        />
      </label>
      <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.share.publicNote")}</p>

      {/* Pinned to the bottom: the preview is tall, and Share stays in reach. */}
      <div className="sticky bottom-0 -mx-4 mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-t border-gray-100 bg-white px-4 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-3 sm:-mx-5 sm:px-5">
        <button type="button" disabled={sharing} onClick={() => onClose?.()} className={secondaryButtonClass}>
          {t("urmallPeople.common.cancel")}
        </button>
        <button
          type="button"
          disabled={sharing}
          aria-busy={sharing}
          onClick={share}
          className={`${primaryButtonClass} ${sharing ? "disabled:!opacity-100" : ""}`}
        >
          {sharing ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Share2 size={17} />}
          {sharing ? t("urmallPeople.share.sharing") : t("urmallPeople.share.toExploreShort")}
        </button>
      </div>
    </PeopleSheet>
  );
}
