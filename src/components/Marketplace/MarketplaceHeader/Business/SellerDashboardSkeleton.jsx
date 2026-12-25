// The seller dashboard before its data arrives. It has the same cards, titles,
// labels and buttons as the real screen, in the same places; only what belongs
// to this seller (logo, numbers, listings, and the name on a first visit)
// shimmers. Placeholders inside
// text sit in the same text styles as the words they stand for, so nothing
// moves when the real ones replace them.
//
// Used by the dashboard itself (Business.jsx), the store list while products
// load (BusinessCatalog.jsx) and the app's first screen
// (AppStartupSkeleton.jsx), so keep heavy imports out of here.
import {
  Bath,
  BedDouble,
  Bell,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Crown,
  Hotel,
  House,
  MapPin,
  Menu,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  MoreVertical,
  PackageCheck,
  Plus,
  Star,
  Tags,
  ToggleRight,
  UtensilsCrossed,
} from "lucide-react";

import { hasBusinessPlans } from "../../../../Backend/services/marketplace/marketplaceBusinessKinds";
import { t, useI18n } from "../../../../i18n";
import AppBackTab from "../../../shared/AppBackTab";
import ProductSummaryGrid from "./BusinessCatalog/ProductSummaryGrid";
import SellerWorkspaceTabs from "./SellerWorkspaceTabs";

const PRODUCT_KINDS = ["retail", "vendor"];
const ORDER_KINDS = ["retail", "vendor", "restaurant"];
const WORKSPACES = {
  restaurant: {
    icon: UtensilsCrossed,
    eyebrow: "restaurantWorkspace",
    subtitle: "restaurantSubtitle",
    stats: ["today", "itemsToday", "selectedDay", "available"],
    commerce: "orders",
    section: "mealsTitle",
    add: "addMeal",
    addClass: "bg-orange-600",
  },
  hotel: {
    icon: Hotel,
    eyebrow: "hotelWorkspace",
    subtitle: "hotelSubtitle",
    stats: ["photos", "videoStat", "roomTypes", "availableRooms"],
    commerce: "bookings",
    sectionEyebrow: "hotelProfile",
    section: "hotelImagesVideo",
    add: "addHotel",
    addClass: "bg-blue-600",
  },
  property_agent: {
    icon: House,
    eyebrow: "propertyWorkspace",
    subtitle: "propertySubtitle",
    stats: ["listings", "available", "published", "drafts"],
    commerce: "bookings",
    sectionEyebrow: "propertyDesk",
    section: "propertiesEnquiries",
    add: "addProperty",
    addClass: "bg-violet-700",
  },
};

const vert = (key, vars) => t(`urmall.biz.vert.${key}`, vars);

// A word or number still to come: as tall as the text around it.
function Bar({ className = "w-24", onDark = false }) {
  return <span className={`kt-startup-shimmer inline-block h-[0.72em] max-w-full rounded-full align-middle ${onDark ? "kt-startup-shimmer-on-dark" : ""} ${className}`} aria-hidden="true" />;
}

function Block({ className = "" }) {
  return <span className={`kt-startup-shimmer block shrink-0 ${className}`} aria-hidden="true" />;
}

// A label pill still to come; the space inside makes it as tall as a real one.
function Pill({ className = "" }) {
  return <span className={`kt-startup-shimmer inline-block shrink-0 rounded-full text-xs ${className}`} aria-hidden="true">&nbsp;</span>;
}

function HeaderAction({ icon: Icon, label, primary = false }) {
  return (
    <span className={`flex h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold ${primary ? "bg-gray-900 text-white" : "border border-gray-200 bg-white text-gray-700"}`}>
      <Icon size={18} strokeWidth={2.3} />
      <span className="hidden lg:inline">{label}</span>
    </span>
  );
}

// `onBack` makes the arrow work; the app's first screen has nothing to go back
// to yet and only draws it.
function SellerHeaderShell({ kind = "retail", onBack }) {
  useI18n();
  const addLabel = WORKSPACES[kind] ? t(`urmall.biz.dash.${WORKSPACES[kind].add}`) : t("urmall.biz.header.addProduct");
  return (
    <header className="sticky top-0 z-30 border-b border-gray-200 bg-white" data-static-shell="seller-header">
      <div className="flex h-16 w-full items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          {onBack ? (
            <AppBackTab onBack={onBack} label={t("common.back")} historyKey="marketplace-business-loading" useHistoryLayer={false} />
          ) : (
            <span className="kt-glass flex h-11 w-11 shrink-0 items-center justify-center text-slate-900" aria-hidden="true">
              <ChevronLeft size={32} strokeWidth={3.5} absoluteStrokeWidth />
            </span>
          )}
          <div className="hidden h-6 w-px bg-gray-200 sm:block" />
          <span className="hidden truncate text-sm font-semibold text-gray-900 sm:block">{t("urmall.biz.header.sellerDashboard")}</span>
        </div>

        <span className="flex h-10 items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-emerald-700" data-static-shell="seller-business-switcher" aria-hidden="true">
          <Building2 size={19} />
          <ChevronDown size={14} />
        </span>

        <div className="flex items-center gap-2" aria-hidden="true">
          <HeaderAction icon={Plus} label={addLabel} primary />
          {ORDER_KINDS.includes(kind) ? <HeaderAction icon={PackageCheck} label={t("urmall.biz.header.orders")} /> : null}
          <HeaderAction icon={MessageSquare} label={t("urmall.biz.header.messages")} />
          <HeaderAction icon={Bell} label={t("urmall.biz.header.alerts")} />
          <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700">
            <Menu size={20} strokeWidth={2.3} />
          </span>
        </div>
      </div>
    </header>
  );
}

