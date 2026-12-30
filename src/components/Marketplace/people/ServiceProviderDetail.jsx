import { imageSelection } from "../../../Backend/services/media/imageSelection";
import { useEarlyUploads } from "../../../Backend/hooks/useEarlyUploads";
// A service provider as a customer sees them: trades, labels, rating, price,
// area, work photos and reviews. "Request a quote" starts a job request.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, CalendarDays, Camera, ClipboardList, ImagePlus, Languages, Loader2, MapPin, MessageCircle, ShieldCheck, Star, X } from "lucide-react";

import { fetchServiceReviews, peoplePhotoUploads, removePeopleMarketPhotos, requestServiceJob, serviceTradeLabels, uploadPeopleMarketPhoto } from "../../../Backend/services/marketplace/peopleMarketService";
import { PEOPLE_RULES } from "../../../Backend/services/marketplace/peopleMarketRules";
import { startPeopleChat } from "../../../Backend/services/marketplace/peopleChat";
import { guardGuestAction } from "../../../Backend/services/guestModeService";
import { readCachedBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { showToast } from "../../../Backend/services/toastService";
import { inlineErrorMessage, shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import AppBackTab from "../../shared/AppBackTab";
import MediaGalleryViewer from "../../shared/MediaGalleryViewer";
import { ProfilePicture } from "../../shared/ProfilePictureFrames";
import useProfilePictures from "../../shared/useProfilePictures";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { ChoiceChips, FieldLabel, InlineError, PeopleSheet, inputClass, primaryButtonClass, secondaryButtonClass, textareaClass } from "./peopleUi";
import { ProviderPortfolioThumb } from "./ServicesMarketplace";
import { serviceCategoryIcon, serviceDistance, servicePriceLine } from "./serviceIcons";
import { useAiScreen } from "../../../Backend/services/ai/aiScreenContext";
import { KaiFilled, KaiHandoffNote, KaiTag } from "../../ai/KaiFilled";
import { kaiFilledKeys, useKaiFilled } from "../../ai/kaiFilledFields";

export default function ServiceProviderDetail({ provider, onClose, currentUserId = "", onOpenJobs, onManage, kaiQuote = null, onKaiQuoteUsed }) {
  useI18n();
  const [closing, setClosing] = useState(false);
  // Their KunThai profile picture: changed on their Explore profile, seen here.
  // This page stays mounted with nobody in it until someone is opened.
  const pictures = useProfilePictures({
    subject: provider?.id || "",
    name: provider?.businessName || provider?.person?.name || "",
    main: "photo",
    mainUrl: provider?.person?.avatarUrl,
    backKey: "urmall-service-picture",
  });
  const [reviews, setReviews] = useState([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const [request, setRequest] = useState({ category: "", description: "", preferredTime: "", areaLabel: "", photos: [] });
  // Photos of the job go up as soon as they are picked, so the request itself
  // goes at once; the provider sees them only after Send.
  const photoInputRef = useRef(null);
  useEarlyUploads(requestOpen ? peoplePhotoUploads(request.photos, "jobs") : []);
  const previewsRef = useRef([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // Message opens a drafted message to read and change before it is sent
  // (it used to send a greeting at once). While the chat opens, the tapped
  // button spins and further taps do nothing (each used to start another
  // chat and greeting). openingChat: "send" | "open" | "".
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [openingChat, setOpeningChat] = useState("");
  const openingChatRef = useRef(false);
  // The work photo shown full screen (-1: none).
  const [workIndex, setWorkIndex] = useState(-1);
  // The fields KAI filled keep a gold outline and a "KAI" tag until changed.
  const kai = useKaiFilled();
  const { mark: markKai, drop: dropKai, clear: clearKai } = kai;
  const open = Boolean(provider);
  const mine = Boolean(provider && currentUserId && provider.userId === currentUserId);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!provider?.userId) return undefined;
    setClosing(false);
    let alive = true;
    fetchServiceReviews(provider.userId).then((rows) => alive && setReviews(rows));
    const cached = readCachedBuyerLocation();
    previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewsRef.current = [];
    setRequest({ category: provider.categories[0] || "", description: "", preferredTime: "", areaLabel: cached?.city || "", photos: [] });
    setMessageOpen(false);
    setMessageText(t("urmallPeople.chat.defaultService", { trade: provider.categories[0] ? t(`urmallPeople.serviceCategories.${provider.categories[0]}`) : "" }));
    clearKai();
    return () => {
      alive = false;
    };
  }, [provider?.userId, provider?.categories, clearKai]);

  // KAI's floating chat can request a quote from the provider on screen
  // ("Help me request a quote" runs its guided questions).
  useAiScreen(
    () => (provider?.userId ? {
      id: `urmall-service-provider-${provider.userId}`,
      title: `UrMall service provider — ${String(provider.businessName || provider.person?.name || "").slice(0, 50)}`,
      ...(mine ? {} : { quote: { provider: () => provider } }),
      describe: () => [
        `Service provider: ${provider.businessName || provider.person?.name || ""}`,
        `Services: ${provider.categories.join(", ")}`,
        `Area: ${provider.areaLabel || "not given"}; covers ${provider.radiusKm} km`,
        `Rating: ${provider.ratingCount ? `${provider.ratingAvg.toFixed(1)} from ${provider.ratingCount} reviews` : "new"}; jobs done: ${provider.completedJobs}`,
        `Price: ${provider.pricingType === "quote" || provider.rate == null ? "by quote" : `${provider.pricingType} ${provider.rate} ${provider.currency}`}`,
        provider.bio ? `About: ${String(provider.bio).slice(0, 400)}` : "",
      ].filter(Boolean).join("\n"),
    } : null),
    { enabled: open },
  );

  // KAI's guided request arrives filled in: the form opens with its answers,
  // and the person taps Send.
  const appliedKaiQuoteRef = useRef("");
  useEffect(() => {
    if (!open || !kaiQuote?.key || appliedKaiQuoteRef.current === kaiQuote.key) return;
    if (provider.userId !== kaiQuote.providerId || mine) return;
    appliedKaiQuoteRef.current = kaiQuote.key;
    const answers = kaiQuote.request || {};
    setRequest((current) => ({
      category: provider.categories.includes(answers.category) ? answers.category : current.category,
      description: answers.description || current.description,
      preferredTime: answers.preferredTime || current.preferredTime,
      areaLabel: answers.areaLabel || current.areaLabel,
      // Photos the person picked in the chat arrive as files.
      photos: Array.isArray(answers.photos) && answers.photos.length
        ? photoItems(answers.photos, PEOPLE_RULES.maxJobPhotos).map((photo) => ({ ...photo, kai: true }))
        : current.photos,
    }));
    markKai([
      ...(provider.categories.length > 1 && provider.categories.includes(answers.category) ? ["category"] : []),
      ...kaiFilledKeys(answers, ["description", "preferredTime", "areaLabel"]),
    ]);
    setError("");
    setRequestOpen(true);
    onKaiQuoteUsed?.();
  }, [open, kaiQuote, provider?.userId, provider?.categories, mine, onKaiQuoteUsed, markKai]);

  // Previews are released when the screen goes away.
  useEffect(() => () => {
    previewsRef.current.forEach((url) => URL.revokeObjectURL(url));
    previewsRef.current = [];
  }, []);

  function photoItems(files, room) {
    return Array.from(files || [])
      .filter((file) => String(file?.type || "").startsWith("image/") || /\.hei[cf]$/i.test(file?.name || ""))
      .slice(0, Math.max(0, room))
      .map((file) => {
        const url = URL.createObjectURL(file);
        previewsRef.current.push(url);
        return { file, url, key: `${file.name}-${file.size}-${Math.random()}` };
      });
  }

  function addPhotos(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setRequest((current) => {
      const room = PEOPLE_RULES.maxJobPhotos - current.photos.length;
      if (files.length > room) showToast(t("urmallPeople.toast.photosMax", { count: PEOPLE_RULES.maxJobPhotos }), "info");
      return { ...current, photos: [...current.photos, ...photoItems(files, room)] };
    });
  }

  function removePhoto(key) {
    setRequest((current) => ({ ...current, photos: current.photos.filter((photo) => photo.key !== key) }));
  }

  if (!open) return null;

  function close() {
    setClosing(true);
    window.setTimeout(() => onClose?.(), 220);
  }

  const name = provider.businessName || provider.person.name;
  const trades = serviceTradeLabels(provider);

  async function sendRequest() {
    if (guardGuestAction("request", "quote")) return;
    if (String(request.description || "").trim().length < 5) {
      setError(t("urmallPeople.jobs.describeMore"));
      return;
    }
    setSending(true);
    setError("");
    const uploaded = [];
    try {
      for (const photo of request.photos) {
        uploaded.push(await uploadPeopleMarketPhoto(photo.file, "jobs"));
      }
      await requestServiceJob({
        providerId: provider.userId,
        category: request.category,
        description: request.description,
        preferredTime: request.preferredTime,
        areaLabel: request.areaLabel,
        photoUrls: uploaded,
      });
      setRequestOpen(false);
      showToast(t("urmallPeople.toast.requestSent"), "success");
      onClose?.();
      onOpenJobs?.();
    } catch (err) {
      // Nothing was requested: the photos uploaded so far are removed.
      removePeopleMarketPhotos(uploaded);
      setError(inlineErrorMessage(err, t("urmallPeople.errors.save")));
    } finally {
      setSending(false);
    }
  }

  // send: the message in the box goes out once the chat is open. Without it
  // the chat only opens (nothing is sent).
  async function openChat({ send }) {
    if (openingChatRef.current) return;
    if (guardGuestAction("message", "provider")) return;
    const text = send ? messageText.trim() : "";
    if (send && !text) return;
    openingChatRef.current = true;
    setOpeningChat(send ? "send" : "open");
    // A slow network: say what is happening while the chat is made.
    const slowTimer = window.setTimeout(() => showToast(t("urmallPeople.provider.openingChat"), "info"), 1200);
    try {
      await startPeopleChat({
        recipient: provider.person,
        card: { kind: "service", id: provider.userId, title: trades.join(", "), imageUrl: provider.portfolioUrls[0] || "" },
        text,
        onSendError: (err) => showToast(shortErrorToast(err, t("urmallPeople.toast.chatFailed")), "danger"),
      });
      setMessageOpen(false);
      onClose?.();
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.chatFailed")), "danger");
    } finally {
      window.clearTimeout(slowTimer);
      openingChatRef.current = false;
      setOpeningChat("");
    }
  }

  return createPortal(
    <>
      <div className={`fixed inset-0 z-[55] bg-black/40 ${closing ? "kt-detail-backdrop-exit" : ""}`} onClick={close} />
      {/* data-gesture-layer: a left-edge swipe here goes back like the back button and never switches UrMall to Explore. */}
      <aside className={`${closing ? "kt-detail-zoom-exit" : "kt-detail-zoom-enter"} kt-urmall-screen-panel fixed inset-0 z-[999] flex w-screen flex-col bg-white`} data-back-swipe-scope data-gesture-layer="active">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-gray-200 px-4">
          <AppBackTab onBack={close} label={t("urmall.detail.backToListings")} historyKey="urmall-service-provider" transientLayer />
          <div className="min-w-0">
            <p className="truncate text-sm font-black uppercase text-sky-700">{trades.join(" · ")}</p>
            <h2 className="truncate text-lg font-black text-gray-950">{name}</h2>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-32 sm:p-5 sm:pb-28">
          <div className="mx-auto max-w-3xl space-y-4">
            <section className="flex items-start gap-4">
              <ProfilePicture pictures={pictures} corners="rounded-lg" className="h-20 w-20 bg-gray-950 text-sm font-black text-white">
                {(provider.person.name || "").slice(0, 2).toUpperCase() || "KT"}
              </ProfilePicture>
              <div className="min-w-0 flex-1">
                <p className="text-xl font-black text-gray-950">{name}</p>
                {provider.businessName ? <p className="text-xs font-bold text-gray-500">{provider.person.name}</p> : null}
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-black">
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-emerald-700"><ShieldCheck size={12} /> {t("urmallPeople.provider.idChecked")}</span>
                  {provider.certifiedCategories.map((key) => (
                    <span key={key} className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-1 text-sky-700">
                      <BadgeCheck size={12} /> {t("urmallPeople.provider.certified", { trade: t(`urmallPeople.serviceCategories.${key}`) })}
                    </span>
                  ))}
                  {provider.teachesChildren ? <span className="rounded-md bg-violet-50 px-2 py-1 text-violet-700">{t("urmallPeople.provider.teachesChildren")}</span> : null}
                </div>
              </div>
            </section>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-gray-100 p-2.5">
                <p className="text-[11px] font-black uppercase text-gray-500">{t("urmallPeople.provider.rating")}</p>
                <p className="mt-0.5 flex items-center gap-1 text-sm font-black text-gray-950">
                  <Star size={13} className="text-amber-500" fill="currentColor" />
                  {provider.ratingCount ? `${provider.ratingAvg.toFixed(1)} (${provider.ratingCount})` : t("urmall.browse.ratingNew")}
                </p>
              </div>
              <div className="rounded-lg bg-gray-100 p-2.5">
                <p className="text-[11px] font-black uppercase text-gray-500">{t("urmallPeople.provider.jobs")}</p>
                <p className="mt-0.5 text-sm font-black text-gray-950">{provider.completedJobs}</p>
              </div>
              <div className="rounded-lg bg-gray-100 p-2.5">
                <p className="text-[11px] font-black uppercase text-gray-500">{t("urmallPeople.provider.price")}</p>
                <p className="mt-0.5 break-words text-sm font-black leading-tight text-gray-950">{servicePriceLine(provider)}</p>
              </div>
            </div>

            <div className="grid gap-1.5 rounded-lg border border-gray-200 p-3 text-sm font-semibold text-gray-700">
              <p className="flex items-center gap-2"><MapPin size={15} className="shrink-0 text-emerald-600" /> {[provider.areaLabel, serviceDistance(provider.distanceKm)].filter(Boolean).join(" · ")} · {t("urmallPeople.provider.covers", { km: provider.radiusKm })}</p>
              <p className="flex items-center gap-2"><CalendarDays size={15} className="shrink-0 text-emerald-600" /> {provider.availableDays.map((day) => t(`urmallPeople.days.${day}`)).join(", ")}</p>
              {provider.languages.length ? <p className="flex items-center gap-2"><Languages size={15} className="shrink-0 text-emerald-600" /> {provider.languages.join(", ")}</p> : null}
            </div>

            {provider.bio ? (
              <div>
                <h3 className="font-black text-gray-950">{t("urmallPeople.provider.about")}</h3>
                <p className="mt-1.5 whitespace-pre-line text-sm font-medium leading-5 text-gray-600">{provider.bio}</p>
              </div>
            ) : null}

            {/* Always there: customers see the work photos (tap for full
                screen) or that there are none yet; the provider gets a way to
                add them. It used to vanish when empty. */}
            <div>
              <h3 className="font-black text-gray-950">{t("urmallPeople.provider.work")}</h3>
              {provider.portfolioUrls.length ? (
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {provider.portfolioUrls.map((url, index) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setWorkIndex(index)}
                      className="kt-pressable block overflow-hidden rounded-lg"
                      aria-label={`${t("urmallPeople.provider.work")} ${index + 1}`}
                    >
                      <ProviderPortfolioThumb url={url} />
                    </button>
                  ))}
                </div>
              ) : mine ? (
                <button
                  type="button"
                  onClick={() => { onClose?.(); onManage?.(); }}
                  className="kt-pressable mt-2 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/60 px-3 py-4 text-sm font-black text-emerald-800"
                >
                  <ImagePlus size={18} /> {t("urmallPeople.provider.addWork")}
                </button>
              ) : (
                <p className="mt-1.5 text-sm font-semibold text-gray-500">{t("urmallPeople.provider.noWork")}</p>
              )}
            </div>

            <div className="rounded-lg border border-gray-200 p-3">
              <h3 className="font-black text-gray-950">{t("urmallPeople.provider.reviews")}</h3>
              <p className="mt-0.5 text-xs font-semibold text-gray-500">{t("urmallPeople.provider.reviewsNote")}</p>
              {reviews.length ? (
                <div className="mt-3 space-y-2">
                  {reviews.map((review) => (
                    <div key={review.id} className="rounded-lg bg-gray-50 p-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <p className="truncate font-black text-gray-950">{review.customer.name}</p>
                        <p className="text-xs font-black text-amber-600">{review.rating}/5</p>
                      </div>
                      {review.comment ? <p className="mt-1 text-sm font-medium text-gray-600">{review.comment}</p> : null}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-sm font-bold text-gray-500">{t("urmall.detail.noReviews")}</p>
              )}
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
              <p className="flex items-center gap-2 text-sm font-black text-blue-950"><ShieldCheck size={16} className="text-blue-700" /> {t("urmallPeople.provider.safetyTitle")}</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs font-semibold leading-5 text-blue-950">
                <li>{t("urmallPeople.provider.safety1")}</li>
                <li>{t("urmallPeople.provider.safety2")}</li>
                <li>{t("urmallPeople.provider.safety3")}</li>
              </ul>
            </div>
          </div>
        </div>

        <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-gray-200 bg-white/95 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-[0_-12px_28px_rgba(15,23,42,0.08)] backdrop-blur">
          {mine ? (
            <button type="button" onClick={() => { onClose?.(); onManage?.(); }} className={`${secondaryButtonClass} w-full`}>{t("urmallPeople.service.myTitle")}</button>
          ) : (
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
              <button type="button" onClick={() => { if (!guardGuestAction("message", "provider")) setMessageOpen(true); }} className={secondaryButtonClass}>
                <MessageCircle size={17} /> {t("urmallPeople.provider.message")}
              </button>
              <button type="button" onClick={() => { if (!guardGuestAction("request", "quote")) setRequestOpen(true); }} className={primaryButtonClass}>
                <ClipboardList size={17} /> {t("urmallPeople.provider.requestQuote")}
              </button>
            </div>
          )}
        </footer>
      </aside>

      <PeopleSheet
        open={messageOpen}
        onClose={() => { if (!openingChat) setMessageOpen(false); }}
        labelledBy="service-message-title"
        eyebrow={t("urmallPeople.provider.message")}
        title={name}
      >
        <p className="mt-3 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.provider.messageHint")}</p>
        <textarea
          rows={4}
          value={messageText}
          maxLength={1000}
          onChange={(event) => setMessageText(event.target.value)}
          aria-label={t("urmallPeople.provider.message")}
          className={`${textareaClass} mt-2`}
        />
        <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.provider.chatNote", { name })}</p>
        <button
          type="button"
          disabled={Boolean(openingChat) || !messageText.trim()}
          aria-busy={openingChat === "send"}
          onClick={() => openChat({ send: true })}
          className={`${primaryButtonClass} mt-3 w-full ${openingChat === "send" ? "disabled:!opacity-100" : ""}`}
        >
          {openingChat === "send" ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <MessageCircle size={17} />}
          {openingChat === "send" ? t("urmallPeople.common.sending") : t("urmallPeople.common.send")}
        </button>
        <button
          type="button"
          disabled={Boolean(openingChat)}
          aria-busy={openingChat === "open"}
          onClick={() => openChat({ send: false })}
          className="kt-pressable mt-2 inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-black text-emerald-700 disabled:opacity-60"
        >
          {openingChat === "open" ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
          {t("urmallPeople.provider.openChatOnly")}
        </button>
      </PeopleSheet>

      <PeopleSheet open={requestOpen} onClose={() => setRequestOpen(false)} labelledBy="service-request-title" eyebrow={t("urmallPeople.provider.requestQuote")} title={name}>
        <div className="mt-4 space-y-3">
          <KaiHandoffNote show={kai.any || request.photos.some((photo) => photo.kai)} action={t("urmallPeople.jobs.send")} />
          {provider.categories.length > 1 ? (
            <KaiFilled on={kai.has("category")} labelled>
              <FieldLabel>{t("urmallPeople.jobs.which")}</FieldLabel>
              <ChoiceChips
                options={provider.categories.map((key) => ({ value: key, label: t(`urmallPeople.serviceCategories.${key}`), icon: serviceCategoryIcon(key) }))}
                value={request.category}
                onChange={(category) => {
                  dropKai("category");
                  setRequest((current) => ({ ...current, category }));
                }}
              />
            </KaiFilled>
          ) : null}
          <KaiFilled on={kai.has("description")} labelled>
            <label className="block">
              <FieldLabel>{t("urmallPeople.jobs.describe")}</FieldLabel>
              <textarea rows={4} maxLength={1000} value={request.description} onChange={(event) => { dropKai("description"); setRequest((current) => ({ ...current, description: event.target.value })); }} placeholder={t("urmallPeople.jobs.describePlaceholder")} className={textareaClass} />
            </label>
          </KaiFilled>
          <div className="grid grid-cols-2 gap-2">
            <KaiFilled on={kai.has("preferredTime")} labelled>
              <label className="block">
                <FieldLabel>{t("urmallPeople.jobs.when")}</FieldLabel>
                <input value={request.preferredTime} maxLength={80} onChange={(event) => { dropKai("preferredTime"); setRequest((current) => ({ ...current, preferredTime: event.target.value })); }} placeholder={t("urmallPeople.jobs.whenPlaceholder")} className={inputClass} />
              </label>
            </KaiFilled>
            <KaiFilled on={kai.has("areaLabel")} labelled>
              <label className="block">
                <FieldLabel>{t("urmallPeople.jobs.where")}</FieldLabel>
                <input value={request.areaLabel} maxLength={120} onChange={(event) => { dropKai("areaLabel"); setRequest((current) => ({ ...current, areaLabel: event.target.value })); }} placeholder={t("urmallPeople.sell.areaPlaceholder")} className={inputClass} />
              </label>
            </KaiFilled>
          </div>
          <div>
            <FieldLabel hint={t("urmallPeople.jobs.photosHint", { count: PEOPLE_RULES.maxJobPhotos })}>
              {t("urmallPeople.jobs.photos")}
              {request.photos.some((photo) => photo.kai) ? <KaiTag className="ml-1.5 align-middle normal-case" /> : null}
            </FieldLabel>
            <div className="grid grid-cols-4 gap-2">
              {request.photos.map((photo) => (
                <div key={photo.key} className={`relative aspect-square overflow-hidden rounded-xl border border-gray-200 bg-gray-100 ${photo.kai ? "kai-filled-photo" : ""}`}>
                  <img src={photo.url} alt="" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removePhoto(photo.key)}
                    className="absolute right-1 top-1 inline-flex h-6 w-6 items-center justify-center rounded-lg bg-white/90 text-gray-700 shadow-sm"
                    aria-label={t("urmallPeople.sell.removePhoto")}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              {request.photos.length < PEOPLE_RULES.maxJobPhotos ? (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="kt-pressable flex aspect-square flex-col items-center justify-center gap-0.5 rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/60 text-emerald-700"
                  aria-label={t("urmallPeople.sell.addPhotos")}
                >
                  {request.photos.length ? <ImagePlus size={18} /> : <Camera size={18} />}
                  <span className="px-1 text-center text-[10px] font-black leading-tight">{t("urmallPeople.sell.addPhotos")}</span>
                </button>
              ) : null}
            </div>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              {...imageSelection(PEOPLE_RULES.maxJobPhotos, request.photos.length)}
              className="hidden"
              onChange={(event) => {
                addPhotos(event.target.files);
                event.target.value = "";
              }}
            />
          </div>
          <p className="text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.jobs.requestNote")}</p>
          <InlineError message={error} />
          <button type="button" disabled={sending} onClick={sendRequest} className={`${primaryButtonClass} w-full`}>
            {sending ? t("urmallPeople.common.sending") : t("urmallPeople.jobs.send")}
          </button>
        </div>
      </PeopleSheet>

      {pictures.viewer}
      <MediaGalleryViewer
        activeIndex={workIndex}
        images={provider.portfolioUrls}
        onChange={setWorkIndex}
        onClose={() => setWorkIndex(-1)}
        backKey="urmall-service-work-photos"
        labels={{
          aria: t("urmallPeople.provider.work"),
          close: t("urride.fleetProfile.closeMedia"),
          counter: ({ index: position, total }) => t("urride.fleetProfile.imageCount", { index: position, total }),
          zoomPrompt: t("urride.fleetProfile.pinchToZoom"),
        }}
      />
    </>,
    document.body,
  );
}
