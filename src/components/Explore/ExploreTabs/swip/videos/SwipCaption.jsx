import { HiOutlineCheckBadge } from "react-icons/hi2";
import { Repeat2 } from "lucide-react";

import { formatRelativeTime, recordExploreAdvertEvent } from "../../../../../Backend/services/exploreService";
import { useI18n } from "../../../../../i18n";
import AdvertMetaActions from "../../../shared/AdvertMetaActions";
import Avatar from "../../../shared/Avatar";
import KaiBadge from "../../../../ai/KaiBadge";
import { isKaiAssisted } from "../../../../../Backend/services/ai/kaiLabel";
import ExpandablePostText from "../../../shared/ExpandablePostText";
import { getAdvertMeta, getAdvertPhoneHref, getPostTitle, isAdvertPost, normalizeAdvertUrl } from "../../../shared/advertUtils";
import { t as i18nText } from "../../../../../i18n/index";

// Read more opens at most four lines (leading-7 / leading-6 captions) and the
// rest scrolls inside the caption, so the video stays visible.
const EXPANDED_CAPTION = "max-h-28 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const EXPANDED_CAPTION_ADVERT = "max-h-24 overflow-y-auto overscroll-contain pr-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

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

  return (
    <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-slate-950 via-slate-950/55 to-transparent px-4 pb-[calc(var(--kt-safe-area-bottom)+2.75rem)] pt-24 text-white sm:px-5">
      <div className="min-w-0 max-w-[calc(100%-72px)] space-y-3">
        {sharedFrom ? (
          <div className="flex min-w-0 items-center gap-2 rounded-2xl bg-slate-950/40 px-3 py-2">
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
          <button type="button" onClick={openProfile} className="kt-pressable flex min-w-0 items-center gap-3 rounded-2xl text-left">
            <Avatar name={post.author_name} src={post.author_avatar_url} size="sm" />
            <span className="min-w-0">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate text-base font-black">{post.author_name || t("feed.profileFallback")}</span>
                {post.verified ? <HiOutlineCheckBadge className="flex-none text-sky-300" /> : null}
              </span>
              <span className="block truncate text-[13px] font-black text-white/75">
                @{post.author_username || i18nText("ui.literals.k12dea96fec20")} &middot; {formatRelativeTime(post.created_at)}
              </span>
            </span>
          </button>
          {isKaiAssisted(post) ? <KaiBadge kind="post" tone="dark" /> : null}
        </div>

        {advertPost ? (
          <div className="space-y-2">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-amber-300">{t("swip.sponsored")}</p>
            <h3 className="kuntai-break text-lg font-black leading-6 text-white">
              {advert.title || t("explore.advertisement")}
            </h3>
            {post.body ? (
              <ExpandablePostText
                text={post.body}
                className="text-sm font-bold leading-6"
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
                className="kt-pressable flex h-11 w-full items-center justify-center rounded-2xl border border-white/30 bg-slate-950/25 px-4 text-sm font-black text-white transition hover:bg-white/10"
              >
                {advert.ctaLabel || t("explore.learnMore")}
              </a>
            ) : null}
          </div>
        ) : (
          <>
            {postTitle ? <h3 className="kuntai-break text-lg font-black leading-6 text-white">{postTitle}</h3> : null}
            {post.body ? (
              <ExpandablePostText
                text={post.body}
                className="text-base font-bold leading-7"
                textClassName="text-white/95"
                controlClassName="text-sky-300"
                expandedClassName={EXPANDED_CAPTION}
              />
            ) : null}

            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-full bg-slate-950/40 px-3 py-1 text-xs font-black">{contextLabel || i18nText("ui.literals.k7fcd8d44c6f2")}</span>
              {categoryLabel ? (
                <span className="rounded-full bg-slate-950/40 px-3 py-1 text-xs font-black">{categoryLabel}</span>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
