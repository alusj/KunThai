// A "From people" item in the UrMall grid. Same shell and type scale as the
// retail and vertical cards, with a teal "Personal seller" label.
import { MapPin, MessageCircle, UserRound } from "lucide-react";

import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { t } from "../../../i18n/index.js";
import { useI18n } from "../../../i18n";
import { Badge, GridCardShell } from "./peopleUi";

export default function PeopleListingCard({ listing, onClick }) {
  useI18n();
  return (
    <GridCardShell
      image={listing.imageUrl}
      imageAlt={listing.title}
      onClick={onClick}
      badges={(
        <>
          <Badge tone="teal">{t("urmallPeople.card.fromPeople")}</Badge>
          {listing.condition !== "new" ? <Badge tone="slate">{t(`urmallPeople.conditions.${listing.condition}`)}</Badge> : null}
        </>
      )}
    >
      <h3 className="line-clamp-2 text-[13px] font-black leading-[1.05rem] text-gray-950">{listing.title}</h3>
      <p className="truncate text-[11px] font-semibold text-gray-500">
        {t(`urmallPeople.categories.${listing.category}`)} | {listing.seller?.name || t("urmallPeople.card.member")}
      </p>
      <p className="text-base font-black text-gray-950">{formatCurrency(listing.price, listing.currency || undefined)}</p>
      <div className="grid gap-0.5 text-[11px] font-bold text-gray-500">
        <span className="flex min-w-0 items-center gap-1.5 leading-5">
          <MapPin size={13} className="shrink-0 text-emerald-600" />
          <span className="truncate">{listing.locationLabel || t("urmallPeople.card.askArea")}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 leading-5">
          <UserRound size={13} className="shrink-0 text-teal-600" />
          <span className="truncate">{listing.negotiable ? t("urmallPeople.card.personalNegotiable") : t("urmallPeople.card.personalSeller")}</span>
        </span>
      </div>
      <div className="flex items-center justify-end">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gray-950 text-white" aria-hidden="true">
          <MessageCircle size={15} />
        </span>
      </div>
    </GridCardShell>
  );
}
