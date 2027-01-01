import { useI18n } from "../../../i18n";

// Mapbox asks for its logo and both text credits wherever its routes are shown
// (Product Terms 1.4.1). The two files are Mapbox's own, from
// mapbox.com/brand-guidelines: only black or white, never restyled, and never
// under 30 px high. The logo fills its whole file, so the height here is its own.
const LOGO = { width: 142, height: 32, alt: "Mapbox" };

export default function LiveRouteCredit({ liveTraffic = false }) {
  const { t } = useI18n();
  return (
    <div className="mt-4">
      <img {...LOGO} src="/brand/mapbox-logo-black.svg" className="block h-8 w-auto dark:hidden" />
      <img {...LOGO} src="/brand/mapbox-logo-white.svg" className="hidden h-8 w-auto dark:block" />
      <p className="mt-3 text-[11px] font-bold text-slate-500">
        {liveTraffic ? `${t("urrideLiveRoute.liveTraffic")} ` : ""}
        <a href="https://www.mapbox.com/about/maps" target="_blank" rel="noreferrer" className="whitespace-nowrap underline">© Mapbox</a>{" "}
        <a href="https://www.openstreetmap.org/about" target="_blank" rel="noreferrer" className="whitespace-nowrap underline">© OpenStreetMap</a>
      </p>
    </div>
  );
}
