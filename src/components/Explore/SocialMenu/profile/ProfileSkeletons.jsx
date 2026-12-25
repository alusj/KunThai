import { useI18n } from "../../../../i18n";
import Avatar from "../../shared/Avatar";
import ProfileBackButton from "./ProfileBackButton";

// Loading views for a profile. The screen behind them is slate-100, so each
// one is a white card with slate-200 shapes: a slate-100 block would be the
// page's own colour and the profile would look blank.

export function PostCardsSkeleton({ count = 2 }) {
  return Array.from({ length: count }, (_, item) => (
    <div key={item} aria-hidden="true" className="rounded-[24px] border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="h-11 w-11 flex-none animate-pulse rounded-full bg-slate-200" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="h-4 w-40 max-w-full animate-pulse rounded-full bg-slate-200" />
          <div className="h-3 w-24 animate-pulse rounded-full bg-slate-200" />
        </div>
      </div>
      <div className="mt-4 h-3 w-4/5 animate-pulse rounded-full bg-slate-200" />
      <div className="mt-4 h-40 animate-pulse rounded-[22px] bg-slate-200" />
    </div>
  ));
}

// The profile card, its tabs and first posts, laid out like the real ones. A
// photo and name already known (from the post that was tapped, or the last
// visit) show at once.
export default function ProfileOpeningSkeleton({ onBack, profile = null }) {
  const { t } = useI18n();
  const name = profile?.displayName || "";
  return (
    <div className="w-full space-y-3" aria-busy="true">
      <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-sm">
        <div className="relative">
          <div className="h-28 animate-pulse border-b-[3px] border-amber-400 bg-slate-200 sm:h-36" />
          <ProfileBackButton onBack={onBack} onCover />
        </div>
        <div className="relative z-10 -mt-10 px-5 pb-5">
          <div className="inline-flex rounded-full border-[3px] border-amber-400 bg-white">
            {name || profile?.avatarUrl
              ? <Avatar name={name} src={profile?.avatarUrl} size="xl" />
              : <div className="h-[72px] w-[72px] animate-pulse rounded-full bg-slate-200" />}
          </div>
          {name
            ? <h3 className="mt-2 truncate text-xl font-black leading-7 text-slate-950">{name}</h3>
            : <div className="mt-3 h-5 w-44 max-w-full animate-pulse rounded-full bg-slate-200" />}
          {profile?.username
            ? <p className="text-sm font-semibold text-slate-500">@{profile.username}</p>
            : <div className="mt-2 h-3.5 w-28 animate-pulse rounded-full bg-slate-200" />}
          <div className="mt-3 h-8 w-56 max-w-full animate-pulse rounded-full bg-slate-200" />
          <div className="mt-3 flex gap-5">
            <div className="h-4 w-24 animate-pulse rounded-full bg-slate-200" />
            <div className="h-4 w-24 animate-pulse rounded-full bg-slate-200" />
          </div>
          <div className="mt-4 flex gap-2">
            <div className="h-10 flex-1 animate-pulse rounded-full bg-slate-200" />
            <div className="h-10 flex-1 animate-pulse rounded-full bg-slate-200" />
            <div className="h-10 w-10 flex-none animate-pulse rounded-full bg-slate-200" />
          </div>
        </div>
      </section>
      <div className="flex h-11 items-center gap-6 border-b border-slate-200 px-6">
        <div className="h-4 flex-1 animate-pulse rounded-full bg-slate-200" />
        <div className="h-4 flex-1 animate-pulse rounded-full bg-slate-200" />
      </div>
      <PostCardsSkeleton />
      {/* Last: as the first child it would push the card down. */}
      <p className="sr-only" role="status">{t("profile.opening")}</p>
    </div>
  );
}
