import { Repeat2 } from "lucide-react";

import { formatRelativeTime, recordExploreAdvertEvent } from "../../../../../Backend/services/exploreService";
import { useI18n } from "../../../../../i18n";
import AdvertMetaActions from "../../../shared/AdvertMetaActions";
import Avatar from "../../../shared/Avatar";
import IdentityHeader from "../../../shared/verification/IdentityHeader";
import KaiBadge from "../../../../ai/KaiBadge";
import { isKaiAssisted } from "../../../../../Backend/services/ai/kaiLabel";
import ExpandablePostText from "../../../shared/ExpandablePostText";
import { getAdvertMeta, getAdvertPhoneHref, getPostTitle, isAdvertPost, normalizeAdvertUrl } from "../../../shared/advertUtils";
import { t as i18nText } from "../../../../../i18n/index";

// Read more opens at most four lines (22px / 20px captions) and the rest
// scrolls inside the caption, so the video stays visible.
const EXPANDED_CAPTION = "max-h-[88px] overflow-y-auto overscroll-contain pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const EXPANDED_CAPTION_ADVERT = "max-h-20 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

export default function SwipCaption({ categoryLabel, contextLabel, post, onViewProfile }) {
  const { t } = useI18n();
  const advertPost = isAdvertPost(post);
  const advert = getAdvertMeta(post) || {};
  const postTitle = getPostTitle(post);
  const sharedFrom = post.swipRepost || post.media_meta?.repost || null;
  // Same main action as the UrFeed advert card: the website, or the phone
  // when the advertiser chose "Call or message".
  const advertUrl = normalizeAdvertUrl(advert.link);
  const advertPhoneHref = getAdvertPhoneHref(advert.phone);
  const actionHref = advert.ctaLabel === "Call or message" && advertPhoneHref ? advertPhoneHref : advertUrl;
  const opensWebsite = Boolean(advertUrl && actionHref === advertUrl);

  function openProfile(event) {
    event.preventDefault();
    event.stopPropagation();
    onViewProfile?.();
  }

  // The text sits straight on the video: no fade or shadow behind it, which
  // made the bottom of every clip look dark. Lines stay close together so the
  // text covers as little of the clip as possible.
  return (
    <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-[calc(var(--kt-safe-area-bottom)+2.25rem)] text-white sm:px-5">
      <div className="min-w-0 max-w-[calc(100%-72px)] space-y-1.5">
        {sharedFrom ? (
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-emerald-400/25 text-emerald-200">
              <Repeat2 size={15} />
            </span>
            <span className="min-w-0">
              <span className="block text-[10px] font-black uppercase tracking-[0.16em] text-emerald-200">{t("swip.sharedSwip")}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-black text-white/90">
                <Avatar name={sharedFrom.authorName} src={sharedFrom.authorAvatarUrl} size="xs" />
                <span className="truncate">
                  {t("swip.originalBy", { name: sharedFrom.authorName || t("swip.creatorFallback") })}
                  {sharedFrom.authorUsername ? ` (@${sharedFrom.authorUsername})` : ""}
                </span>
              </span>
            </span>
          </div>
        ) : null}
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={openProfile} className="kt-pressable flex min-w-0 items-center gap-2 rounded-2xl text-left">
            <Avatar name={post.author_name} src={post.author_avatar_url} size="sm" />
            <IdentityHeader
              variant="swip"
              userId={post.space_id ? "" : post.user_id}
              name={post.author_name || t("feed.profileFallback")}
              username={post.author_username || i18nText("ui.literals.k12dea96fec20")}
              meta={formatRelativeTime(post.created_at)}
            />
          </button>
          {isKaiAssisted(post) ? <KaiBadge kind="post" tone="dark" /> : null}
        </div>

        {advertPost ? (
          <div className="space-y-1.5">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-300">{t("swip.sponsored")}</p>
            <h3 className="kuntai-break text-lg font-black leading-[22px] text-white">
              {advert.title || t("explore.advertisement")}
            </h3>
            {post.body ? (
              <ExpandablePostText
                text={post.body}
                className="text-sm font-bold leading-5"
                textClassName="text-white/90"
                controlClassName="text-amber-300"
                expandedClassName={EXPANDED_CAPTION_ADVERT}
              />
            ) : null}
            <AdvertMetaActions post={post} advert={advert} dark />
            {actionHref ? (
              <a
                href={actionHref}
                target={opensWebsite ? "_blank" : undefined}
                rel={opensWebsite ? "noreferrer" : undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  recordExploreAdvertEvent(post, "click", { surface: "swip" }).catch(() => false);
                }}
                onPointerDown={(event) => event.stopPropagation()}
                className="kt-pressable flex h-11 w-full items-center justify-center rounded-2xl border border-white/40 px-4 text-sm font-black text-white transition hover:bg-white/10"
              >
                {advert.ctaLabel || t("explore.learnMore")}
              </a>
            ) : null}
          </div>
        ) : (
          <>
            {postTitle ? <h3 className="kuntai-break text-lg font-black leading-[22px] text-white">{postTitle}</h3> : null}
            {post.body ? (
              <ExpandablePostText
                text={post.body}
                className="text-base font-bold leading-[22px]"
                textClassName="text-white/95"
                controlClassName="text-sky-300"
                expandedClassName={EXPANDED_CAPTION}
              />
            ) : null}

            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-full border border-white/40 px-2.5 py-0.5 text-xs font-black">{contextLabel || i18nText("ui.literals.k7fcd8d44c6f2")}</span>
              {categoryLabel ? (
                <span className="rounded-full border border-white/40 px-2.5 py-0.5 text-xs font-black">{categoryLabel}</span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