// HealthScoreCard.jsx
function SetupOutline() {
  return (
    <section className="rounded-[24px] border border-gray-200 bg-white p-5 shadow-sm" data-loading-region="seller-setup">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black"><Bar className="w-28" /></p>
          <p className="mt-1 text-3xl font-black"><Bar className="w-16" /></p>
        </div>
        <Block className="h-14 w-14 rounded-2xl" />
      </div>
      <Block className="mt-4 h-2 w-full rounded-full" />
      <p className="mt-3 text-sm font-medium leading-5"><Bar className="w-4/5" /></p>
      <span className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 text-sm font-black text-white">
        <Bar className="w-32" onDark />
        <ChevronRight size={16} />
      </span>
    </section>
  );
}

// BusinessProfileCard.jsx
function ProfileOutline({ kind, name }) {
  return (
    <section className="relative rounded-[24px] border border-gray-200 bg-white p-5 shadow-sm" data-loading-region="seller-profile">
      <span className="absolute inset-x-0 top-0 h-28 overflow-hidden rounded-t-[23px] sm:h-36"><Block className="h-full w-full" /></span>
      <span className="absolute right-4 top-4 z-10 grid h-10 w-10 place-items-center rounded-xl border border-gray-200 bg-white/90 text-gray-700 shadow-sm">
        <MoreHorizontal size={21} strokeWidth={2.4} />
      </span>
      <div className="relative mt-14 flex flex-col gap-4 sm:mt-[5.5rem] sm:flex-row sm:items-start">
        <div className="flex flex-col items-center gap-2">
          <span className="rounded-2xl bg-white p-1 shadow-md"><Block className="h-16 w-16 rounded-xl" /></span>
          {hasBusinessPlans(kind) ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wide text-emerald-700">
              <Crown size={13} strokeWidth={2.4} />
              {t("ui.literals.kfb47bb60dcb3")} <Bar className="w-8" />
            </span>
          ) : null}
        </div>
        <div className="min-w-0 flex-1 sm:pt-10">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={`text-xl font-bold text-gray-950 ${name ? "" : "w-full sm:w-auto"}`}>{name || <Bar className="w-56" />}</h2>
            <Pill className="w-28 border border-transparent py-1" />
            <Pill className="w-64 max-w-full border border-transparent py-1.5" />
          </div>
          <div className="mt-2 space-y-1 text-sm font-semibold text-gray-500">
            <p className="flex items-center gap-2"><Tags size={15} strokeWidth={2.3} /><span><Bar className="w-28" /></span></p>
            <p className="flex items-center gap-2"><MapPin size={15} strokeWidth={2.3} /><span><Bar className="w-44" /></span></p>
          </div>
          <p className="mt-2 text-sm"><Bar className="w-24" /></p>
          <div className="mt-3 flex gap-2 overflow-hidden pb-1">
            {[0, 1, 2].map((item) => <Pill key={item} className="w-[5.5rem] py-1.5" />)}
          </div>
        </div>
      </div>
      <span className="relative mt-5 flex h-11 w-full items-center justify-center rounded-xl border border-gray-300 px-4 text-sm font-black text-gray-700">
        {t("urmall.biz.dash.editBusiness")}
      </span>
    </section>
  );
}

