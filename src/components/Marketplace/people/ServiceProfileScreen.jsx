import { optimizeImageFile } from "../../../Backend/services/marketplace/imageOptimization";
import { serviceSkills } from "../../../Backend/services/marketplace/otherSkills";
import { imageSelection } from "../../../Backend/services/media/imageSelection";
import { useEarlyUploads } from "../../../Backend/hooks/useEarlyUploads";
// "Offer a service": a Service profile on the person's own account. No business
// needed; an admin checks the ID document before the profile goes live.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  Camera,
  Clock3,
  FileCheck2,
  ImagePlus,
  LoaderCircle,
  MapPin,
  PauseCircle,
  PlayCircle,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import {
  activeCurrencyCode,
  deleteMyServiceProfile,
  fetchMyServiceProfile,
  fetchServiceCategories,
  fetchMyDefaultServicePhone,
  fetchServicesAreaSummary,
  peoplePhotoUploads,
  removePeopleMarketPhotos,
  removeServiceDocument,
  saveMyServiceProfile,
  serviceCertificateLabel,
  serviceTradeLabels,
  setMyServiceProfilePaused,
  uploadPeopleMarketPhoto,
  uploadServiceDocument,
} from "../../../Backend/services/marketplace/peopleMarketService";
import { OTHER_SKILL_KEY, PEOPLE_MAX_SERVICE_TRADES, PRICING_TYPES, WEEK_DAYS, isEarlyProviderArea, serviceTradeCount, validateServiceDraft } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { getCountryPhoneHint, validateInternationalPhone } from "../../../data/globalCountryProfiles";
import DialCodeInput from "../../shared/DialCodeInput";
import { rememberBuyerPlaceAt } from "../../../Backend/utils/buyerLocationContext";
import { getPassengerPosition } from "../../services/passengerPosition";
import { showToast } from "../../../Backend/services/toastService";
import { inlineErrorMessage, shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import {
  ChoiceChips,
  FieldLabel,
  InlineError,
  LoadRetry,
  PeoplePanel,
  PeopleSheet,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  textareaClass,
} from "./peopleUi";
import ShareToExploreSheet from "./ShareToExploreSheet";
import { serviceCategoryIcon } from "./serviceIcons";
import { ProviderPortfolioThumb } from "./ServicesMarketplace";
import { useListingCautionGate } from "../shared/useListingCautionGate";
import { serviceProfileNeedsCaution } from "../shared/listingCaution";

const MAX_PORTFOLIO = 8;
// The certificate picker's "Other" (not a trade key).
const CERT_OTHER = "__other";

// A new profile starts with no area: the saved device location can be hours
// old or a rough network guess (it named Sumaila Town for someone in Lumley).
// "Use my area" takes a fresh fix.
function emptyDraft() {
  return {
    categories: [],
    otherSkills: "",
    phone: "",
    bio: "",
    pricingType: "quote",
    rate: "",
    availableDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
    languages: "",
    portfolio: [],
    areaLabel: "",
    latitude: null,
    longitude: null,
    radiusKm: 15,
    teachesChildren: false,
  };
}

function draftFromProfile(profile) {
  if (!profile) return emptyDraft();
  return {
    categories: profile.categories,
    otherSkills: profile.otherSkills || "",
    phone: profile.phone || "",
    bio: profile.bio,
    pricingType: profile.pricingType,
    rate: profile.rate == null ? "" : String(profile.rate),
    availableDays: profile.availableDays,
    languages: profile.languages.join(", "),
    portfolio: profile.portfolioUrls.map((url) => ({ url, key: url })),
    areaLabel: profile.areaLabel,
    latitude: profile.latitude,
    longitude: profile.longitude,
    radiusKm: profile.radiusKm,
    teachesChildren: profile.teachesChildren,
  };
}

export default function ServiceProfileScreen({ open, onClose, onOpenJobs }) {
  useI18n();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmListing, listingCaution] = useListingCautionGate();
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [problems, setProblems] = useState([]);
  const [area, setArea] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Share to Explore opens a preview of the post first.
  const [shareOpen, setShareOpen] = useState(false);
  const portfolioRef = useRef(null);
  const previews = useRef(new Set());
  useEffect(() => {
    const active = new Set(draft.portfolio.map((photo) => photo.url));
    for (const url of previews.current) {
      if (!active.has(url)) {
        URL.revokeObjectURL(url);
        previews.current.delete(url);
      }
    }
  }, [draft.portfolio]);
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  // Work photos go up as soon as they are picked, so Save has little left to
  // wait for.
  useEarlyUploads(open && editing ? peoplePhotoUploads(draft.portfolio, "services") : []);
  // The "Photos of your work" field, scrolled to from "Add photos".
  const portfolioSectionRef = useRef(null);
  const [uploading, setUploading] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [skill, setSkill] = useState("");
  const skills = serviceSkills(draft.otherSkills);
  const combined = serviceSkills(draft.otherSkills, skill);
  // Each skill added under "Other skills" is one of the 4, like a tapped trade.
  const tradesUsed = serviceTradeCount(draft.categories, draft.otherSkills);
  const tradesLeft = Math.max(0, PEOPLE_MAX_SERVICE_TRADES - tradesUsed);
  // "Other skills" itself holds the place of the first skill typed.
  const skillsFull = skills.length > 0 && !tradesLeft;
  const skillsTooMany = serviceTradeCount(draft.categories, combined.join(", ")) > PEOPLE_MAX_SERVICE_TRADES;
  const busy = saving || preparing || Boolean(uploading);
  const idRef = useRef(null);
  const certRef = useRef(null);
  const [certCategory, setCertCategory] = useState("");
  const [locating, setLocating] = useState(false);
  // "Other": a certificate for something besides the chosen trades, named here.
  const [certTitle, setCertTitle] = useState("");
  const certIsOther = certCategory === CERT_OTHER;
  const certReady = certIsOther ? Boolean(certTitle.trim()) : Boolean(certCategory);
  // The phone field starts with the number the person signed up with, in
  // that number's country, as in the business and transport company forms.
  const [phoneCountry, setPhoneCountry] = useState("");

  async function load() {
    setLoading(true);
    try {
      const [mine, cats] = await Promise.all([fetchMyServiceProfile(), fetchServiceCategories()]);
      setProfile(mine.profile);
      setDocuments(mine.documents);
      setCategories(cats);
      const nextDraft = draftFromProfile(mine.profile);
      setSkill("");
      setDraft(nextDraft);
      if (!nextDraft.phone) {
        fetchMyDefaultServicePhone()
          .then(({ phone, countryIso }) => {
            if (countryIso) setPhoneCountry((current) => current || countryIso);
            if (phone) setDraft((current) => (current.phone ? current : { ...current, phone }));
          })
          .catch(() => {});
      }
      setEditing(!mine.profile || ["draft", "rejected"].includes(mine.profile.status));
      setError("");
      setLoadFailed(false);
    } catch (err) {
      setError(inlineErrorMessage(err, t("urmallPeople.errors.load")));
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    load();
  }, [open]);

  useEffect(() => {
    if (!open || draft.latitude == null) return;
    let alive = true;
    fetchServicesAreaSummary({ latitude: draft.latitude, longitude: draft.longitude }).then((summary) => {
      if (alive) setArea(summary);
    });
    return () => {
      alive = false;
    };
  }, [draft.latitude, draft.longitude, open]);

  const categoryOptions = useMemo(
    () => categories.map((cat) => ({ value: cat.key, label: t(`urmallPeople.serviceCategories.${cat.key}`), icon: serviceCategoryIcon(cat.key) })),
    [categories],
  );
  const childCategories = new Set(categories.filter((cat) => cat.involves_children).map((cat) => cat.key));
  const certCategories = categories.filter((cat) => draft.categories.includes(cat.key));
  const idDocument = documents.find((doc) => doc.kind === "id" && doc.status !== "rejected");
  const status = profile?.status || "new";

  const canAddSkill = !skillsTooMany && combined.length > skills.length && combined.join(", ").length <= 120;
  function addSkill() {
    if (!canAddSkill) return;
    patch({ otherSkills: combined.join(", ") });
    setSkill("");
    setProblems((current) => current.filter((key) => key !== "otherSkills"));
    setError("");
  }

  function chooseTrades(value) {
    // Tapped off and on again, "Other skills" keeps the skills that still fit.
    const back = value.includes(OTHER_SKILL_KEY) && !draft.categories.includes(OTHER_SKILL_KEY);
    const room = PEOPLE_MAX_SERVICE_TRADES - value.filter((key) => key !== OTHER_SKILL_KEY).length;
    patch({ categories: value, ...(back ? { otherSkills: skills.slice(0, room).join(", ") } : {}) });
  }

  function patch(next) {
    setDraft((current) => ({ ...current, ...next }));
  }

  // A fresh fix from the phone (precise asked for, as UrRide does), then the
  // neighbourhood there. It used to reuse a location up to 6 hours old.
  async function useMyLocation() {
    if (locating) return;
    setLocating(true);
    try {
      const position = await getPassengerPosition({ prompt: true, fresh: true }).catch(() => null);
      if (!position || position.source !== "device") {
        showToast(t("urmallPeople.toast.noLocation"), "info");
        return;
      }
      const place = await rememberBuyerPlaceAt(position.latitude, position.longitude);
      setDraft((current) => ({
        ...current,
        areaLabel: place?.community || place?.city || place?.region || current.areaLabel,
        latitude: position.latitude,
        longitude: position.longitude,
      }));
    } finally {
      setLocating(false);
    }
  }

  async function addPortfolio(fileList) {
    if (busy) return;
    const files = Array.from(fileList || []).filter((file) => file.type.startsWith("image/"))
      .slice(0, Math.max(0, MAX_PORTFOLIO - draft.portfolio.length));
    if (!files.length) return;
    setPreparing(true);
    try {
      // Process sequentially so a full selection only decodes one original at a time.
      for (const original of files) {
        const file = await optimizeImageFile(original, "post");
        if (!portfolioRef.current) break;
        const url = URL.createObjectURL(file);
        previews.current.add(url);
        const added = { file, url, key: url };
        setDraft((current) => ({ ...current, portfolio: [...current.portfolio, added] }));
      }
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.uploadFailed")), "danger");
    } finally {
      setPreparing(false);
    }
  }

  async function addDocument(file, kind) {
    if (!file || busy || (kind === "id" && idDocument)) return;
    setUploading(kind);
    if (kind === "id") setError("");
    try {
      const doc = await uploadServiceDocument(file, {
        kind,
        categoryKey: kind === "certificate" && !certIsOther ? certCategory : null,
        certificateTitle: kind === "certificate" && certIsOther ? certTitle : "",
      });
      if (kind === "certificate") {
        setCertCategory("");
        setCertTitle("");
      }
      setDocuments((current) => [doc, ...current]);
      if (kind !== "id") showToast(t("urmallPeople.service.docAdded"), "success");
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.uploadFailed")), "danger");
    } finally {
      setUploading("");
    }
  }

  async function save(submit) {
    if (busy) return;
    const payload = {
      ...draft,
      otherSkills: combined.join(", "),
      languages: draft.languages.split(",").map((item) => item.trim()).filter(Boolean),
      currency: profile?.currency || activeCurrencyCode(),
    };
    const found = validateServiceDraft(payload);
    if (!validateInternationalPhone(draft.phone, phoneCountry).valid) found.push("phone");
    setProblems(found);
    if (found.length) {
      setError(t(`urmallPeople.service.problem.${found[0]}`));
      return;
    }
    if (submit && !idDocument) {
      setError(t("urmallPeople.errors.idRequired"));
      return;
    }
    // Sending the profile for its ID check: the UrMall caution card first.
    if (serviceProfileNeedsCaution(submit, profile?.status) && !(await confirmListing("service"))) return;
    setSaving(true);
    setError("");
    const uploaded = [];
    try {
      const portfolioUrls = [];
      for (const photo of draft.portfolio) {
        if (photo.file) {
          const url = await uploadPeopleMarketPhoto(photo.file, "services");
          uploaded.push(url);
          portfolioUrls.push(url);
        } else {
          portfolioUrls.push(photo.url);
        }
      }
      const saved = await saveMyServiceProfile({ ...payload, portfolioUrls }, { submit, existingStatus: profile?.status || "" });
      if (profile) {
        const kept = new Set(portfolioUrls);
        await removePeopleMarketPhotos(profile.portfolioUrls.filter((url) => !kept.has(url)));
      }
      setProfile(saved);
      setSkill("");
      setDraft(draftFromProfile(saved));
      setEditing(false);
      showToast(submit ? t("urmallPeople.toast.submitted") : t("urmallPeople.toast.saved"), "success");
    } catch (err) {
      await removePeopleMarketPhotos(uploaded);
      setError(inlineErrorMessage(err, t("urmallPeople.errors.save")));
    } finally {
      setSaving(false);
    }
  }

  async function togglePause() {
    try {
      await setMyServiceProfilePaused(status === "live");
      await load();
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.notSaved")), "danger");
    }
  }

  async function removeProfile() {
    setConfirmDelete(false);
    try {
      await deleteMyServiceProfile();
      await removePeopleMarketPhotos(profile?.portfolioUrls || []);
      showToast(t("urmallPeople.service.deleted"), "success");
      onClose?.();
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.notDeleted")), "danger");
    }
  }

  const profileTrades = profile ? serviceTradeLabels(profile).join(", ") : "";
  const shareCard = profile
    ? { kind: "service", id: profile.userId, title: profileTrades, imageUrl: profile.portfolioUrls[0] || "", imageUrls: profile.portfolioUrls.slice(0, 4) }
    : null;
  const shareText = profile
    ? t("urmallPeople.share.serviceText", { trade: profileTrades, area: profile.areaLabel || t("urmallPeople.service.yourArea") })
    : "";

  const invalid = (key) => problems.includes(key);

  return (
    <PeoplePanel
      open={open}
      onClose={onClose}
      title={profile ? t("urmallPeople.service.myTitle") : t("urmallPeople.service.title")}
      subtitle={t("urmallPeople.service.subtitle")}
      historyKey="urmall-service-profile"
      zClass="z-[1250]"
    >
      <div className="mx-auto max-w-xl space-y-5 p-4 pb-10 sm:p-6">
        {loading ? (
          <div className="space-y-3">{[1, 2, 3].map((key) => <div key={key} className="h-24 animate-pulse rounded-2xl bg-gray-200" />)}</div>
        ) : (
          <>
            {profile ? <StatusCard profile={profile} onPause={togglePause} onShare={() => setShareOpen(true)} onJobs={onOpenJobs} onEdit={() => setEditing(true)} editing={editing} /> : (
              <p className="rounded-2xl border border-emerald-100 bg-white p-3 text-sm font-semibold leading-6 text-gray-600">{t("urmallPeople.service.intro")}</p>
            )}

            {/* The provider sees the work photos customers see, or a nudge to
                add some (none showed here, so a profile without any went
                unnoticed). */}
            {profile && !editing ? (
              <section className="rounded-2xl border border-gray-200 bg-white p-3">
                <p className="text-sm font-black text-gray-950">{t("urmallPeople.service.portfolio")}</p>
                {profile.portfolioUrls.length ? (
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    {profile.portfolioUrls.map((url) => <ProviderPortfolioThumb key={url} url={url} />)}
                  </div>
                ) : (
                  <p className="mt-1 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.service.workNudge")}</p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditing(true);
                    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
                      portfolioSectionRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
                    }));
                  }}
                  className={`${secondaryButtonClass} mt-3 w-full`}
                >
                  <ImagePlus size={16} /> {profile.portfolioUrls.length ? t("urmallPeople.service.changeWork") : t("urmallPeople.provider.addWork")}
                </button>
              </section>
            ) : null}

            {area && isEarlyProviderArea(area) && (!profile || editing) ? (
              <p className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm font-semibold leading-6 text-teal-950">
                {t("urmallPeople.service.earlyArea", { area: draft.areaLabel || t("urmallPeople.service.yourArea") })}
              </p>
            ) : null}

            {editing ? (
              <form onSubmit={(event) => { event.preventDefault(); save(!profile || ["draft", "rejected"].includes(status)); }} className="space-y-5">
                <section>
                  <FieldLabel hint={`${t("urmallPeople.service.tradesHint")} · ${tradesUsed}/${PEOPLE_MAX_SERVICE_TRADES}`}>{t("urmallPeople.service.trades")}</FieldLabel>
                  <div className={invalid("categories") ? "rounded-2xl ring-2 ring-red-300 ring-offset-2" : ""}>
                    <ChoiceChips options={categoryOptions} value={draft.categories} multiple max={draft.categories.length + tradesLeft} onChange={chooseTrades} />
                  </div>
                  {draft.categories.includes(OTHER_SKILL_KEY) ? (
                    <div className="mt-3">
                      <FieldLabel>{t("urmallPeople.service.otherSkills")}</FieldLabel>
                      <div className="flex gap-2">
                        <input
                          aria-label={t("urmallPeople.service.otherSkills")}
                          value={skill}
                          disabled={skillsFull && !skill}
                          maxLength={Math.max(0, 120 - skills.join(", ").length - (skills.length ? 2 : 0))}
                          autoFocus={!draft.otherSkills}
                          onChange={(event) => setSkill(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                              event.preventDefault();
                              addSkill();
                            }
                          }}
                          placeholder={t("urmallPeople.service.otherSkillsPlaceholder")}
                          className={`${inputClass} min-w-0 disabled:opacity-50 ${invalid("otherSkills") ? "border-red-300" : ""}`}
                        />
                        <button type="button" disabled={!canAddSkill} onClick={addSkill} className={`${secondaryButtonClass} shrink-0 disabled:opacity-40`}>
                          {t("urmallPeople.service.addSkill")}
                        </button>
                      </div>
                      {skillsFull || skillsTooMany ? (
                        <p role="status" className="mt-2 text-xs font-bold text-gray-500">{t("urmallPeople.service.problem.categoriesMany")}</p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {skills.map((item) => (
                          <button key={item} type="button" aria-label={`${t("urmallPeople.admin.remove")} ${item}`}
                            onClick={() => patch({ otherSkills: skills.filter((value) => value !== item).join(", ") })}
                            className="inline-flex max-w-full items-center gap-1 rounded-full bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                            <span className="break-all">{item}</span><X size={14} />
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </section>

                <section>
                  <FieldLabel hint={t("urmallPeople.service.phoneHint")}>{t("urmallPeople.service.phone")}</FieldLabel>
                  <DialCodeInput
                    type="tel"
                    dialCountry={phoneCountry}
                    value={draft.phone}
                    onChange={(event) => patch({ phone: event.target.value })}
                    placeholder={getCountryPhoneHint(phoneCountry)}
                    aria-invalid={invalid("phone") ? "true" : undefined}
                    className={`${inputClass} ${invalid("phone") ? "border-red-300" : ""}`}
                  />
                </section>

                <section>
                  <FieldLabel>{t("urmallPeople.service.pricing")}</FieldLabel>
                  <ChoiceChips options={PRICING_TYPES.map((value) => ({ value, label: t(`urmallPeople.pricing.${value}`) }))} value={draft.pricingType} onChange={(value) => patch({ pricingType: value })} />
                  {draft.pricingType !== "quote" ? (
                    <label className="mt-3 block">
                      <FieldLabel hint={activeCurrencyCode()}>{draft.pricingType === "hourly" ? t("urmallPeople.service.ratePerHour") : t("urmallPeople.service.rateFrom")}</FieldLabel>
                      <input value={draft.rate} inputMode="decimal" onChange={(event) => patch({ rate: event.target.value.replace(/[^\d.]/g, "") })} className={`${inputClass} ${invalid("rate") ? "border-red-300" : ""}`} />
                    </label>
                  ) : null}
                </section>

                <section>
                  <FieldLabel>{t("urmallPeople.service.area")}</FieldLabel>
                  <div className="flex gap-2">
                    <input value={draft.areaLabel} maxLength={120} onChange={(event) => patch({ areaLabel: event.target.value })} placeholder={t("urmallPeople.sell.areaPlaceholder")} className={`${inputClass} ${invalid("area") ? "border-red-300" : ""}`} />
                    <button type="button" disabled={locating} onClick={useMyLocation} className="kt-pressable inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-black text-emerald-700 disabled:opacity-60">
                      {locating ? <LoaderCircle size={15} className="animate-spin" /> : <MapPin size={15} />} {locating ? t("urmallPeople.service.locating") : t("urmallPeople.sell.useMyArea")}
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-gray-500">{draft.latitude == null ? t("urmallPeople.service.areaNeeded") : t("urmallPeople.service.areaSet")}</p>
                  <label className="mt-3 block">
                    <FieldLabel>{t("urmallPeople.service.radius", { km: draft.radiusKm })}</FieldLabel>
                    <input type="range" min={1} max={100} step={1} value={draft.radiusKm} onChange={(event) => patch({ radiusKm: Number(event.target.value) })} className="w-full accent-emerald-600" />
                  </label>
                </section>

                <section>
                  <FieldLabel>{t("urmallPeople.service.days")}</FieldLabel>
                  <ChoiceChips options={WEEK_DAYS.map((value) => ({ value, label: t(`urmallPeople.days.${value}`) }))} value={draft.availableDays} multiple onChange={(value) => patch({ availableDays: value })} />
                </section>

                <label className="block">
                  <FieldLabel hint={t("urmallPeople.sell.optional")}>{t("urmallPeople.service.bio")}</FieldLabel>
                  <textarea rows={4} maxLength={600} value={draft.bio} onChange={(event) => patch({ bio: event.target.value })} placeholder={t("urmallPeople.service.bioPlaceholder")} className={textareaClass} />
                </label>

                <label className="block">
                  <FieldLabel hint={t("urmallPeople.sell.optional")}>{t("urmallPeople.service.languages")}</FieldLabel>
                  <input value={draft.languages} onChange={(event) => patch({ languages: event.target.value })} placeholder={t("urmallPeople.service.languagesPlaceholder")} className={inputClass} />
                </label>

                <section ref={portfolioSectionRef}>
                  <FieldLabel hint={t("urmallPeople.service.portfolioHint", { count: MAX_PORTFOLIO })}>{t("urmallPeople.service.portfolio")}</FieldLabel>
                  <div className="grid grid-cols-4 gap-2">
                    {draft.portfolio.map((photo) => (
                      <div key={photo.key} className="relative aspect-square overflow-hidden rounded-xl border border-gray-200 bg-gray-100">
                        <img src={photo.url} alt="" className="h-full w-full object-cover" />
                        <button type="button" onClick={() => patch({ portfolio: draft.portfolio.filter((item) => item.key !== photo.key) })} className="absolute right-1 top-1 inline-flex h-6 w-6 items-center justify-center rounded-lg bg-white/90 text-gray-700" aria-label={t("urmallPeople.sell.removePhoto")}>
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    {draft.portfolio.length < MAX_PORTFOLIO ? (
                      <button type="button" disabled={busy} onClick={() => portfolioRef.current?.click()} className="kt-pressable flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/60 text-emerald-700">
                        {preparing ? <LoaderCircle className="animate-spin" size={20} /> : draft.portfolio.length ? <ImagePlus size={20} /> : <Camera size={20} />}
                      </button>
                    ) : null}
                  </div>
                  <input ref={portfolioRef} type="file" accept="image/*" {...imageSelection(MAX_PORTFOLIO, draft.portfolio.length, busy)} className="hidden" onChange={(event) => { addPortfolio(event.target.files); event.target.value = ""; }} />
                </section>

                <section className="rounded-2xl border border-gray-200 bg-white p-3">
                  <p className="flex items-center gap-2 text-sm font-black text-gray-950"><ShieldCheck size={16} className="text-emerald-700" /> {t("urmallPeople.service.idTitle")}</p>
                  <DocumentList documents={documents.filter((doc) => doc.kind === "id")} onRemove={async (doc) => { await removeServiceDocument(doc.id).catch(() => {}); setDocuments((current) => current.filter((item) => item.id !== doc.id)); }} />
                  <div role="status" aria-live="polite">
                    {uploading === "id" ? (
                      <p className="mt-3 flex items-center gap-2 text-sm font-bold text-gray-700">
                        <LoaderCircle size={16} className="animate-spin" /> {t("urmallPeople.service.uploadingId")}
                      </p>
                    ) : idDocument ? (
                      <p className="mt-3 flex items-center gap-2 text-sm font-bold text-emerald-700">
                        <FileCheck2 size={16} /> {t("urmallPeople.service.idUploaded")}
                      </p>
                    ) : null}
                  </div>
                  {!idDocument && uploading !== "id" ? (
                    <button type="button" disabled={busy} onClick={() => idRef.current?.click()} className={`${secondaryButtonClass} mt-3 w-full`}>
                      <Upload size={16} /> {t("urmallPeople.service.uploadId")}
                    </button>
                  ) : null}
                  <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.service.idBody")}</p>
                  <input ref={idRef} disabled={busy || Boolean(idDocument)} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => { addDocument(event.target.files?.[0], "id"); event.target.value = ""; }} />
                </section>

                {certCategories.length ? (
                  <section className="rounded-2xl border border-gray-200 bg-white p-3">
                    <p className="flex items-center gap-2 text-sm font-black text-gray-950"><BadgeCheck size={16} className="text-emerald-700" /> {t("urmallPeople.service.certTitle")}</p>
                    <p className="mt-1 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.service.certBody")}</p>
                    <DocumentList documents={documents.filter((doc) => doc.kind === "certificate")} onRemove={async (doc) => { await removeServiceDocument(doc.id).catch(() => {}); setDocuments((current) => current.filter((item) => item.id !== doc.id)); }} />
                    <div className="mt-3 flex gap-2">
                      <select value={certCategory} onChange={(event) => setCertCategory(event.target.value)} className={inputClass}>
                        <option value="">{t("urmallPeople.service.certFor")}</option>
                        {certCategories.map((cat) => <option key={cat.key} value={cat.key}>{t(`urmallPeople.serviceCategories.${cat.key}`)}</option>)}
                        <option value={CERT_OTHER}>{t("urmallPeople.service.certOther")}</option>
                      </select>
                      <button type="button" disabled={busy || !certReady} onClick={() => certRef.current?.click()} className="kt-pressable inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-gray-950 px-3 text-xs font-black text-white disabled:opacity-40">
                        <Upload size={14} /> {t("urmallPeople.service.uploadCert")}
                      </button>
                    </div>
                    {certIsOther ? (
                      <label className="mt-2 block">
                        <FieldLabel>{t("urmallPeople.service.certOtherName")}</FieldLabel>
                        <input value={certTitle} maxLength={80} autoFocus onChange={(event) => setCertTitle(event.target.value)} placeholder={t("urmallPeople.service.certOtherPlaceholder")} className={inputClass} />
                      </label>
                    ) : null}
                    <input ref={certRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => { addDocument(event.target.files?.[0], "certificate"); event.target.value = ""; }} />
                    {draft.categories.some((key) => childCategories.has(key)) ? (
                      <label className="mt-3 flex items-start gap-2 text-xs font-semibold leading-5 text-gray-600">
                        <input type="checkbox" checked={draft.teachesChildren} onChange={(event) => patch({ teachesChildren: event.target.checked })} className="mt-0.5 h-4 w-4 accent-emerald-600" />
                        <span>{t("urmallPeople.service.teachesChildren")}</span>
                      </label>
                    ) : null}
                  </section>
                ) : null}

                <InlineError message={error} />

                <div className="grid gap-2">
                  <button type="submit" disabled={busy} className={`${primaryButtonClass} w-full`}>
                    {saving ? t("urmallPeople.sell.publishing") : !profile || ["draft", "rejected"].includes(status) ? t("urmallPeople.service.submit") : t("urmallPeople.sell.save")}
                  </button>
                  {!profile || ["draft", "rejected"].includes(status) ? (
                    <button type="button" disabled={busy} onClick={() => save(false)} className={`${secondaryButtonClass} w-full`}>{t("urmallPeople.service.saveDraft")}</button>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => { setEditing(false); setSkill(""); setDraft(draftFromProfile(profile)); setError(""); }} className={`${secondaryButtonClass} w-full`}>{t("urmallPeople.common.cancel")}</button>
                  )}
                </div>
              </form>
            ) : (
              <>
                <InlineError message={error} />
                {loadFailed && !profile ? <LoadRetry onRetry={load} /> : null}
                {profile ? (
                  <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 text-xs font-black text-red-600">
                    <Trash2 size={14} /> {t("urmallPeople.service.delete")}
                  </button>
                ) : null}
              </>
            )}
          </>
        )}
      </div>

      <PeopleSheet open={confirmDelete} onClose={() => setConfirmDelete(false)} labelledBy="service-delete-title" eyebrow={t("urmallPeople.mine.deleteEyebrow")} title={t("urmallPeople.service.deleteTitle")}>
        <p className="mt-2 text-sm font-semibold leading-6 text-gray-600">{t("urmallPeople.service.deleteBody")}</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setConfirmDelete(false)} className={secondaryButtonClass}>{t("urmallPeople.common.cancel")}</button>
          <button type="button" onClick={removeProfile} className="kt-pressable inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 text-sm font-black text-white">
            <Trash2 size={16} /> {t("urmallPeople.mine.delete")}
          </button>
        </div>
      </PeopleSheet>
      <ShareToExploreSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        card={shareCard}
        defaultText={shareText}
        onShared={() => setShareOpen(false)}
      />
      {listingCaution}
    </PeoplePanel>
  );
}

