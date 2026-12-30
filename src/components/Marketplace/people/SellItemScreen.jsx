import { imageSelection } from "../../../Backend/services/media/imageSelection";
import { useEarlyUploads } from "../../../Backend/hooks/useEarlyUploads";
// "Sell an item" — one screen, no business needed. Also edits a listing.
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, CheckCircle2, ImagePlus, MapPin, Share2, X } from "lucide-react";

import {
  activeCurrencyCode,
  createPeopleListing,
  peoplePhotoUploads,
  removePeopleMarketPhotos,
  updatePeopleListing,
  uploadPeopleMarketPhoto,
} from "../../../Backend/services/marketplace/peopleMarketService";
import { ITEM_CONDITIONS, PEOPLE_CATEGORIES, PEOPLE_RULES, validateListingDraft } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { ensureBuyerLocation, readCachedBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { showToast } from "../../../Backend/services/toastService";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import {
  ChoiceChips,
  FieldLabel,
  InlineError,
  PeoplePanel,
  darkButtonClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  textareaClass,
} from "./peopleUi";
import ShareToExploreSheet from "./ShareToExploreSheet";
import { useListingCautionGate } from "../shared/useListingCautionGate";

function locationDefaults() {
  const cached = readCachedBuyerLocation();
  return {
    locationLabel: cached?.city || cached?.region || "",
    latitude: cached?.latitude ?? null,
    longitude: cached?.longitude ?? null,
  };
}

function draftFrom(listing) {
  if (!listing) {
    return { title: "", price: "", negotiable: false, condition: "used", category: "", description: "", photos: [], ...locationDefaults() };
  }
  return {
    title: listing.title,
    price: String(listing.price ?? ""),
    negotiable: listing.negotiable,
    condition: listing.condition,
    category: listing.category,
    description: listing.description,
    photos: listing.imageUrls.map((url) => ({ url, key: url })),
    locationLabel: listing.locationLabel,
    latitude: listing.latitude,
    longitude: listing.longitude,
  };
}

export default function SellItemScreen({ open, onClose, listing = null, onOpenMyListings }) {
  useI18n();
  const editing = Boolean(listing?.id);
  const [draft, setDraft] = useState(() => draftFrom(listing));
  const [saving, setSaving] = useState(false);
  const [confirmListing, listingCaution] = useListingCautionGate();
  const [error, setError] = useState("");
  const [problems, setProblems] = useState([]);
  const [published, setPublished] = useState(null);
  // Share to Explore opens a preview of the post first.
  const [shareOpen, setShareOpen] = useState(false);
  const fileRef = useRef(null);
  const previewsRef = useRef([]);
  // Sent as soon as they are picked, so Publish has little left to wait for.
  useEarlyUploads(open ? peoplePhotoUploads(draft.photos, "people") : []);

  useEffect(() => {
    if (!open) return;
    setDraft(draftFrom(listing));
    setError("");
    setProblems([]);
    setPublished(null);
    // A fresh location label when the device already knows where it is.
    if (!listing) ensureBuyerLocation().then(() => {
      setDraft((current) => (current.locationLabel ? current : { ...current, ...locationDefaults() }));
    }).catch(() => {});
  }, [listing, open]);

  useEffect(() => () => {
    previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const categoryOptions = useMemo(() => PEOPLE_CATEGORIES.map((key) => ({ value: key, label: t(`urmallPeople.categories.${key}`) })), []);
  const conditionOptions = useMemo(() => ITEM_CONDITIONS.map((key) => ({ value: key, label: t(`urmallPeople.conditions.${key}`) })), []);

  function patch(next) {
    setDraft((current) => ({ ...current, ...next }));
  }

  function addPhotos(fileList) {
    const files = Array.from(fileList || []).filter((file) => String(file.type || "").startsWith("image/") || /\.hei[cf]$/i.test(file.name || ""));
    if (!files.length) return;
    setDraft((current) => {
      const room = PEOPLE_RULES.maxPhotos - current.photos.length;
      const added = files.slice(0, Math.max(0, room)).map((file) => {
        const preview = URL.createObjectURL(file);
        previewsRef.current.push(preview);
        return { file, url: preview, key: `${file.name}-${file.size}-${Math.random()}` };
      });
      if (files.length > room) showToast(t("urmallPeople.toast.photosMax", { count: PEOPLE_RULES.maxPhotos }), "info");
      return { ...current, photos: [...current.photos, ...added] };
    });
  }

  function removePhoto(key) {
    setDraft((current) => ({ ...current, photos: current.photos.filter((photo) => photo.key !== key) }));
  }

  async function useMyLocation() {
    try {
      await ensureBuyerLocation({ askPermission: true });
    } catch {
      // The field stays editable by hand.
    }
    const next = locationDefaults();
    if (next.latitude == null) showToast(t("urmallPeople.toast.noLocation"), "info");
    patch(next);
  }

  async function submit(event) {
    event.preventDefault();
    const found = validateListingDraft(draft);
    setProblems(found);
    if (found.length) {
      setError(t(`urmallPeople.sell.problem.${found[0]}`, { count: PEOPLE_RULES.maxPhotos }));
      return;
    }
    // A new item goes live straight away: the UrMall caution card first.
    if (!editing && !(await confirmListing("item"))) return;
    setSaving(true);
    setError("");
    const uploaded = [];
    try {
      const imageUrls = [];
      for (const photo of draft.photos) {
        if (photo.file) {
          const url = await uploadPeopleMarketPhoto(photo.file, "people");
          uploaded.push(url);
          imageUrls.push(url);
        } else {
          imageUrls.push(photo.url);
        }
      }
      const payload = { ...draft, imageUrls, currency: listing?.currency || activeCurrencyCode() };
      const saved = editing ? await updatePeopleListing(listing.id, payload) : await createPeopleListing(payload);
      if (editing) {
        const kept = new Set(imageUrls);
        await removePeopleMarketPhotos(listing.imageUrls.filter((url) => !kept.has(url)));
        showToast(t("urmallPeople.toast.saved"), "success");
        onClose?.();
        return;
      }
      setPublished(saved);
    } catch (err) {
      await removePeopleMarketPhotos(uploaded);
      setError(inlineErrorMessage(err, t("urmallPeople.errors.save")));
    } finally {
      setSaving(false);
    }
  }

  const shareCard = published
    ? { kind: "item", id: published.id, title: published.title, price: published.price, currency: published.currency, imageUrl: published.imageUrl, imageUrls: (published.imageUrls || []).slice(0, 4) }
    : null;

  const invalid = (key) => problems.includes(key);

  return (
    <PeoplePanel
      open={open}
      onClose={onClose}
      title={editing ? t("urmallPeople.sell.editTitle") : t("urmallPeople.sell.title")}
      subtitle={t("urmallPeople.sell.subtitle")}
      historyKey="urmall-people-sell"
      zClass="z-[1250]"
    >
      {published ? (
        <div className="mx-auto max-w-xl space-y-4 p-4 sm:p-6">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center">
            <CheckCircle2 size={36} className="mx-auto text-emerald-600" />
            <p className="mt-2 text-lg font-black text-emerald-950">{t("urmallPeople.sell.publishedTitle")}</p>
            <p className="mt-1 text-sm font-semibold leading-6 text-emerald-900">
              {t("urmallPeople.sell.publishedBody", { days: PEOPLE_RULES.listingDays })}
            </p>
          </div>
          <button type="button" onClick={() => setShareOpen(true)} className={`${primaryButtonClass} w-full`}>
            <Share2 size={17} /> {t("urmallPeople.share.toExplore")}
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => { setPublished(null); setDraft(draftFrom(null)); }} className={secondaryButtonClass}>
              {t("urmallPeople.sell.sellAnother")}
            </button>
            <button type="button" onClick={() => { onClose?.(); onOpenMyListings?.(); }} className={darkButtonClass}>
              {t("urmallPeople.mine.title")}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="mx-auto max-w-xl space-y-5 p-4 pb-10 sm:p-6">
          <p className="rounded-2xl border border-emerald-100 bg-white p-3 text-sm font-semibold leading-6 text-gray-600">
            {t("urmallPeople.sell.intro", { days: PEOPLE_RULES.listingDays })}
          </p>

          <section>
            <FieldLabel hint={t("urmallPeople.sell.photosHint", { count: PEOPLE_RULES.maxPhotos })}>{t("urmallPeople.sell.photos")}</FieldLabel>
            <div className={`grid grid-cols-3 gap-2 rounded-2xl ${invalid("photos") ? "ring-2 ring-red-300" : ""}`}>
              {draft.photos.map((photo, index) => (
                <div key={photo.key} className="relative aspect-square overflow-hidden rounded-xl border border-gray-200 bg-gray-100">
                  <img src={photo.url} alt="" className="h-full w-full object-cover" />
                  {index === 0 ? (
                    <span className="absolute bottom-1 left-1 rounded-md bg-gray-950/80 px-1.5 py-0.5 text-[10px] font-black text-white">{t("urmallPeople.sell.cover")}</span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => removePhoto(photo.key)}
                    className="absolute right-1 top-1 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white/90 text-gray-700 shadow-sm"
                    aria-label={t("urmallPeople.sell.removePhoto")}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              {draft.photos.length < PEOPLE_RULES.maxPhotos ? (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="kt-pressable flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/60 text-emerald-700"
                >
                  {draft.photos.length ? <ImagePlus size={22} /> : <Camera size={22} />}
                  <span className="text-xs font-black">{t("urmallPeople.sell.addPhotos")}</span>
                </button>
              ) : null}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              {...imageSelection(PEOPLE_RULES.maxPhotos, draft.photos.length)}
              className="hidden"
              onChange={(event) => {
                addPhotos(event.target.files);
                event.target.value = "";
              }}
            />
          </section>

          <label className="block">
            <FieldLabel>{t("urmallPeople.sell.itemTitle")}</FieldLabel>
            <input
              value={draft.title}
              maxLength={PEOPLE_RULES.titleMax}
              onChange={(event) => patch({ title: event.target.value })}
              placeholder={t("urmallPeople.sell.itemTitlePlaceholder")}
              className={`${inputClass} ${invalid("title") ? "border-red-300" : ""}`}
            />
          </label>

          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
            <label className="block">
              <FieldLabel hint={activeCurrencyCode()}>{t("urmallPeople.sell.price")}</FieldLabel>
              <input
                value={draft.price}
                inputMode="decimal"
                onChange={(event) => patch({ price: event.target.value.replace(/[^\d.]/g, "") })}
                placeholder="0"
                className={`${inputClass} ${invalid("price") ? "border-red-300" : ""}`}
              />
            </label>
            <label className="flex h-11 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-black text-gray-800">
              <input
                type="checkbox"
                checked={draft.negotiable}
                onChange={(event) => patch({ negotiable: event.target.checked })}
                className="h-4 w-4 accent-emerald-600"
              />
              {t("urmallPeople.sell.negotiable")}
            </label>
          </div>

          <section>
            <FieldLabel>{t("urmallPeople.sell.condition")}</FieldLabel>
            <ChoiceChips options={conditionOptions} value={draft.condition} onChange={(value) => patch({ condition: value })} />
          </section>

          <section>
            <FieldLabel>{t("urmallPeople.sell.category")}</FieldLabel>
            <div className={invalid("category") ? "rounded-2xl ring-2 ring-red-300 ring-offset-2" : ""}>
              <ChoiceChips options={categoryOptions} value={draft.category} onChange={(value) => patch({ category: value })} />
            </div>
          </section>

          <label className="block">
            <FieldLabel hint={t("urmallPeople.sell.optional")}>{t("urmallPeople.sell.description")}</FieldLabel>
            <textarea
              rows={4}
              value={draft.description}
              maxLength={PEOPLE_RULES.descriptionMax}
              onChange={(event) => patch({ description: event.target.value })}
              placeholder={t("urmallPeople.sell.descriptionPlaceholder")}
              className={textareaClass}
            />
          </label>

          <label className="block">
            <FieldLabel>{t("urmallPeople.sell.area")}</FieldLabel>
            <div className="flex gap-2">
              <input
                value={draft.locationLabel}
                maxLength={120}
                onChange={(event) => patch({ locationLabel: event.target.value })}
                placeholder={t("urmallPeople.sell.areaPlaceholder")}
                className={inputClass}
              />
              <button type="button" onClick={useMyLocation} className="kt-pressable inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-black text-emerald-700">
                <MapPin size={15} /> {t("urmallPeople.sell.useMyArea")}
              </button>
            </div>
            <p className="mt-1.5 text-xs font-semibold text-gray-500">{t("urmallPeople.sell.areaHint")}</p>
          </label>

          <InlineError message={error} />

          <button type="submit" disabled={saving} className={`${primaryButtonClass} w-full`}>
            {saving ? t("urmallPeople.sell.publishing") : editing ? t("urmallPeople.sell.save") : t("urmallPeople.sell.publish")}
          </button>
          <p className="text-center text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.sell.rulesNote")}</p>
        </form>
      )}
      <ShareToExploreSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        card={shareCard}
        defaultText={published ? t("urmallPeople.share.itemText", { title: published.title }) : ""}
        onShared={() => {
          setShareOpen(false);
          onClose?.();
        }}
      />
      {listingCaution}
    </PeoplePanel>
  );
}
