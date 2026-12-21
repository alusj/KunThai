import { HiOutlineEllipsisHorizontal } from "react-icons/hi2";

import { formatRelativeTime } from "../../../../../../Backend/services/exploreService";
import { useI18n } from "../../../../../../i18n";
import Avatar from "../../../../shared/Avatar";
import IdentityHeader from "../../../../shared/verification/IdentityHeader";
import KaiBadge from "../../../../../ai/KaiBadge";
import { isKaiAssisted } from "../../../../../../Backend/services/ai/kaiLabel";
import { t as i18nText } from "../../../../../../i18n/index";

export default function PostHeader({ post, isOwner, followed, onFollow, onOptions, onViewProfile }) {
  const { t } = useI18n();
  function openProfile(event) {
    event.preventDefault();
    event.stopPropagation();
    onViewProfile?.();
  }

  function runFollow(event) {
    event.preventDefault();
    event.stopPropagation();
    onFollow?.();
  }

  function openOptions(event) {
    event.preventDefault();
    event.stopPropagation();
    onOptions?.();
  }

  return (
    <div className="flex items-start justify-between gap-3 px-4 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={openProfile}
          className="kt-pressable flex min-w-0 items-center gap-3 rounded-2xl text-left"
          aria-label={t("post.viewProfileAria", { name: post.author_name || t("feed.profileFallback") })}
        >
          <Avatar name={post.author_name} src={post.author_avatar_url} />

          {/* Posts made as a Space keep the Space's own identity. */}
          <IdentityHeader
            variant="post"
            userId={post.space_id ? "" : post.user_id}
            name={post.author_name || t("feed.profileFallback")}
            username={post.author_username || i18nText("ui.literals.k12dea96fec20")}
            meta={formatRelativeTime(post.created_at)}
          />
        </button>

        <div className="min-w-0">
          {!isOwner && post.user_id && !followed ? (
            <button
              type="button"
              onClick={runFollow}
              className="kt-pressable h-7 flex-none rounded-full bg-slate-950 px-3 text-xs font-bold text-white hover:bg-slate-800"
            >
              {t("feed.connect")}
            </button>
          ) : null}
          {post.contextLabel ? (
            <span className="mt-2 inline-flex rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-black text-sky-700">
              {post.contextLabel}
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-none items-center gap-1">
        {/* KAI helped write this post: a small label that explains itself on tap. */}
        {isKaiAssisted(post) ? <KaiBadge kind="post" /> : null}
        <button
          type="button"
          onClick={openOptions}
          data-post-options-toggle={post.id}
          className="kt-pressable flex h-9 w-9 flex-none items-center justify-center rounded-full text-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label={t("post.postOptions")}
        >
          <HiOutlineEllipsisHorizontal />
        </button>
      </div>
    </div>
  );
}
