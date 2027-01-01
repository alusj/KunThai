import { useI18n } from "../../../i18n";

// Mapbox asks for its logo and both text credits wherever its routes are shown
// (Product Terms 1.4.1). The two files are Mapbox's own, from
// mapbox.com/brand-guidelines: only black or white, never restyled, and never
// under 30 px high. The logo fills its whole file, so the height here is its own.
const LOGO = { width: 142, height: 32, alt: "Mapbox" };

// `compact` puts it all on one row, for the small route card.
export default function LiveRouteCredit({ liveTraffic = false, compact = false }) {
  const { t } = useI18n();
  return (
    <div className={compact ? "mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1" : "mt-4"}>
      <img {...LOGO} src="/brand/mapbox-logo-black.svg" className="block h-8 w-auto shrink-0 dark:hidden" />
      <img {...LOGO} src="/brand/mapbox-logo-white.svg" className="hidden h-8 w-auto shrink-0 dark:block" />
      <p className={`text-[11px] font-bold text-slate-500 ${compact ? "text-end leading-snug" : "mt-3"}`}>
        {liveTraffic && !compact ? `${t("urrideLiveRoute.liveTraffic")} ` : ""}
        <a href="https://www.mapbox.com/about/maps" target="_blank" rel="noreferrer" className="whitespace-nowrap underline">© Mapbox</a>{" "}
        <a href="https://www.openstreetmap.org/about" target="_blank" rel="noreferrer" className="whitespace-nowrap underline">© OpenStreetMap</a>
      </p>
    </div>
  );
}