// ProductManagementRow.jsx
function ProductRowOutline() {
  return (
    <div className="grid grid-cols-[4.75rem_minmax(0,1fr)_auto] gap-3 border-t border-gray-100 px-4 py-4 sm:grid-cols-[5.75rem_minmax(0,1fr)_auto] sm:gap-4">
      <Block className="h-[4.75rem] w-[4.75rem] rounded-xl sm:h-[5.75rem] sm:w-[5.75rem]" />
      <div className="min-w-0 pr-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-black"><Bar className="w-24" /></h4>
          <Block className="h-6 w-14 rounded-full" />
        </div>
        <p className="mt-1 text-sm font-semibold"><Bar className="w-28" /></p>
        <p className="mt-1 text-xs font-bold"><Bar className="w-36" /></p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {["price", "stock", "sales"].map((key) => (
            <div key={key} className="min-w-0 rounded-xl bg-gray-50 px-2.5 py-2">
              <p className="truncate text-[10px] font-black uppercase tracking-wide text-gray-400">{t(`urmall.biz.cat.${key}`)}</p>
              <p className="mt-0.5 text-sm font-black"><Bar className="w-8" /></p>
            </div>
          ))}
        </div>
      </div>
      <span className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm">
        <MoreHorizontal size={20} strokeWidth={2.8} />
      </span>
    </div>
  );
}

const STORE_TEXT = {
  store: ["titleStore", "descStore"],
  catalog: ["titleCatalog", "descCatalog"],
  drafts: ["titleDraft", "descDrafts"],
};
const COUNT = <Bar className="w-8" />;
const COUNTS = { active: COUNT, draft: COUNT, outOfStock: COUNT, lowStock: COUNT, pendingReview: COUNT, noViewsOrSales: COUNT };

// BusinessCatalog.jsx: the list under Store, Catalog or Drafts.
export function SellerStoreSkeleton({ mode = "store" }) {
  useI18n();
  const [title, description] = STORE_TEXT[mode] || STORE_TEXT.store;
  return (
    <section className="space-y-4" aria-busy="true" data-loading-region="seller-items">
      <div>
        <h3 className="text-xl font-black text-gray-950">{t(`urmall.biz.cat.${title}`)}</h3>
        <p className="mt-1 text-sm font-medium text-gray-500">{t(`urmall.biz.cat.${description}`)}</p>
      </div>
      {mode === "store" ? <ProductSummaryGrid summary={COUNTS} /> : null}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm" aria-hidden="true">
        <div className="px-4 py-4">
          <h3 className="text-lg font-black text-gray-950">{t("urmall.biz.cat.productManagement")}</h3>
          <p className="mt-1 text-sm font-medium text-gray-500">{t("urmall.biz.cat.productManagementDesc")}</p>
        </div>
        {[0, 1, 2].map((item) => <ProductRowOutline key={item} />)}
      </div>
    </section>
  );
}

// Meals or properties still loading, here and inside VerticalSellerDashboard
// (its MealCard and PropertyListingCard).
export function VerticalListingsSkeleton({ variant = "property" }) {
  const dots = (
    <span className="grid h-10 w-10 place-items-center rounded-full border border-white/70 bg-slate-950/80 text-white shadow-lg"><MoreVertical size={19} /></span>
  );
  if (variant === "meal") {
    return [0, 1].map((item) => (
      <article key={item} className="relative rounded-2xl border border-gray-200 p-3 pr-14" data-loading-region="meal-listing" aria-hidden="true">
        <div className="absolute right-3 top-3 flex flex-col items-center gap-2">
          {dots}
          <ToggleRight className="text-gray-400" />
        </div>
        <div className="flex gap-3">
          <Block className="h-20 w-20 rounded-xl" />
          <div className="min-w-0 flex-1">
            <h3 className="font-black"><Bar className="w-32" /></h3>
            <p className="mt-1 text-sm font-black"><Bar className="w-20" /></p>
            <p className="mt-2 flex items-center gap-1 text-xs font-bold text-gray-500"><Clock3 size={14} /><span><Bar className="w-16" /></span></p>
            <p className="mt-1 flex items-center gap-1 text-[11px] font-black text-orange-600"><CalendarDays size={13} /><span><Bar className="w-20" /></span></p>
          </div>
        </div>
      </article>
    ));
  }
  return [0, 1].map((item) => (
    <article key={item} className="relative rounded-2xl border border-gray-200 bg-white" data-loading-region="property-listing" aria-hidden="true">
      <div className="absolute right-3 top-3 z-10">{dots}</div>
      <Block className="h-44 w-full rounded-t-2xl" />
      <div className="p-4">
        <Block className="h-6 w-20 rounded-full" />
        <h3 className="mt-3 text-lg font-black"><Bar className="w-48" /></h3>
        <p className="mt-1 flex items-center gap-1 text-sm font-bold text-gray-500"><MapPin size={15} /><span><Bar className="w-40" /></span></p>
        <div className="mt-3 flex gap-3 text-xs font-bold text-gray-500">
          <span className="flex gap-1"><BedDouble size={15} /><span><Bar className="w-3" /></span></span>
          <span className="flex gap-1"><Bath size={15} /><span><Bar className="w-3" /></span></span>
          <strong className="ml-auto"><Bar className="w-20" /></strong>
        </div>
        <p className="mt-3 text-xs font-black"><Bar className="w-36" /></p>
      </div>
    </article>
  ));
}

