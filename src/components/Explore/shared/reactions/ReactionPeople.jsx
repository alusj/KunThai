import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { useBackToClose } from "../../../../Backend/hooks/useBrowserBack";
import { fetchPostReactions, fetchReactionProfiles } from "../../../../Backend/services/explore/reactionPeopleService";
import { reactionInfo, usedReactions } from "../../../../Backend/services/explore/reactions";
import useBodyScrollLock from "../../../shared/useBodyScrollLock";
import useCommentSheet, { SHEET_CLOSE_MS } from "../../ExploreTabs/urfeed/feed/comments/useCommentSheet";
import "../../ExploreTabs/urfeed/feed/comments/CommentsSheet.css";
import Avatar from "../Avatar";
import ErrorState from "../ErrorState";
import IdentityHeader from "../verification/IdentityHeader";
import "./reactions.css";

const PART_STOP = 0.6;
const stopHere = (event) => event.stopPropagation();
// React passes events of a portal up to the screen that opened it: on Swip a
// tap here would pause the clip and a drag would swipe it away.
const KEEP_EVENTS_HERE = {
  onClick: stopHere,
  onDoubleClick: stopHere,
  onPointerDown: stopHere,
  onPointerMove: stopHere,
  onPointerUp: stopHere,
  onTouchStart: stopHere,
  onTouchMove: stopHere,
  onTouchEnd: stopHere,
  onWheel: stopHere,
};

// The people of one tab, read page by page as the list is scrolled.
function usePeople(postId, reaction, ownId) {
  const [lists, setLists] = useState({});
  const profilesRef = useRef(new Map());
  const loadingRef = useRef(new Set());
  const list = lists[reaction];

  const load = useCallback(async (offset) => {
    if (loadingRef.current.has(reaction)) return;
    loadingRef.current.add(reaction);
    setLists((current) => ({ ...current, [reaction]: { rows: [], ...current[reaction], failed: false } }));
    try {
      const page = await fetchPostReactions(postId, { reaction, offset });
      const missing = [ownId, ...page.rows.map((row) => row.user_id)].filter((id) => id && !profilesRef.current.has(id));
      (await fetchReactionProfiles(missing)).forEach((profile, id) => profilesRef.current.set(id, profile));
      setLists((current) => {
        const before = offset ? current[reaction]?.rows || [] : [];
        const known = new Set(before.map((row) => row.user_id));
        return {
          ...current,
          [reaction]: {
            rows: [...before, ...page.rows.filter((row) => !known.has(row.user_id))],
            asked: offset + page.rows.length,
            more: page.more,
            ready: true,
            failed: false,
          },
        };
      });
    } catch {
      setLists((current) => ({ ...current, [reaction]: { rows: [], ...current[reaction], failed: true } }));
    } finally {
      loadingRef.current.delete(reaction);
    }
  }, [ownId, postId, reaction]);

  useEffect(() => {
    if (!list) load(0);
  }, [list, load]);

  return {
    failed: Boolean(list?.failed),
    more: Boolean(list?.more),
    ready: Boolean(list?.ready),
    rows: list?.rows || [],
    profileOf: (id) => profilesRef.current.get(id),
    loadMore: () => load(list?.asked || 0),
  };
}

