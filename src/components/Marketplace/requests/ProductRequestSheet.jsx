// "Request a product": name, category, an optional photo and the buyer's
// phone (prefilled, as in the business and transport company forms). Sent to
// shops in that category, nearest first.
import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Send, X } from "lucide-react";

import DialCodeInput from "../../shared/DialCodeInput";
import { FieldLabel, InlineError, PeopleSheet, inputClass, primaryButtonClass, secondaryButtonClass } from "../people/peopleUi";
import { BUSINESS_CATEGORIES } from "../../../Backend/services/marketplace/sellerRegistrationService";
import { fetchMyDefaultServicePhone, peoplePhotoUploads } from "../../../Backend/services/marketplace/peopleMarketService";
import { useEarlyUploads } from "../../../Backend/hooks/useEarlyUploads";
import { createProductRequest } from "../../../Backend/services/marketplace/productRequestService";
import { PRODUCT_REQUEST_RULES, validateProductRequestDraft } from "../../../Backend/services/marketplace/productRequestRules.js";
import { ensureBuyerLocation, readCachedBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { getCountryPhoneHint, validateInternationalPhone } from "../../../data/globalCountryProfiles";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";

const EMPTY = { name: "", category: "", phone: "", photoFile: null, productId: "" };

export default function ProductRequestSheet({ open, prefill = null, onClose, onOpenMine }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(EMPTY);
  const [phoneCountry, setPhoneCountry] = useState("");
  const [photoPreview, setPhotoPreview] = useState("");
  const [invalid, setInvalid] = useState([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);
  const photoRef = useRef(null);
  // Sent as soon as it is picked, so the request itself goes at once.
  useEarlyUploads(open && !sent ? peoplePhotoUploads([{ file: draft.photoFile }], PRODUCT_REQUEST_RULES.photoFolder) : []);

  // A fresh form each time it opens, with the search words or the product
  // filled in, and the phone the person signed up with.
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const category = BUSINESS_CATEGORIES.find((item) => item.toLowerCase() === String(prefill?.category || "").toLowerCase()) || "";
    setDraft({ ...EMPTY, name: String(prefill?.name || "").slice(0, 120), category, productId: prefill?.productId || "" });
    setInvalid([]);
    setError("");
    setSent(null);
    setPhotoPreview("");
    fetchMyDefaultServicePhone()
      .then(({ phone, countryIso }) => {
        if (!alive) return;
        if (countryIso) setPhoneCountry((current) => current || countryIso);
        if (phone) setDraft((current) => (current.phone ? current : { ...current, phone }));
      })
      .catch(() => {});
    // Warm the location up without a prompt; sending may ask for it.
    ensureBuyerLocation().catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, prefill]);

  useEffect(() => () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  function patch(next) {
    setDraft((current) => ({ ...current, ...next }));
    setInvalid((current) => current.filter((field) => !(field in next)));
  }

  function pickPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !file.type?.startsWith("image/")) return;
    setPhotoPreview(URL.createObjectURL(file));
    patch({ photoFile: file });
  }

  function removePhoto() {
    setPhotoPreview("");
    patch({ photoFile: null });
  }

  async function send() {
    const phoneValid = validateInternationalPhone(draft.phone, phoneCountry).valid;
    const found = validateProductRequestDraft(draft, { phoneValid });
    setInvalid(found);
    if (found.length) {
      setError(t(found[0] === "name" ? "productRequests.errorName" : found[0] === "category" ? "productRequests.errorCategory" : "productRequests.errorPhone"));
      return;
    }
    setSending(true);
    setError("");
    try {
      // Nearby shops come first, so ask for the location now if it is not known.
      if (!readCachedBuyerLocation()) await ensureBuyerLocation({ askPermission: true }).catch(() => {});
      const result = await createProductRequest({ ...draft, location: readCachedBuyerLocation() });
      setSent({ ...result, category: draft.category });
    } catch (err) {
      setError(inlineErrorMessage(err, t("productRequests.errorGeneric")));
    } finally {
      setSending(false);
    }
  }

  const has = (field) => invalid.includes(field);

  return (
    <PeopleSheet open={open} onClose={onClose} labelledBy="urmall-product-request-title" eyebrow="UrMall" title={t("productRequests.formTitle")}>
      {sent ? (
        <div className="mt-4 space-y-4 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
            <CheckCircle2 size={30} />
          </span>
          <div>
            <p className="text-lg font-black text-gray-950">{t("productRequests.sentTitle")}</p>
            <p className="mt-1 text-sm font-semibold leading-6 text-gray-600">
              {sent.sent > 0
                ? t("productRequests.sentBody", { count: sent.sent })
                : t("productRequests.sentNone", { category: sent.category })}
            </p>
            <p className="mt-1 text-xs font-bold text-gray-400">{t("productRequests.openFor")}</p>
          </div>
          <button type="button" onClick={onOpenMine} className={`${primaryButtonClass} w-full`}>{t("productRequests.myRequests")}</button>
        </div>
      ) : (
        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <label className="block">
            <FieldLabel>{t("productRequests.name")}</FieldLabel>
            <input
              value={draft.name}
              maxLength={120}
              onChange={(event) => patch({ name: event.target.value })}
              placeholder={t("productRequests.namePlaceholder")}
              aria-invalid={has("name") ? "true" : undefined}
              className={`${inputClass} ${has("name") ? "border-red-300" : ""}`}
            />
          </label>

          <label className="block">
            <FieldLabel>{t("productRequests.category")}</FieldLabel>
            <select
              value={draft.category}
              onChange={(event) => patch({ category: event.target.value })}
              aria-invalid={has("category") ? "true" : undefined}
              className={`${inputClass} ${has("category") ? "border-red-300" : ""} ${draft.category ? "" : "text-gray-400"}`}
            >
              <option value="">{t("productRequests.categoryPlaceholder")}</option>
              {BUSINESS_CATEGORIES.map((category) => (
                <option key={category} value={category}>{category}</option>
              ))}
            </select>
          </label>

          <section>
            <FieldLabel hint={t("productRequests.optional")}>{t("productRequests.photo")}</FieldLabel>
            <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />
            {photoPreview ? (
              <div className="relative h-28 w-28 overflow-hidden rounded-xl border border-gray-200 bg-gray-50">
                <img src={photoPreview} alt="" className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={removePhoto}
                  aria-label={t("productRequests.removePhoto")}
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-gray-950/70 text-white"
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => photoRef.current?.click()} className={`${secondaryButtonClass} w-full border-dashed`}>
                <Camera size={17} /> {t("productRequests.addPhoto")}
              </button>
            )}
          </section>

          <section>
            <FieldLabel hint={t("productRequests.phoneHint")}>{t("productRequests.phone")}</FieldLabel>
            <DialCodeInput
              type="tel"
              dialCountry={phoneCountry}
              value={draft.phone}
              onChange={(event) => patch({ phone: event.target.value })}
              placeholder={getCountryPhoneHint(phoneCountry)}
              aria-invalid={has("phone") ? "true" : undefined}
              className={`${inputClass} ${has("phone") ? "border-red-300" : ""}`}
            />
          </section>

          <InlineError message={error} />

          <button type="submit" disabled={sending} className={`${primaryButtonClass} w-full`}>
            <Send size={17} /> {sending ? t("productRequests.sending") : t("productRequests.send")}
          </button>
          <p className="text-center text-xs font-bold text-gray-400">{t("productRequests.openFor")}</p>
        </form>
      )}
    </PeopleSheet>
  );
}