function StatusCard({ profile, onPause, onShare, onJobs, onEdit, editing }) {
  const tone = {
    live: "border-emerald-200 bg-emerald-50 text-emerald-950",
    pending_review: "border-amber-200 bg-amber-50 text-amber-950",
    rejected: "border-red-200 bg-red-50 text-red-950",
    paused: "border-gray-200 bg-white text-gray-900",
    draft: "border-gray-200 bg-white text-gray-900",
  }[profile.status] || "border-gray-200 bg-white text-gray-900";
  return (
    <section className={`rounded-2xl border p-4 ${tone}`}>
      <p className="flex items-center gap-2 text-sm font-black">
        {profile.status === "pending_review" ? <Clock3 size={16} /> : <ShieldCheck size={16} />}
        {t(`urmallPeople.service.status.${profile.status}`)}
      </p>
      <p className="mt-1 text-xs font-semibold leading-5 opacity-90">
        {profile.status === "rejected" && profile.reviewNote ? profile.reviewNote : t(`urmallPeople.service.statusBody.${profile.status}`)}
      </p>
      {profile.status === "live" ? (
        <p className="mt-2 text-xs font-black">{t("urmallPeople.service.stats", { jobs: profile.completedJobs, rating: profile.ratingAvg.toFixed(1), count: profile.ratingCount })}</p>
      ) : null}
      {!editing ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={onEdit} className="kt-pressable inline-flex h-10 items-center justify-center rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-900">{t("urmallPeople.mine.edit")}</button>
          <button type="button" onClick={onJobs} className="kt-pressable inline-flex h-10 items-center justify-center rounded-xl bg-gray-950 px-3 text-xs font-black text-white">{t("urmallPeople.jobs.title")}</button>
          {["live", "paused"].includes(profile.status) ? (
            <button type="button" onClick={onPause} className="kt-pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-900">
              {profile.status === "live" ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
              {profile.status === "live" ? t("urmallPeople.service.pause") : t("urmallPeople.service.resume")}
            </button>
          ) : null}
          {profile.status === "live" ? (
            <button type="button" onClick={onShare} className="kt-pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white">
              <Share2 size={14} /> {t("urmallPeople.share.toExploreShort")}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function DocumentList({ documents, onRemove }) {
  if (!documents.length) return null;
  return (
    <ul className="mt-2 space-y-1.5">
      {documents.map((doc) => (
        <li key={doc.id} className="flex items-center gap-2 rounded-lg bg-gray-50 px-2.5 py-2 text-xs font-bold text-gray-700">
          <FileCheck2 size={14} className="shrink-0 text-emerald-700" />
          <span className="min-w-0 flex-1 truncate">
            {doc.kind === "certificate" ? `${serviceCertificateLabel(doc)} · ` : ""}
            {t(`urmallPeople.service.docStatus.${doc.status}`)}
          </span>
          {doc.status !== "approved" ? (
            <button type="button" onClick={() => onRemove(doc)} className="text-gray-400 hover:text-red-600" aria-label={t("urmallPeople.mine.delete")}>
              <X size={14} />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
