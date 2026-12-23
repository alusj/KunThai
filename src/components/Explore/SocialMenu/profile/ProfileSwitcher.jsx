import { useEffect, useRef, useState } from "react";
import { HiCheck, HiChevronDown, HiOutlineArrowsRightLeft } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { uiText as translateUi } from "../../../../i18n/index.js";
import { SPACE_ROLES } from "../../../../Backend/services/exploreService";
import Avatar from "../../shared/Avatar";
import SpaceActivityBadge, { SpaceActivitySummary } from "../../shared/SpaceActivityBadge";
import { profileSwitchState, readLastSpaceId, rememberLastSpaceId } from "./profileSwitchModel";

function roleLabel(role) {
  return translateUi(SPACE_ROLES.find((item) => item.id === role)?.label || role || "");
}

// The one Switch button on a person's own profile: to their Space, and back
// again from it. With more than one Space, the arrow opens the list.
export default function ProfileSwitcher({ activeSpaceId = "", activity = {}, onSwitch, personalProfile, spaces = [] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    rememberLastSpaceId(activeSpaceId);
    setOpen(false);
  }, [activeSpaceId]);

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (!boxRef.current?.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const state = profileSwitchState({ spaces, activeSpaceId, lastSpaceId: activeSpaceId || readLastSpaceId(), activity });
  if (!state) return null;

  const personalName = personalProfile?.displayName || translateUi("Your profile");
  const target = state.target
    ? { name: state.target.displayName, avatarUrl: state.target.avatarUrl }
    : { name: personalName, avatarUrl: personalProfile?.avatarUrl };

  function choose(space) {
    setOpen(false);
    if ((space?.spaceId || "") === activeSpaceId) return;
    onSwitch?.(space, { openProfile: true });
  }

  return (
    <section ref={boxRef} className="relative z-20">
      <div className="flex items-stretch gap-1 rounded-[22px] bg-slate-950 p-1 text-white shadow-sm">
        <button
          type="button"
          onClick={() => choose(state.target)}
          className="kt-pressable flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 rounded-[18px] px-2 text-left"
        >
          <Avatar name={target.name} src={target.avatarUrl} size="sm" />
          <span className="min-w-0 flex-1 truncate text-sm font-black">{t("spaceVoice.switchTo", { name: target.name })}</span>
          {state.target ? <SpaceActivityBadge activity={activity[state.target.spaceId]} /> : null}
          <HiOutlineArrowsRightLeft className="me-1 flex-none text-lg" aria-hidden="true" />
        </button>
        {state.showList ? (
          <button
            type="button"
            onClick={() => setOpen((current) => !current)}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={t("spaceVoice.choose")}
            className="kt-pressable relative grid w-11 flex-none place-items-center rounded-[18px]"
          >
            <span className="absolute inset-y-2.5 start-0 w-px bg-white/20" aria-hidden="true" />
            <HiChevronDown className={`text-xl transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
            {state.othersWaiting && !open ? <span className="absolute end-2 top-2 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-slate-950" aria-hidden="true" /> : null}
          </button>
        ) : null}
      </div>

      {open ? (
        <div
          role="menu"
          aria-label={t("spaceVoice.choose")}
          className="kt-toast-expand-in absolute inset-x-0 top-full z-30 mt-2 max-h-[60vh] overflow-y-auto overscroll-contain rounded-[22px] border border-slate-200 bg-white p-1.5 shadow-2xl"
        >
          <SwitchRow
            active={!activeSpaceId}
            avatarUrl={personalProfile?.avatarUrl}
            detail={t("spaceVoice.personal")}
            inUse={t("spaceVoice.inUse")}
            name={personalName}
            onClick={() => choose(null)}
          />
          {state.spaces.map((space) => {
            const active = space.spaceId === activeSpaceId;
            // Its own activity is on screen while it is in use.
            const news = active ? null : activity[space.spaceId];
            return (
              <SwitchRow
                key={space.spaceId}
                active={active}
                avatarUrl={space.avatarUrl}
                badge={<SpaceActivityBadge activity={news} />}
                detail={roleLabel(space.memberRole)}
                inUse={t("spaceVoice.inUse")}
                name={space.displayName}
                news={<SpaceActivitySummary activity={news} />}
                onClick={() => choose(space)}
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function SwitchRow({ active, avatarUrl, badge = null, detail, inUse, name, news = null, onClick }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      onClick={onClick}
      className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left hover:bg-slate-100 ${active ? "bg-slate-100" : ""}`}
    >
      <Avatar name={name} src={avatarUrl} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-black text-slate-950">{name}</span>
        <span className="block truncate text-xs font-semibold text-slate-500">{active ? `${detail} · ${inUse}` : detail}</span>
        {news}
      </span>
      {badge}
      {active ? <HiCheck className="flex-none text-lg text-sky-700" aria-hidden="true" /> : null}
    </button>
  );
}