// WorkspaceShell and what follows it in VerticalSellerDashboard.jsx.
function WorkspaceOutline({ kind, name }) {
  const workspace = WORKSPACES[kind];
  const Icon = workspace.icon;
  const today = new Date().getDay();
  const activity = [
    { key: "reviews", icon: Star, tone: "bg-amber-50 text-amber-700" },
    { key: "messages", icon: MessageCircle, tone: "bg-sky-50 text-sky-700" },
    { key: workspace.commerce, icon: PackageCheck, tone: "bg-emerald-50 text-emerald-700" },
  ];
  return (
    <div className="space-y-6" data-loading-region="seller-items">
      <section className="overflow-hidden rounded-[28px] bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-5 text-white shadow-xl">
        <div className="flex items-start gap-4">
          <span className="grid flex-none place-items-center rounded-2xl bg-white/10"><Icon size={24} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-300">{vert(workspace.eyebrow)}</p>
            <p className="mt-1 text-2xl font-black">{name || <Bar className="w-48" onDark />}</p>
            <p className="mt-2 text-sm font-semibold leading-6 text-slate-300">{vert(workspace.subtitle)}</p>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {workspace.stats.map((key) => (
            <div key={key} className="rounded-2xl p-3">
              <p className="text-xl font-black"><Bar className="w-10" onDark /></p>
              <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-slate-300">{vert(key)}</p>
            </div>
          ))}
        </div>
      </section>
      {kind === "restaurant" ? (
        <div className="flex gap-2 overflow-hidden pb-1">
          {[0, 1, 2, 3, 4, 5, 6].map((day) => (
            <span key={day} className={`min-w-[92px] rounded-2xl border px-3 py-3 text-center text-sm font-black ${day === today ? "border-orange-600 bg-orange-600 text-white" : "border-gray-200 bg-white text-gray-600"}`}>{vert(`dayShort${day}`)}</span>
          ))}
        </div>
      ) : null}
      <section className="grid grid-cols-3 gap-2 rounded-[24px] border border-gray-200 bg-white p-3 shadow-sm">
        {activity.map(({ icon: ActivityIcon, key, tone }) => (
          <div key={key} className="flex min-w-0 items-center gap-2 rounded-2xl bg-gray-50 p-3">
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${tone}`}><ActivityIcon size={17} /></span>
            <div className="min-w-0">
              <p className="text-lg font-black"><Bar className="w-6" /></p>
              <p className="truncate text-[10px] font-black uppercase tracking-wide text-gray-500">{vert(key)}</p>
            </div>
          </div>
        ))}
      </section>
      <section className="rounded-[26px] border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-wide text-emerald-700">{workspace.sectionEyebrow ? vert(workspace.sectionEyebrow) : vert("dayMenu", { day: vert(`dayLong${today}`) })}</p>
            <h2 className="mt-1 text-xl font-black text-gray-950">{vert(workspace.section)}</h2>
          </div>
          <span className={`flex h-11 shrink-0 items-center gap-2 rounded-2xl px-4 text-sm font-black text-white ${workspace.addClass}`}><Plus size={18} /> {vert(workspace.add)}</span>
        </div>
        {kind === "hotel" ? (
          <div className="mt-4 flex gap-3 overflow-hidden">
            {[0, 1].map((item) => <Block key={item} className="h-40 w-[240px] rounded-2xl" />)}
          </div>
        ) : (
          <div className="mt-5 grid gap-3 md:grid-cols-2"><VerticalListingsSkeleton variant={kind === "restaurant" ? "meal" : "property"} /></div>
        )}
      </section>
    </div>
  );
}

// shape: sellerDashboardShape(...) / storedSellerDashboardShape()
export default function SellerDashboardSkeleton({ onBack, shape = {} }) {
  useI18n();
  const kind = WORKSPACES[shape.kind] || PRODUCT_KINDS.includes(shape.kind) ? shape.kind : "retail";
  return (
    <>
      <SellerHeaderShell kind={kind} onBack={onBack} />
      {/* A picture of the screen: nothing in it can be pressed or read out. */}
      <div className="pointer-events-none w-full select-none space-y-6 px-4 py-5 sm:px-6 lg:px-8" aria-hidden="true" inert="">
        <div className="space-y-4">
          {shape.setupCard ? <SetupOutline /> : null}
          <ProfileOutline kind={kind} name={shape.name} />
        </div>
        {WORKSPACES[kind] ? <WorkspaceOutline kind={kind} name={shape.name} /> : (
          <>
            <div data-static-shell="seller-tabs"><SellerWorkspaceTabs activeTab="store" /></div>
            <SellerStoreSkeleton />
          </>
        )}
      </div>
    </>
  );
}