// Who reacted to a post: everyone, or one emoji at a time. Only the emojis
// the post was given have a tab. Mounted when opened; onClose comes after it
// has left the screen.
export default function ReactionPeople({ counts, total, mine = "", currentUserId = "", postId, sideways = false, onClose, onViewProfile }) {
  const { t } = useI18n();
  const [closing, setClosing] = useState(false);
  const [picked, setPicked] = useState("");
  const listRef = useRef(null);
  const used = usedReactions(counts);
  // The emoji on show may lose its last person while the list is open.
  const tab = used.some((item) => item.key === picked) ? picked : "";
  const people = usePeople(postId, tab, currentUserId);
  const requestClose = () => setClosing(true);
  const goBack = useBackToClose(!closing, requestClose, "reaction-people");
  useBodyScrollLock(true);
  const sheet = useCommentSheet({ visible: true, closing, partFraction: PART_STOP, sideways, listRef, onRequestClose: goBack });

  const closedRef = useRef(onClose);
  closedRef.current = onClose;
  useEffect(() => {
    if (!closing) return undefined;
    const timer = window.setTimeout(() => closedRef.current?.(), SHEET_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);

  // This person's own reaction is known here before the server lists it.
  const others = people.rows.filter((row) => row.user_id !== currentUserId);
  const rows = mine && (!tab || tab === mine) && people.ready ? [{ user_id: currentUserId, reaction: mine }, ...others] : others;

  function choose(key) {
    setPicked(key);
    listRef.current?.scrollTo({ top: 0 });
  }

  function open(profile) {
    setClosing(true);
    onViewProfile?.({
      userId: profile.user_id,
      displayName: profile.display_name || profile.username || "",
      username: profile.username || "",
      avatarUrl: profile.avatar_url || "",
      accountType: profile.account_type || "personal",
    });
  }

  return createPortal(
    <div
      className={`kt-csheet-shell fixed inset-0 z-[1000] flex h-dvh w-full min-w-0 items-end overscroll-none [contain:strict] ${
        sideways ? "justify-end sm:items-stretch" : "justify-center"
      }`}
      {...KEEP_EVENTS_HERE}
    >
      <button type="button" className="absolute inset-0 touch-none cursor-default bg-transparent" onClick={() => goBack()} aria-label={t("reactions.close")} />
      <section
        ref={sheet.sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("reactions.people")}
        style={{ "--kt-sheet-rest": `${sheet.restOffset}px` }}
        className={`kt-csheet ${sideways ? "kt-csheet--swip" : "kt-csheet--feed"} relative z-10 flex w-full min-w-0 flex-col overflow-hidden bg-white`}
      >
        <div className="kt-csheet__head" {...sheet.headProps}>
          <span className="kt-csheet__grabber" aria-hidden="true" />
          <div className="flex min-w-0 items-center justify-between gap-3 px-4 pt-1">
            <h3 className="min-w-0 truncate text-[17px] font-extrabold tracking-[-0.01em] text-slate-950">{t("reactions.people")}</h3>
            <button type="button" onClick={() => goBack()} className="kt-pressable kt-csheet__close bg-slate-100 text-slate-700" aria-label={t("reactions.close")}>
              <HiOutlineXMark />
            </button>
          </div>
        </div>
        <div role="tablist" className="kt-reaction-tabs">
          <button type="button" role="tab" aria-selected={!tab} onClick={() => choose("")}>
            {t("reactions.all")} <b>{total}</b>
          </button>
          {used.map((item) => (
            <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} aria-label={`${t(reactionInfo(item.key).label)} ${item.count}`} onClick={() => choose(item.key)}>
              <i aria-hidden="true">{reactionInfo(item.key).emoji}</i> <b>{item.count}</b>
            </button>
          ))}
        </div>

        <div ref={listRef} className="kt-csheet__list min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pt-2">
          {people.ready ? rows.map((row) => {
            const profile = people.profileOf(row.user_id);
            return (
              <PersonRow key={row.user_id} own={row.user_id === currentUserId} profile={profile} reaction={row.reaction} onOpen={profile && onViewProfile ? () => open(profile) : undefined} />
            );
          }) : null}
          {people.failed ? <div className="p-2"><ErrorState onRetry={people.loadMore} /></div> : null}
          {!people.ready && !people.failed ? <LoadingRows count={Math.min(6, Math.max(1, tab ? counts[tab] : total))} /> : null}
          {people.ready && people.more && !people.failed ? <NextPage key={rows.length} root={listRef} onReach={people.loadMore} /> : null}
        </div>
      </section>
    </div>,
    document.body,
  );
}

function PersonRow({ own, profile, reaction, onOpen }) {
  const { t } = useI18n();
  const name = profile?.display_name || profile?.username || t("feed.profileFallback");
  return (
    <button type="button" disabled={!onOpen} onClick={onOpen} className="kt-pressable flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left">
      <span className="relative flex-none">
        <Avatar name={name} src={profile?.avatar_url || ""} size="md" />
        <span className="kt-reaction-chip" role="img" aria-label={t(reactionInfo(reaction).label)}>{reactionInfo(reaction).emoji}</span>
      </span>
      <IdentityHeader
        variant="list"
        userId={profile?.user_id || ""}
        name={name}
        username={profile?.username || ""}
        fallbackVerified={Boolean(profile?.verified)}
        nameSuffix={own ? <span className="flex-none text-xs font-semibold text-slate-500">({t("reactions.you")})</span> : null}
        className="flex-1"
      />
    </button>
  );
}

function LoadingRows({ count }) {
  return Array.from({ length: count }, (_, index) => (
    <div key={index} className="flex animate-pulse items-center gap-3 px-2 py-2" aria-hidden="true">
      <span className="h-11 w-11 flex-none rounded-full bg-slate-100" />
      <span className="flex-1 space-y-2">
        <span className="block h-3 w-32 rounded-full bg-slate-100" />
        <span className="block h-2.5 w-20 rounded-full bg-slate-100" />
      </span>
    </div>
  ));
}

// The end of the list coming into view asks for the next page.
function NextPage({ root, onReach }) {
  const ref = useRef(null);
  const reachRef = useRef(onReach);
  reachRef.current = onReach;
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) reachRef.current();
    }, { root: root.current, rootMargin: "300px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [root]);
  return <div ref={ref}><LoadingRows count={1} /></div>;
}
