import {
  HiOutlineArchiveBox,
  HiOutlineArrowLeft,
  HiOutlineArrowTopRightOnSquare,
  HiOutlineBuildingOffice2,
  HiOutlineCheckBadge,
  HiOutlineChatBubbleLeftRight,
  HiOutlineClipboardDocument,
  HiOutlineCreditCard,
  HiOutlineDevicePhoneMobile,
  HiOutlineEllipsisHorizontal,
  HiOutlineFlag,
  HiOutlineGift,
  HiOutlineInformationCircle,
  HiOutlineMegaphone,
  HiOutlineNoSymbol,
  HiOutlinePencilSquare,
  HiOutlineSquares2X2,
  HiOutlinePhoto,
  HiOutlineShare,
  HiOutlineShoppingBag,
  HiOutlineTruck,
  HiOutlineUserPlus,
  HiOutlineUserMinus,
} from "react-icons/hi2";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion } from "framer-motion";
import { FaFacebookF, FaInstagram, FaTiktok, FaTwitter, FaWhatsapp, FaYoutube } from "react-icons/fa";

import { normalizeSocialLinks } from "../../../../Backend/services/explore/socialLinks";
import { resizedImageUrl } from "../../../../Backend/lib/imageProxy";
import { getKunThaiPublicUserId } from "../../../../Backend/services/identityCodeService";
import { ContributorPill } from "../../shared/verification/ContributorBadge";
import UserVerificationBadge, { ProfessionalCredentialLines } from "../../shared/verification/UserVerificationBadge";
import {
  fetchVisibilityCreditPackages,
  startMonimeMobileMoneyPurchase,
  getMonimePaymentInstructions,
  monimeWalletName,
  MONIME_WALLETS,
  pollMonimePaymentStatus,
  MONIME_MIN_CREDITS,
  monimeCustomPriceMinor,
  cardCreditsForUsd,
  sanitizeCardUsdInput,
  startMonimeCardPurchase,
  CARD_AMOUNTS_USD,
  CARD_MAX_USD,
  CARD_MIN_USD,
  isMobileMoneyAvailable,
} from "../../../../Backend/services/visibilityCreditService";
import { getActiveCountryProfile } from "../../../../data/globalCountryProfiles";
import { isNativeApp } from "../../../../Backend/lib/apiUrl";
import { isAppleIapAvailable } from "../../../../Backend/services/appleIapService";
import { isGooglePlayBillingAvailable } from "../../../../Backend/services/googlePlayBillingService";
import AppleCreditsPanel from "./AppleCreditsPanel";
import { showToast } from "../../../../Backend/services/toastService";
import { t } from "../../../../i18n";
import CenteredModal from "../../../shared/CenteredModal";
import Avatar from "../../shared/Avatar";
import MediaGalleryViewer from "../../../shared/MediaGalleryViewer";
import ProfileBackButton from "./ProfileBackButton";
import ShareVisibilityCreditsModal from "./ShareVisibilityCreditsModal";
import { t as i18nText } from "../../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";
import { inlineErrorMessage, isConnectionFailure } from "../../../../Backend/services/friendlyErrorService";
import { announceConnectionTrouble, whenOnline } from "../../../../Backend/services/networkService";
import { OPEN_BUY_CREDITS_EVENT, takeBuyCreditsRequest } from "../../../../Backend/services/creditsDoor";

const platformIcons = {
  facebook: FaFacebookF,
  instagram: FaInstagram,
  tiktok: FaTiktok,
  x: FaTwitter,
  whatsapp: FaWhatsapp,
  youtube: FaYoutube,
};

// A real profile or cover photo (not initials, not a colour preset).
function isPhoto(url) {
  return typeof url === "string" && /^(https?:|blob:|data:)/i.test(url);
}

function selectPhoto(event, onChange) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (file) onChange?.(file);
}

export default function ProfileHeaderCard({
  // Something of the account's own on the cover, across from the back button.
  coverAction = null,
  coverInputRef,
  creditLoading = false,
  creditWallet = null,
  creditSpaceId = "",
  currentUserId = "",
  editable,
  editing,
  feedback,
  fileInputRef,
  followed,
  onAvatarChange,
  // The way back sits on the cover (a profile has no header bar).
  onBack,
  // (field, file): the owner picked a new photo from the photo viewer; it is
  // saved at once. Without it, a photo picked there goes to the form.
  onSavePhoto,
  onBlock,
  onCopyLink,
  onCoverChange,
  onCoverPreset,
  onCreateSpace,
  onEdit,
  onFollow,
  onMessage,
  onOpenDashboard,
  onOpenVerification,
  onLookupCreditRecipient,
  onReport,
  onShare,
  onShareCredits,
  onTransferCredits,
  loadingStats = false,
  saving,
  stats,
  values,
}) {
  useUiLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  // The profile or cover photo open full screen: "avatarUrl" | "coverUrl" | "".
  const [photoViewer, setPhotoViewer] = useState("");
  // Where the next picked photo goes: straight to a save ("save"), or to the
  // edit form ("form").
  const photoPickRef = useRef("form");
  const [copiedPublicId, setCopiedPublicId] = useState(false);
  const [creditHelpOpen, setCreditHelpOpen] = useState(false);
  const [creditMenuOpen, setCreditMenuOpen] = useState(false);
  const [creditMenuPlacement, setCreditMenuPlacement] = useState("bottom");
  const [shareCreditOpen, setShareCreditOpen] = useState(false);
  const [buyCreditsOpen, setBuyCreditsOpen] = useState(false);
  const [buyCreditsMethod, setBuyCreditsMethod] = useState("");
  const [creditPackages, setCreditPackages] = useState([]);
  const [creditPackagesLoading, setCreditPackagesLoading] = useState(false);
  const [momoProvider, setMomoProvider] = useState("orange");
  // Every label, error and toast in this flow names the wallet the customer
  // actually picked, so Afrimoney never reads as "Orange Money".
  const momoWalletName = monimeWalletName(momoProvider);
  const [momoCustomCredits, setMomoCustomCredits] = useState("");
  const [momoPhone, setMomoPhone] = useState("");
  const [momoBusy, setMomoBusy] = useState(false);
  const [momoError, setMomoError] = useState("");
  // "select" (choosing amount + phone) -> "waiting" (approve on phone, polling
  // for confirmation) -> the sheet closes itself the moment it's confirmed.
  const [momoStage, setMomoStage] = useState("select");
  const [momoPending, setMomoPending] = useState(null); // { purchaseId, ussdCode, credits, expireTime, phoneNumber }
  const [momoSecondsLeft, setMomoSecondsLeft] = useState(null);
  const [momoCodeCopied, setMomoCodeCopied] = useState(false);
  // ATM/bank card, any country: the buyer picks a US-dollar amount and pays on
  // Monime's hosted card checkout. On the web the page navigates there; in the native app it opens
  // in the in-app browser and this sheet waits ("card-waiting") for it.
  const [cardCustomUsd, setCardCustomUsd] = useState("");
  const [cardPending, setCardPending] = useState(null); // { purchaseId, credits, redirectUrl }
  const momoPollRef = useRef(null);
  const momoReconnectRef = useRef(null);
  const [publicIdHelpOpen, setPublicIdHelpOpen] = useState(false);
  const menuRef = useRef(null);
  const creditMenuRef = useRef(null);
  const creditMenuButtonRef = useRef(null);
  const creditMenuPanelRef = useRef(null);
  const socialLinks = normalizeSocialLinks(values.socialLinks).filter((link) => link.url);
  const coverStyle = getCoverStyle(values.coverUrl);
  const isSpace = values.identityType === "space" || values.accountType === "space" || values.isSpace;
  // A Space's ID comes from the Space itself, never from its owner's account.
  const publicUserId = isSpace && values.spaceId ? getKunThaiPublicUserId({ id: values.spaceId }) : getKunThaiPublicUserId(values);
  // Spaces have their own wallet too; sending and buying stay personal-only.
  const showVisibilityCredits = editable && creditWallet;

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handlePointerDown(event) {
      if (!menuRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!creditMenuOpen) return undefined;

    function handlePointerDown(event) {
      if (!creditMenuRef.current?.contains(event.target)) {
        setCreditMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [creditMenuOpen]);

  useEffect(() => {
    return () => {
      if (momoPollRef.current) window.clearTimeout(momoPollRef.current);
      momoReconnectRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (!buyCreditsOpen || buyCreditsMethod !== "mobile-money") return undefined;
    let active = true;
    setCreditPackagesLoading(true);
    fetchVisibilityCreditPackages()
      .then((packages) => {
        if (active) setCreditPackages(packages);
      })
      // A failed load leaves the list empty; the custom amount still works.
      .catch(() => {})
      .finally(() => {
        if (active) setCreditPackagesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [buyCreditsMethod, buyCreditsOpen]);

  useLayoutEffect(() => {
    if (!creditMenuOpen) return undefined;

    function placeCreditMenu() {
      const trigger = creditMenuButtonRef.current?.getBoundingClientRect();
      const panel = creditMenuPanelRef.current?.getBoundingClientRect();
      if (!trigger || !panel) return;

      const edgeGap = 16;
      const roomBelow = window.innerHeight - trigger.bottom - edgeGap;
      const roomAbove = trigger.top - edgeGap;
      setCreditMenuPlacement(panel.height > roomBelow && roomAbove > roomBelow ? "top" : "bottom");
    }

    placeCreditMenu();
    window.addEventListener("resize", placeCreditMenu);
    window.addEventListener("scroll", placeCreditMenu, true);
    return () => {
      window.removeEventListener("resize", placeCreditMenu);
      window.removeEventListener("scroll", placeCreditMenu, true);
    };
  }, [creditMenuOpen]);

  useEffect(() => {
    if (!publicIdHelpOpen && !creditHelpOpen && !creditMenuOpen) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setPublicIdHelpOpen(false);
        setCreditHelpOpen(false);
        setCreditMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [creditHelpOpen, creditMenuOpen, publicIdHelpOpen]);

  function runMenuAction(action) {
    setMenuOpen(false);
    action?.();
  }

  function openBuyCredits() {
    setBuyCreditsMethod("");
    setBuyCreditsOpen(true);
  }

  // Another screen asked for the buying card (creditsDoor.js): the person's
  // own profile answers, once its balance is there.
  const answersBuyCredits = showVisibilityCredits && editable && !isSpace;
  useEffect(() => {
    if (!answersBuyCredits) return undefined;
    const answer = () => {
      if (takeBuyCreditsRequest()) openBuyCredits();
    };
    answer();
    window.addEventListener(OPEN_BUY_CREDITS_EVENT, answer);
    return () => window.removeEventListener(OPEN_BUY_CREDITS_EVENT, answer);
  }, [answersBuyCredits]);

  function closeBuyCredits() {
    stopMomoPolling();
    setBuyCreditsOpen(false);
    setBuyCreditsMethod("");
    setMomoStage("select");
    setMomoPending(null);
    setCardPending(null);
    setMomoError("");
  }

  async function openCardCheckoutPage(redirectUrl) {
    if (isNativeApp()) {
      const { Browser } = await import("@capacitor/browser");
      await Browser.open({ url: redirectUrl });
      return;
    }
    // Same-tab navigation: a window opened after an await is popup-blocked on
    // mobile. Monime returns the buyer to KunThai, and the app's settle-on-open
    // pass confirms the purchase and adds the credits.
    window.location.assign(redirectUrl);
  }

  async function startCardCheckout(usdAmount) {
    if (momoBusy) return;
    try {
      setMomoBusy(true);
      setMomoError("");
      const result = await startMonimeCardPurchase({ usdAmount, spaceId: creditSpaceId });
      await openCardCheckoutPage(result.redirectUrl);
      if (!isNativeApp()) return; // navigating away; keep the busy state
      setCardPending({ purchaseId: result.purchaseId, credits: result.credits, redirectUrl: result.redirectUrl });
      setMomoStage("card-waiting");
      pollMomoStatus(result.purchaseId);
    } catch (error) {
      setMomoBusy(false);
      setMomoError(inlineErrorMessage(error, "Card payment couldn't start. Please try again."));
    }
  }

  // Tap-to-dial link for a USSD string. The "#" has to be percent-encoded or
  // the dialler silently drops everything after it.
  function ussdDialHref(code) {
    return `tel:${String(code || "").replace(/#/g, "%23")}`;
  }

  function formatCountdown(totalSeconds) {
    const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
  }

  const stopMomoPollingRef = useRef(null);
  const pollMomoStatusRef = useRef(null);

  // Count the payment code down to its Monime expiry. When it runs out the code
  // is dead, so polling stops and the customer is told to start again rather
  // than left watching a spinner forever.
  useEffect(() => {
    if (momoStage !== "waiting" || !momoPending?.expireTime) {
      setMomoSecondsLeft(null);
      return undefined;
    }

    const expiresAt = new Date(momoPending.expireTime).getTime();
    if (!Number.isFinite(expiresAt)) {
      setMomoSecondsLeft(null);
      return undefined;
    }

    let expired = false;
    const tick = () => {
      const remaining = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
      setMomoSecondsLeft(remaining);
      if (remaining === 0 && !expired) {
        expired = true;
        stopMomoPollingRef.current?.();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [momoStage, momoPending?.expireTime]);

  // Paying takes the customer out to the phone dialler, and a backgrounded tab
  // has its timers suspended — so the poll is restarted from scratch the moment
  // they come back, rather than waiting on a timer that may never fire.
  const waitingPurchaseId = momoStage === "waiting"
    ? momoPending?.purchaseId
    : momoStage === "card-waiting" ? cardPending?.purchaseId : "";
  useEffect(() => {
    if (!waitingPurchaseId) return undefined;

    function repollOnReturn() {
      if (document.visibilityState !== "visible") return;
      pollMomoStatusRef.current?.(waitingPurchaseId);
    }

    // Closing the native in-app browser does not always fire visibilitychange.
    let browserListener = null;
    let disposed = false;
    if (momoStage === "card-waiting" && isNativeApp()) {
      import("@capacitor/browser")
        .then(({ Browser }) => Browser.addListener("browserFinished", () => pollMomoStatusRef.current?.(waitingPurchaseId)))
        .then((handle) => {
          if (disposed) handle?.remove?.();
          else browserListener = handle;
        })
        .catch(() => {});
    }

    document.addEventListener("visibilitychange", repollOnReturn);
    return () => {
      disposed = true;
      browserListener?.remove?.();
      document.removeEventListener("visibilitychange", repollOnReturn);
    };
  }, [momoStage, waitingPurchaseId]);

  function stopMomoPolling() {
    if (momoPollRef.current) {
      window.clearTimeout(momoPollRef.current);
      momoPollRef.current = null;
    }
    momoReconnectRef.current?.();
    momoReconnectRef.current = null;
  }

  // The code has expired: nothing more can confirm this purchase, so stop
  // polling and say so instead of spinning indefinitely.
  function expireMomoPayment() {
    stopMomoPolling();
    setMomoBusy(false);
    setMomoError("This payment code expired. Start again to get a new one.");
  }

  stopMomoPollingRef.current = expireMomoPayment;
  pollMomoStatusRef.current = (purchaseId) => {
    stopMomoPolling();
    pollMomoStatus(purchaseId, 0);
  };

  // Poll while the customer completes the USSD payment. Stops on success,
  // terminal failure, or timeout.
  function pollMomoStatus(purchaseId, attempt = 0) {
    const MAX_ATTEMPTS = 40; // ~2 minutes at the cadence below
    pollMonimePaymentStatus(purchaseId)
      .then((result) => {
        window.dispatchEvent(new CustomEvent("kuntai-visibility-credits-updated"));
        showToast(`+${Number(result.credits || 0)} credits added`, "success", {
          title: result.walletName || momoWalletName,
        });
        setMomoStage("select");
        setMomoPending(null);
        setCardPending(null);
        setMomoBusy(false);
        closeBuyCredits();
      })
      .catch((error) => {
        if (error.pending && attempt < MAX_ATTEMPTS) {
          momoPollRef.current = window.setTimeout(() => pollMomoStatus(purchaseId, attempt + 1), 3000);
          return;
        }
        // Losing the connection says nothing about the payment, which may
        // already have gone through. Keep waiting and check again once the
        // connection is back, instead of sending the person back to pick a
        // wallet — where they might pay a second time. The global network
        // toast explains the pause.
        if (!error.pending && isConnectionFailure(error)) {
          announceConnectionTrouble();
          momoReconnectRef.current?.();
          momoReconnectRef.current = whenOnline(() => {
            momoReconnectRef.current = null;
            pollMomoStatus(purchaseId, attempt);
          });
          return;
        }
        setMomoBusy(false);
        setMomoStage("select");
        setMomoError(
          error.pending
            ? "This is taking longer than expected. Check your phone, or try again."
            : inlineErrorMessage(error, `${momoWalletName} couldn't confirm this payment. Please try again.`),
        );
      });
  }

  async function startMonimeCheckout({ packageId, credits } = {}) {
    if (momoBusy) return;
    // The number is optional. When supplied it secures the Payment Code to that
    // account; payment still begins from the returned USSD dial action.
    const phoneNumber = momoPhone.replace(/[^\d]/g, "");
    if (phoneNumber && phoneNumber.replace(/^(232|0)/, "").length !== 8) {
      setMomoError("Enter a valid Sierra Leone number, or leave it blank to pay by code.");
      return;
    }
    try {
      setMomoBusy(true);
      setMomoError("");
      const result = await startMonimeMobileMoneyPurchase(
        packageId
          ? { packageId, phoneNumber, wallet: momoProvider, spaceId: creditSpaceId }
          : { credits, phoneNumber, wallet: momoProvider, spaceId: creditSpaceId },
      );
      setMomoPending({
        purchaseId: result.purchaseId,
        ussdCode: result.ussdCode || "",
        credits: result.credits,
        expireTime: result.expireTime || "",
        phoneNumber: result.phoneNumber || "",
        testMode: Boolean(result.testMode),
      });
      setMomoStage("waiting");
      pollMomoStatus(result.purchaseId);
    } catch (error) {
      setMomoBusy(false);
      setMomoError(inlineErrorMessage(error, `${momoWalletName} couldn't start this payment. Please try again.`));
    }
  }

  const coverViewable = !editing && isPhoto(values.coverUrl);

  function pickedPhoto(field, file) {
    const toSave = photoPickRef.current === "save" && onSavePhoto;
    photoPickRef.current = "form";
    if (toSave) {
      onSavePhoto(field, file);
      return;
    }
    if (field === "coverUrl") onCoverChange?.(file);
    else onAvatarChange?.(file);
  }

  // The owner's "Change" in the photo viewer: pick a new photo, which is
  // saved at once (on the edit screen it goes to the form like before). The
  // viewer stays open and shows the new photo once it is picked.
  function changeFromViewer(field) {
    photoPickRef.current = editing ? "form" : "save";
    (field === "coverUrl" ? coverInputRef : fileInputRef).current?.click();
  }

  async function copyPublicUserId() {
    try {
      await navigator.clipboard?.writeText(publicUserId);
      setCopiedPublicId(true);
      window.setTimeout(() => setCopiedPublicId(false), 2200);
    } catch {
      setCopiedPublicId(false);
    }
  }

  return (
    <section className="overflow-visible rounded-[28px] border border-slate-200 bg-white shadow-sm">
      {/* The line under the cover is the boundary between it and the card:
          the same with the mixed colours of no cover photo, or with a photo. */}
      <div
        className={`relative h-28 overflow-hidden rounded-t-[27px] border-b-[3px] border-amber-400 bg-slate-100 sm:h-36 ${coverViewable ? "cursor-zoom-in" : ""}`}
        style={coverStyle}
        // Anyone can open a cover photo full screen (its links and the edit
        // buttons on it keep their own tap).
        onClick={coverViewable ? (event) => {
          if (event.target.closest?.("a, button")) return;
          setPhotoViewer("coverUrl");
        } : undefined}
        role={coverViewable ? "button" : undefined}
        aria-label={coverViewable ? t("profile.uploadCover") : undefined}
      >
        <ProfileBackButton onBack={onBack} onCover />
        {coverAction && !editing ? (
          // The mark tells VerificationCelebrationHost that an invitation can
          // be announced here.
          <div data-own-profile-header className="absolute end-3 start-[4.25rem] top-3 z-10 flex h-11 items-center justify-end">
            {coverAction}
          </div>
        ) : null}
        {editing && editable ? (
          <div className={`absolute end-4 top-3 flex flex-wrap gap-2 ${onBack ? "start-[4.25rem]" : "start-4"}`}>
            {["gradient", "animated", "marketplace", "transport"].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={saving}
                onClick={() => onCoverPreset?.(preset)}
                className="rounded-full bg-white/90 px-3 py-1 text-xs font-semibold capitalize text-slate-700 shadow-sm backdrop-blur"
              >
                {t(`profile.coverPreset${preset[0].toUpperCase()}${preset.slice(1)}`)}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                photoPickRef.current = "form";
                coverInputRef.current?.click();
              }}
              className="rounded-full bg-slate-950 px-3 py-1 text-xs font-semibold text-white shadow-sm"
            >
              {t("profile.uploadCover")}
            </button>
          </div>
        ) : null}
        {/* Social links sit on the cover, each in its own ringed dark disc,
            so they stand out over any photo. */}
        {socialLinks.length ? (
          <div className="absolute bottom-2 right-3 flex items-center gap-2">
            {socialLinks.map((link) => {
              const Icon = platformIcons[link.platform];
              return Icon ? (
                <a
                  key={link.id}
                  href={/^https?:\/\//i.test(link.url) ? link.url : `https://${link.url}`}
                  target="_blank"
                  rel="noreferrer"
                  title={link.label || t("profile.socialProfile")}
                  aria-label={link.label || t("profile.socialProfile")}
                  className="kt-profile-social flex h-8 w-8 items-center justify-center rounded-full text-sm"
                >
                  <Icon />
                </a>
              ) : null;
            })}
          </div>
        ) : null}
      </div>
      <div className="relative z-10 -mt-10 px-5 pb-5">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              if (editable && editing) {
                photoPickRef.current = "form";
                fileInputRef.current?.click();
                return;
              }
              // Anyone can open the profile photo; only its owner can change it.
              if (isPhoto(values.avatarUrl)) setPhotoViewer("avatarUrl");
            }}
            className="inline-flex rounded-full border-[3px] border-amber-400 bg-white"
            aria-label={editable && editing ? t("profile.changeProfileImage") : t("profile.profileImage")}
          >
            <Avatar name={values.displayName} src={values.avatarUrl} size="xl" />
          </button>

          {editable && editing ? (
            <button
              type="button"
              onClick={() => {
                photoPickRef.current = "form";
                fileInputRef.current?.click();
              }}
              className="ml-2 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-600"
            >
              <HiOutlinePhoto />
              {t("profile.photo")}
            </button>
          ) : null}
          <input ref={fileInputRef} type="file" accept="image/*" disabled={saving} onChange={(event) => selectPhoto(event, (file) => pickedPhoto("avatarUrl", file))} className="hidden" />
          <input ref={coverInputRef} type="file" accept="image/*" disabled={saving} onChange={(event) => selectPhoto(event, (file) => pickedPhoto("coverUrl", file))} className="hidden" />
          <MediaGalleryViewer
            activeIndex={photoViewer && isPhoto(values[photoViewer]) ? 0 : -1}
            images={photoViewer && isPhoto(values[photoViewer]) ? [{
              url: values[photoViewer],
              // The copy the profile already shows, so it is on screen at once.
              previewUrl: photoViewer === "coverUrl" && /^https:/i.test(values.coverUrl)
                ? resizedImageUrl(values.coverUrl, { width: 1080, quality: 72 })
                : "",
              label: values.displayName || "",
            }] : []}
            labels={{ aria: photoViewer === "coverUrl" ? t("profile.uploadCover") : t("profile.profileImage") }}
            onClose={() => setPhotoViewer("")}
            backKey={`profile-photo-${photoViewer}`}
            context="viewer"
            // Only the owner sees "Change": a visitor can only look.
            action={editable && !saving ? {
              label: photoViewer === "coverUrl" ? t("profile.uploadCover") : t("profile.changeProfileImage"),
              onClick: () => changeFromViewer(photoViewer),
            } : null}
          />
        </div>

        <div className="mt-2 min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <h3 className="truncate text-xl font-black leading-7 text-slate-950">{values.displayName || t("feed.profileFallback")}</h3>
            {isSpace
              ? (values.verified ? <HiOutlineCheckBadge className="flex-none text-xl text-sky-600" /> : null)
              : <UserVerificationBadge userId={values.userId} fallbackVerified={Boolean(values.verified)} size={20} />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {values.username ? <p className="text-sm font-semibold text-slate-500">@{values.username}</p> : null}
            {!isSpace ? <ContributorPill userId={values.userId} /> : null}
            {isSpace ? (
              <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-[0.12em] text-sky-700">
                {t("profile.aSpace")}
              </span>
            ) : null}
            {isSpace && values.categoryLabel ? (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-black text-slate-600">
                {values.categoryLabel}
              </span>
            ) : null}
          </div>
          {!isSpace ? <ProfessionalCredentialLines userId={values.userId} variant="profile" className="mt-1" /> : null}
          {/* Public: visitors see and can copy the ID too. */}
          <div className="mt-2 flex w-fit max-w-full items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 py-1 pl-3 pr-1">
            <span className="shrink-0 text-[11px] font-bold text-slate-500">
              {isSpace ? t("profile.spaceIdLabel") : t("profile.kunthaiIdLabel")}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs font-black text-slate-950">{publicUserId}</span>
            <button
              type="button"
              onClick={copyPublicUserId}
              className="kt-pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm"
              aria-label={t("profile.copyId")}
              title={t("profile.copyId")}
            >
              <HiOutlineClipboardDocument />
            </button>
            <button
              type="button"
              onClick={() => setPublicIdHelpOpen(true)}
              className="kt-pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky-700 text-xs font-black text-white"
              aria-label={t("profile.whyId")}
              title={t("profile.aboutId")}
            >
              ?
            </button>
            {copiedPublicId ? <span className="shrink-0 pr-2 text-xs font-black text-sky-700">{t("profile.copied")}</span> : null}
          </div>

          {values.bio ? <p className="mt-2.5 max-w-2xl text-sm leading-6 text-slate-600">{values.bio}</p> : null}

          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <StatInline label={t("profile.statConnections")} value={stats?.followers} loading={loadingStats} />
            <StatInline label={isSpace ? t("profile.statTeam") : t("profile.statConnected")} value={isSpace ? stats?.team : stats?.following} loading={loadingStats} />
          </div>

          <div ref={menuRef} className="relative mt-3.5 flex items-center gap-2">
            {editable && typeof onOpenDashboard === "function" ? (
              <button
                type="button"
                onClick={onOpenDashboard}
                className="kt-pressable inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-sky-700 px-3 text-sm font-black text-white"
              >
                <HiOutlineSquares2X2 className="flex-none" />
                <span className="truncate">{t("screens.SpaceDashboardTitle")}</span>
              </button>
            ) : null}
            {editable ? (
              <>
                <button
                  type="button"
                  onClick={onEdit}
                  disabled={saving}
                  className="kt-pressable inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-slate-950 px-3 text-sm font-black text-white disabled:opacity-60"
                >
                  <HiOutlinePencilSquare className="flex-none" />
                  <span className="truncate">{editing ? (saving ? t("profile.saving") : t("profile.save")) : t("profile.edit")}</span>
                </button>
                {!editing && typeof onOpenDashboard !== "function" ? (
                  <button
                    type="button"
                    onClick={onShare}
                    className="kt-pressable inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-3 text-sm font-black text-slate-800"
                  >
                    <HiOutlineArrowTopRightOnSquare className="flex-none" />
                    <span className="truncate">{t("post.share")}</span>
                  </button>
                ) : null}
              </>
            ) : (
              <>
                {!followed ? (
                  <button
                    type="button"
                    onClick={onFollow}
                    className="kt-pressable inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-slate-950 px-3 text-sm font-black text-white"
                  >
                    <HiOutlineUserPlus className="flex-none" />
                    <span className="truncate">{t("feed.connect")}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onMessage}
                  className={`kt-pressable inline-flex h-10 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white text-sm font-black text-slate-800 ${followed ? "min-w-0 flex-1 px-3" : "w-10 flex-none"}`}
                  aria-label={t("profile.messageProfile")}
                >
                  <HiOutlineChatBubbleLeftRight className="flex-none text-base" />
                  {followed ? <span className="truncate">{t("profile.messageProfile")}</span> : null}
                </button>
                <button
                  type="button"
                  onClick={onShare}
                  className="kt-pressable flex h-10 w-10 flex-none items-center justify-center rounded-full border border-slate-300 bg-white text-base text-slate-800"
                  aria-label={isSpace ? t("profile.shareSpace") : t("profile.shareProfile")}
                >
                  <HiOutlineArrowTopRightOnSquare />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setMenuOpen((current) => !current)}
              className="kt-pressable flex h-10 w-10 flex-none items-center justify-center rounded-full border border-slate-300 bg-white text-xl text-slate-800"
              aria-label={t("profile.openActions")}
              aria-expanded={menuOpen}
            >
              <HiOutlineEllipsisHorizontal />
            </button>

          {menuOpen ? (
            <div className="absolute right-0 top-full z-20 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 text-sm font-semibold shadow-xl">
              {!editable && followed ? (
                <button
                  type="button"
                  onClick={() => runMenuAction(onFollow)}
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-slate-700 hover:bg-slate-100"
                >
                  <HiOutlineUserMinus className="text-lg" />
                  {t("post.removeConnection")}
                </button>
              ) : null}
              {editable && !isSpace && typeof onOpenVerification === "function" ? (
                <button
                  type="button"
                  onClick={() => runMenuAction(onOpenVerification)}
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-slate-700 hover:bg-slate-100"
                >
                  <HiOutlineCheckBadge className="text-lg" />
                  {t("screens.AccountVerificationTitle")}
                </button>
              ) : null}
              {editable && !isSpace && typeof onCreateSpace === "function" ? (
                <button
                  type="button"
                  onClick={() => runMenuAction(onCreateSpace)}
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-slate-700 hover:bg-slate-100"
                >
                  <HiOutlineBuildingOffice2 className="text-lg" />
                  {t("profile.createSpace")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => runMenuAction(onShare)}
                className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-slate-700 hover:bg-slate-100"
              >
                <HiOutlineArrowTopRightOnSquare className="text-lg" />
                {isSpace ? t("profile.shareSpace") : t("profile.shareProfile")}
              </button>
              {!editable ? (
                <>
                  <button
                    type="button"
                    onClick={() => runMenuAction(onReport)}
                    className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-slate-700 hover:bg-slate-100"
                  >
                  <HiOutlineFlag className="text-lg" />
                    {isSpace ? t("profile.reportSpace") : t("profile.reportProfile")}
                  </button>
                  <button
                    type="button"
                    onClick={() => runMenuAction(onBlock)}
                    className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-rose-700 hover:bg-rose-50"
                  >
                  <HiOutlineNoSymbol className="text-lg" />
                    {isSpace ? t("profile.blockSpace") : t("profile.blockProfile")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => runMenuAction(onCopyLink || onShare)}
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-slate-700 hover:bg-slate-100"
                >
                  <HiOutlineArchiveBox className="text-lg" />
                  {isSpace ? t("profile.copySpaceLink") : t("profile.copyPublicProfile")}
                </button>
              )}
            </div>
          ) : null}
          </div>

          {showVisibilityCredits ? (
            <motion.div
              initial={{ opacity: 0, y: 14, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.4, ease: "easeOut", delay: 0.05 }}
              className="kt-visibility-credit-card mt-3.5 w-full max-w-2xl rounded-[20px] border border-sky-200 bg-gradient-to-br from-sky-50 to-white px-4 py-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-[0.16em] text-sky-700">{t("exploreProfileFix.visibilityCredits")}</p>
                  <p className="mt-1 flex items-baseline gap-1.5">
                    <CreditBalanceValue loading={creditLoading} value={Number(creditWallet.balance || 0)} />
                    <span className="text-xs font-bold text-slate-500">{t("profile.available")}</span>
                  </p>
                </div>
                <div ref={creditMenuRef} className="relative">
                  <motion.button
                    ref={creditMenuButtonRef}
                    type="button"
                    data-direction="visibility-credits"
                    onClick={() => setCreditMenuOpen((current) => !current)}
                    whileHover={{ scale: 1.08 }}
                    whileTap={{ scale: 0.92 }}
                    transition={{ type: "spring", stiffness: 400, damping: 18 }}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-700 text-xl text-white"
                    aria-label={t("profile.openCreditActions")}
                    aria-expanded={creditMenuOpen}
                    aria-haspopup="menu"
                  >
                    <HiOutlineEllipsisHorizontal />
                  </motion.button>
                  <AnimatePresence>
                    {creditMenuOpen ? (
                      <motion.div
                        ref={creditMenuPanelRef}
                        data-direction-quiet
                        initial={{ opacity: 0, y: creditMenuPlacement === "top" ? 8 : -8, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: creditMenuPlacement === "top" ? 6 : -6, scale: 0.97 }}
                        transition={{ type: "spring", stiffness: 420, damping: 30 }}
                        role="menu"
                        className={`absolute right-0 z-30 w-60 overflow-hidden rounded-2xl border border-sky-100 bg-white p-2 text-sm font-semibold shadow-2xl shadow-slate-950/15 ${
                          creditMenuPlacement === "top" ? "bottom-full mb-2" : "top-full mt-2"
                        }`}
                      >
                        <CreditMenuAction
                          icon={HiOutlineShare}
                          label={t("profile.shareKunThai")}
                          helper={t("profile.inviteSomeone")}
                          onClick={() => {
                            setCreditMenuOpen(false);
                            onShareCredits?.();
                          }}
                        />
                        {/* A Space's owner/administrators can send and buy for it. */}
                        {!isSpace || creditWallet?.canSpend ? (
                          <>
                            <CreditMenuAction
                              icon={HiOutlineGift}
                              label={t("profile.shareCredit")}
                              helper={t("profile.sendCreditsById")}
                              onClick={() => {
                                setCreditMenuOpen(false);
                                setShareCreditOpen(true);
                              }}
                            />
                            <CreditMenuAction
                              icon={HiOutlineUserPlus}
                              label={t("buyCredits.button")}
                              helper={t("profile.addToBalance")}
                              onClick={() => {
                                setCreditMenuOpen(false);
                                openBuyCredits();
                              }}
                            />
                          </>
                        ) : null}
                        <div className="my-1 border-t border-slate-100" />
                        <CreditMenuAction
                          icon={HiOutlineInformationCircle}
                          label={t("profile.aboutCreditsAction")}
                          onClick={() => {
                            setCreditMenuOpen(false);
                            setCreditHelpOpen(true);
                          }}
                        />
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          ) : null}

          {feedback ? <p className="mt-3 text-xs font-bold text-sky-700">{translateUi(feedback)}</p> : null}
        </div>
      </div>

      <CenteredModal open={publicIdHelpOpen} onClose={() => setPublicIdHelpOpen(false)} labelledBy="kunthai-id-help-title">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-sky-700 text-lg font-black text-white shadow-md shadow-sky-500/30">?</span>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("profile.uniqueCode")}</p>
            <h2 id="kunthai-id-help-title" className="mt-1 text-xl font-black text-slate-950">{t("profile.whyIdMatters")}</h2>
          </div>
        </div>
        <div className="mt-4 space-y-3 text-sm font-semibold leading-6 text-slate-600">
          <p>{t("profile.idExplain1")}</p>
          <p>{t("profile.idExplain2")}</p>
          <p className="rounded-2xl bg-slate-50 px-4 py-3 text-slate-700">{t("profile.idExplain3")}</p>
        </div>
        <button type="button" onClick={() => setPublicIdHelpOpen(false)} className="mt-5 h-12 w-full rounded-2xl bg-slate-950 px-4 text-sm font-black text-white">
          {t("profile.understood")}
        </button>
      </CenteredModal>

      <CenteredModal open={buyCreditsOpen} onClose={closeBuyCredits} labelledBy="buy-credits-title">
        {/* iOS app: Apple In-App Purchase only (App Store Guideline 3.1.1).
            Android app: Google Play Billing only (Play payments policy).
            Fails closed: in the native app the store panel shows even when its
            plugin is missing (it then says purchases are unavailable), so the
            Monime methods below are only ever reachable on the web. */}
        {isAppleIapAvailable() || isGooglePlayBillingAvailable() || isNativeApp() ? (
          buyCreditsOpen ? (
            <AppleCreditsPanel store={isGooglePlayBillingAvailable() || window.Capacitor?.getPlatform?.() === "android" ? "google" : "apple"} onClose={closeBuyCredits} />
          ) : null
        ) : (
        <AnimatePresence mode="wait" initial={false}>
          {!buyCreditsMethod ? (
            <motion.div
              key="buy-credit-methods"
              initial={{ opacity: 0, x: -24, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -24, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-sky-700 text-white shadow-md shadow-sky-500/30">
                  <HiOutlineUserPlus className="text-2xl" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("exploreProfileFix.visibilityCredits")}</p>
                  <h2 id="buy-credits-title" className="mt-1 text-xl font-black text-slate-950">{t("buyCredits.title")}</h2>
                  <p className="mt-1 text-sm font-semibold text-slate-500">{t("profile.choosePaymentMethod")}</p>
                </div>
              </div>
              <div className="mt-5 space-y-3">
                {/* Local wallets only where they are connected (see MOBILE_MONEY_COUNTRIES). */}
                {isMobileMoneyAvailable(getActiveCountryProfile().iso2) ? (
                  <PaymentMethodButton
                    icon={HiOutlineDevicePhoneMobile}
                    label={t("profile.buyWithMobileMoney")}
                    helper={t("profile.useMobileMoney")}
                    onClick={() => setBuyCreditsMethod("mobile-money")}
                  />
                ) : null}
                <PaymentMethodButton
                  icon={HiOutlineCreditCard}
                  label={t("profile.buyWithCard")}
                  helper={t("profile.paySecurelyByCard")}
                  onClick={() => setBuyCreditsMethod("card")}
                />
              </div>
              <button type="button" onClick={closeBuyCredits} className="mt-3 h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700">
                {t("common.close")}
              </button>
            </motion.div>
          ) : buyCreditsMethod === "card" && momoStage === "card-waiting" ? (
            <motion.div
              key="buy-credit-card-waiting"
              initial={{ opacity: 0, x: 28, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
              className="py-2 text-center"
            >
              <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-sky-50 text-sky-700">
                <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-sky-200 border-t-sky-700" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-xl font-black text-slate-950">{t("profile.cardWaitingTitle")}</h2>
              <p className="mt-2 text-sm font-semibold leading-6 text-slate-500">{t("profile.cardWaitingBody")}</p>
              {cardPending?.redirectUrl ? (
                <button
                  type="button"
                  onClick={() => openCardCheckoutPage(cardPending.redirectUrl).catch(() => {})}
                  className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 text-sm font-black text-white transition hover:bg-slate-800"
                >
                  <HiOutlineCreditCard className="text-lg" aria-hidden="true" />
                  {t("profile.cardReopen")}
                </button>
              ) : null}
              {momoError ? (
                <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{momoError}</p>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  stopMomoPolling();
                  setMomoBusy(false);
                  setMomoStage("select");
                  setCardPending(null);
                }}
                className="mt-3 h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700"
              >
                {i18nText("ui.literals.k77dfd2135f4d")}
              </button>
            </motion.div>
          ) : buyCreditsMethod === "card" ? (
            <motion.div
              key="buy-credit-card"
              initial={{ opacity: 0, x: 28, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="flex items-start gap-3">
                <button
                  type="button"
                  onClick={() => { setBuyCreditsMethod(""); setMomoError(""); }}
                  className="kt-glass flex h-11 w-11 shrink-0 items-center justify-center text-xl text-slate-700"
                  aria-label={t("profile.chooseAnotherPaymentMethod")}
                >
                  <HiOutlineArrowLeft />
                </button>
                <div className="min-w-0">
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("profile.creditCard")}</p>
                  <h2 id="buy-credits-title" className="mt-1 text-xl font-black text-slate-950">{t("profile.cardChooseAmount")}</h2>
                </div>
              </div>

              <p className="mt-4 rounded-2xl bg-sky-50 px-4 py-3 text-xs font-bold leading-5 text-sky-900">
                {t("profile.cardPricedInUsd")}
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                {CARD_AMOUNTS_USD.map((usd) => (
                  <button
                    key={usd}
                    type="button"
                    disabled={momoBusy}
                    onClick={() => startCardCheckout(usd)}
                    className="flex flex-col items-start rounded-2xl border border-sky-100 bg-gradient-to-br from-sky-50 to-white p-3.5 text-left shadow-sm transition hover:border-sky-300 disabled:cursor-wait disabled:opacity-65"
                  >
                    <span className="text-2xl font-black text-sky-800">{formatUsd(usd)}</span>
                    <span className="mt-1 text-xs font-semibold text-slate-500">{t("profile.creditCount", { count: cardCreditsForUsd(usd) })}</span>
                  </button>
                ))}
              </div>

              <div className="mt-2.5 rounded-2xl border border-slate-200 bg-white p-3.5">
                <label htmlFor="card-custom-usd" className="block text-xs font-black uppercase tracking-wide text-slate-500">
                  {t("profile.cardCustomAmount", { min: formatUsd(CARD_MIN_USD), max: formatUsd(CARD_MAX_USD) })}
                </label>
                <div className="mt-2 flex items-center gap-2">
                  <span className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-slate-400">$</span>
                    <input
                      id="card-custom-usd"
                      type="text"
                      inputMode="decimal"
                      value={cardCustomUsd}
                      onChange={(event) => setCardCustomUsd(sanitizeCardUsdInput(event.target.value))}
                      placeholder="25"
                      className="h-11 w-28 rounded-xl border border-slate-300 pl-7 pr-3 text-sm font-black text-slate-950 focus:border-sky-400 focus:outline-none"
                    />
                  </span>
                  <span className="min-w-0 flex-1 text-xs font-semibold text-slate-500">
                    {cardCreditsForUsd(cardCustomUsd) ? t("profile.creditCount", { count: cardCreditsForUsd(cardCustomUsd) }) : null}
                  </span>
                  <button
                    type="button"
                    disabled={momoBusy || !cardCreditsForUsd(cardCustomUsd)}
                    onClick={() => startCardCheckout(cardCustomUsd)}
                    className="h-11 shrink-0 rounded-xl bg-sky-700 px-4 text-sm font-black text-white transition hover:bg-sky-800 disabled:opacity-50"
                  >
                    {momoBusy ? t("profile.openingCheckout") : i18nText("ui.literals.k2e02623966f9")}
                  </button>
                </div>
              </div>

              {momoError ? (
                <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{momoError}</p>
              ) : null}
              <div className="mt-4 flex items-center justify-center gap-2 text-center text-xs font-bold text-slate-500">
                <HiOutlineCreditCard className="shrink-0 text-base text-sky-700" />
                {t("profile.cardDetailsPrivacy")}
              </div>
              <button type="button" onClick={closeBuyCredits} disabled={momoBusy} className="mt-3 h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700 disabled:opacity-50">
                {t("common.close")}
              </button>
            </motion.div>
          ) : buyCreditsMethod === "mobile-money" && momoStage === "waiting" ? (
            <motion.div
              key="buy-credit-mobile-money-waiting"
              initial={{ opacity: 0, x: 28, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
              className="py-2 text-center"
            >
              <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-orange-50 text-orange-600">
                <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-orange-200 border-t-orange-600" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-xl font-black text-slate-950">
                {translateUi(getMonimePaymentInstructions({
                  credits: momoPending?.credits,
                  phoneNumber: momoPending?.phoneNumber,
                  walletName: momoWalletName,
                }).title)}
              </h2>
              <p className="mt-2 text-sm font-semibold leading-6 text-slate-500">
                {translateUi(getMonimePaymentInstructions({
                  credits: momoPending?.credits,
                  phoneNumber: momoPending?.phoneNumber,
                  walletName: momoWalletName,
                }).message)}
              </p>

              {momoPending?.ussdCode ? (
                <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-400">{i18nText("ui.literals.k0460a54f0e0b")}</p>
                  <a
                    href={ussdDialHref(momoPending.ussdCode)}
                    className={`mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 text-base font-black tracking-wide text-white transition hover:bg-slate-800 ${
                      momoSecondsLeft === 0 ? "pointer-events-none opacity-50" : ""
                    }`}
                  >
                    <HiOutlineDevicePhoneMobile className="text-lg" aria-hidden="true" />
                    {i18nText("ui.literals.k646a9a5d7a21")} {momoPending.ussdCode}
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(momoPending.ussdCode);
                      setMomoCodeCopied(true);
                      window.setTimeout(() => setMomoCodeCopied(false), 2000);
                    }}
                    className="mt-2 text-xs font-black text-slate-500 underline decoration-slate-300 underline-offset-2"
                  >
                    {momoCodeCopied ? i18nText("ui.literals.k1cca33a67b6e") : i18nText("ui.literals.k6c753de34f1f")}
                  </button>
                  {momoSecondsLeft !== null ? (
                    <p className="mt-3 text-xs font-black uppercase tracking-[0.14em] text-slate-400">
                      {momoSecondsLeft === 0 ? i18nText("ui.literals.k5689b6c2914d") : <>{i18nText("ui.literals.ke9834291b179")} <span className="text-slate-700">{formatCountdown(momoSecondsLeft)}</span></>}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {momoPending?.testMode ? (
                <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-left text-xs font-bold leading-5 text-amber-800">
                  {i18nText("ui.literals.k4ad8b14d31ee")}
                </p>
              ) : null}
              {momoError ? (
                <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{momoError}</p>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  stopMomoPolling();
                  setMomoBusy(false);
                  setMomoStage("select");
                  setMomoPending(null);
                }}
                className="mt-5 h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700"
              >
                {i18nText("ui.literals.k77dfd2135f4d")}
              </button>
            </motion.div>
          ) : buyCreditsMethod === "mobile-money" ? (
            <motion.div
              key="buy-credit-mobile-money"
              initial={{ opacity: 0, x: 28, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="flex items-start gap-3">
                <button
                  type="button"
                  onClick={() => { setBuyCreditsMethod(""); setMomoError(""); }}
                  className="kt-glass flex h-11 w-11 shrink-0 items-center justify-center text-xl text-slate-700"
                  aria-label={t("profile.chooseAnotherPaymentMethod")}
                >
                  <HiOutlineArrowLeft />
                </button>
                <div className="min-w-0">
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("profile.mobileMoney")}</p>
                  <h2 id="buy-credits-title" className="mt-1 text-xl font-black text-slate-950">{i18nText("ui.literals.k880e2bf59e9b")}</h2>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2.5">
                {MONIME_WALLETS.map((wallet) => {
                  const active = momoProvider === wallet.id;
                  return (
                    <button
                      key={wallet.id}
                      type="button"
                      aria-pressed={active}
                      disabled={momoBusy}
                      onClick={() => setMomoProvider(wallet.id)}
                      className={`relative flex flex-col items-start gap-2 rounded-2xl border p-3 text-left transition ${
                        active ? "border-sky-500 bg-sky-50 shadow-sm" : "border-slate-200 bg-white"
                      } hover:border-sky-300 disabled:opacity-60`}
                    >
                      <span className={`grid h-9 w-9 place-items-center rounded-xl ${wallet.id === "orange" ? "bg-orange-500" : "bg-rose-600"} text-sm font-black text-white`}>
                        {wallet.name.charAt(0)}
                      </span>
                      <span className="block text-sm font-black text-slate-950">{wallet.name}</span>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-emerald-700">
                        {i18nText("ui.literals.ke5dd7083ff5f")}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-5">
                <label htmlFor="momo-phone" className="block text-xs font-black uppercase tracking-[0.14em] text-slate-400">
                  {momoWalletName} {i18nText("ui.literals.k53b0a1b2fadf")} <span className="text-slate-300">{i18nText("ui.literals.kb16c7ac6faff")}</span>
                </label>
                <input
                  id="momo-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={momoPhone}
                  onChange={(event) => setMomoPhone(event.target.value.replace(/[^\d+\s]/g, ""))}
                  placeholder="+232 76 123 456"
                  className="mt-2 h-12 w-full rounded-2xl border border-slate-300 px-4 text-sm font-black text-slate-950 focus:border-orange-400 focus:outline-none"
                />
                <p className="mt-2 text-xs font-semibold leading-5 text-slate-500">
                  {i18nText("ui.literals.k33a111af1759")}
                </p>
              </div>

              <div className="mt-5">
                <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-400">{i18nText("ui.literals.k9314586384f8")}</p>
                {creditPackagesLoading ? (
                  <div className="mt-3 space-y-3">
                    {[1, 2, 3].map((item) => <div key={item} className="h-[64px] animate-pulse rounded-2xl bg-slate-100" />)}
                  </div>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {creditPackages.filter((item) => item.currency === "SLE").map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        disabled={momoBusy}
                        onClick={() => startMonimeCheckout({ packageId: item.id })}
                        className="flex w-full items-center gap-3 rounded-2xl border border-orange-100 bg-gradient-to-r from-orange-50 to-white p-3.5 text-left shadow-sm transition hover:border-orange-300 disabled:cursor-wait disabled:opacity-65"
                      >
                        <span className="grid h-10 min-w-10 shrink-0 place-items-center rounded-2xl bg-orange-500 px-2 text-sm font-black text-white">{item.credits}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-black text-slate-950">{translateUi(item.label)}</span>
                          <span className="mt-0.5 block text-xs font-semibold text-slate-500">{t("profile.creditCount", { count: item.credits })}</span>
                        </span>
                        <span className="shrink-0 text-sm font-black text-orange-700">{formatPackagePrice(item)}</span>
                      </button>
                    ))}

                    <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
                      <label className="block text-xs font-black uppercase tracking-wide text-slate-500">{i18nText("ui.literals.k2abac4be5f5d")} {MONIME_MIN_CREDITS})</label>
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={MONIME_MIN_CREDITS}
                          value={momoCustomCredits}
                          onChange={(event) => setMomoCustomCredits(event.target.value.replace(/[^\d]/g, ""))}
                          placeholder={`${MONIME_MIN_CREDITS}`}
                          className="h-11 w-24 rounded-xl border border-slate-300 px-3 text-sm font-black text-slate-950 focus:border-orange-400 focus:outline-none"
                        />
                        <span className="flex-1 text-xs font-semibold text-slate-500">
                          {Number(momoCustomCredits) >= MONIME_MIN_CREDITS
                            ? i18nText("ui.literals.k9ac8b04d7b4f", { value0: Number(momoCustomCredits), value1: formatPackagePrice({ priceMinor: monimeCustomPriceMinor(momoCustomCredits), currency: "SLE" }) })
                            : i18nText("ui.literals.k66c22fad3a99")}
                        </span>
                        <button
                          type="button"
                          disabled={momoBusy || Number(momoCustomCredits) < MONIME_MIN_CREDITS}
                          onClick={() => startMonimeCheckout({ credits: Number(momoCustomCredits) })}
                          className="h-11 shrink-0 rounded-xl bg-orange-500 px-4 text-sm font-black text-white transition hover:bg-orange-600 disabled:opacity-50"
                        >
                          {momoBusy ? t("profile.openingCheckout") : i18nText("ui.literals.k2e02623966f9")}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {momoError ? (
                <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{momoError}</p>
              ) : null}
              <div className="mt-4 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
                <HiOutlineDevicePhoneMobile className="text-base text-orange-600" />
                {i18nText("ui.literals.k640064436379")}
              </div>
              <button type="button" onClick={closeBuyCredits} disabled={momoBusy} className="mt-3 h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700 disabled:opacity-50">
                {t("common.close")}
              </button>
            </motion.div>
          ) : (
            <motion.div
              key={`buy-credit-notice-${buyCreditsMethod}`}
              initial={{ opacity: 0, x: 28, scale: 0.98 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 28, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 28 }}
            >
              <div className="flex items-start gap-3">
                <button
                  type="button"
                  onClick={() => setBuyCreditsMethod("")}
                  className="kt-glass flex h-11 w-11 shrink-0 items-center justify-center text-xl text-slate-700"
                  aria-label={t("profile.chooseAnotherPaymentMethod")}
                >
                  <HiOutlineArrowLeft />
                </button>
                <div className="min-w-0">
                  <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">
                    {t("profile.mobileMoney")}
                  </p>
                  <h2 id="buy-credits-title" className="mt-1 text-xl font-black text-slate-950">{t("buyCredits.title")}</h2>
                </div>
              </div>
              <div className="mt-4 space-y-3 text-sm font-semibold leading-6 text-slate-600">
                <p>{t("buyCredits.working")}</p>
                <p className="rounded-2xl bg-slate-50 px-4 py-3 text-slate-700">{t("buyCredits.earnInstead")}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  closeBuyCredits();
                  onShareCredits?.();
                }}
                className="mt-5 h-12 w-full rounded-2xl bg-slate-950 px-4 text-sm font-black text-white"
              >
                {t("buyCredits.shareInstead")}
              </button>
              <button type="button" onClick={closeBuyCredits} className="mt-2 h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-sm font-black text-slate-700">
                {t("common.close")}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        )}
      </CenteredModal>

      <CenteredModal open={creditHelpOpen} onClose={() => setCreditHelpOpen(false)} labelledBy="visibility-credit-help-title" maxWidth="max-w-lg">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-sky-700 text-lg font-black text-white shadow-md shadow-sky-500/30">?</span>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("profile.visibilityWallet")}</p>
            <h2 id="visibility-credit-help-title" className="mt-1 text-xl font-black text-slate-950">{t("profile.howCreditsWork")}</h2>
          </div>
        </div>
        <div className="mt-4 space-y-3 text-sm font-semibold leading-6 text-slate-600">
          <p>{t("profile.creditsExplain1")}</p>

          <section className="overflow-hidden rounded-[24px] bg-gradient-to-br from-slate-950 via-slate-900 to-sky-950 p-4 text-white shadow-lg shadow-slate-950/10">
            <p className="text-[11px] font-black uppercase tracking-[0.16em] text-sky-300">{t("profile.creditsUsesTitle")}</p>
            <div className="mt-3 grid gap-2.5">
              <VisibilityCreditUse
                icon={HiOutlineMegaphone}
                title={t("profile.creditUseExploreTitle")}
                description={t("profile.creditUseExplore")}
                iconClassName="bg-sky-400/15 text-sky-300"
              />
              <VisibilityCreditUse
                icon={HiOutlineShoppingBag}
                title={t("profile.creditUseUrMallTitle")}
                description={t("profile.creditUseUrMall")}
                iconClassName="bg-emerald-400/15 text-emerald-300"
              />
              <VisibilityCreditUse
                icon={HiOutlineTruck}
                title={t("profile.creditUseUrRideTitle")}
                description={t("profile.creditUseUrRide")}
                iconClassName="bg-violet-400/15 text-violet-300"
              />
            </div>
          </section>

          <p className="rounded-2xl border border-sky-100 bg-sky-50 px-4 py-3 text-sky-950">{t("profile.creditsExplainMid")}</p>
          <p className="rounded-2xl bg-slate-50 px-4 py-3 text-slate-700">{t("profile.creditsExplain2")}</p>
        </div>
        <button type="button" onClick={() => setCreditHelpOpen(false)} className="mt-5 h-12 w-full rounded-2xl bg-slate-950 px-4 text-sm font-black text-white">
          {t("profile.understood")}
        </button>
      </CenteredModal>

      <ShareVisibilityCreditsModal
        open={shareCreditOpen}
        onClose={() => setShareCreditOpen(false)}
        balance={creditWallet?.balance || 0}
        loading={creditLoading}
        currentUserId={currentUserId}
        onLookup={onLookupCreditRecipient}
        onTransfer={onTransferCredits}
      />
    </section>
  );
}

function VisibilityCreditUse({ description, icon: Icon, iconClassName, title }) {
  useUiLocale();
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.07] p-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-xl ${iconClassName}`}>
        <Icon />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-black text-white">{translateUi(title)}</p>
        <p className="mt-0.5 text-xs font-semibold leading-5 text-slate-300">{translateUi(description)}</p>
      </div>
    </div>
  );
}

function CreditMenuAction({ helper = "", icon: Icon, label, onClick }) {
  useUiLocale();
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-slate-700 transition hover:bg-sky-50 hover:text-sky-800"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-lg text-sky-700">
        <Icon />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-black">{translateUi(label)}</span>
        {helper ? <span className="mt-0.5 block text-[11px] font-semibold text-slate-500">{translateUi(helper)}</span> : null}
      </span>
    </button>
  );
}

function PaymentMethodButton({ helper, icon: Icon, label, onClick }) {
  useUiLocale();
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ y: -2, scale: 1.01 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: "spring", stiffness: 420, damping: 24 }}
      className="flex w-full items-center gap-4 rounded-2xl border border-sky-100 bg-gradient-to-r from-sky-50 to-white p-4 text-left shadow-sm transition hover:border-sky-300 hover:shadow-md"
    >
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 to-sky-700 text-2xl text-white shadow-md shadow-sky-500/20">
        <Icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-black text-slate-950">{translateUi(label)}</span>
        <span className="mt-1 block text-xs font-semibold text-slate-500">{translateUi(helper)}</span>
      </span>
      <HiOutlineArrowTopRightOnSquare className="shrink-0 text-lg text-sky-700" />
    </motion.button>
  );
}

function formatUsd(amount) {
  const value = Number(amount) || 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value}`;
  }
}

function formatPackagePrice(item) {
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: item.currency,
    });
    const digits = formatter.resolvedOptions().maximumFractionDigits;
    return formatter.format(Number(item.priceMinor || 0) / (10 ** digits));
  } catch {
    return `${item.currency} ${Number(item.priceMinor || 0) / 100}`;
  }
}

// A count in the line under the bio: the number, then what it counts.
function StatInline({ label, loading, value }) {
  useUiLocale();
  return (
    <p className="flex items-baseline gap-1.5 text-sm font-semibold text-slate-500">
      {loading ? (
        <span className="inline-block h-4 w-6 animate-pulse self-center rounded-full bg-slate-200" aria-label={i18nText("ui.literals.k4360a33c8dc2", { value0: label })} />
      ) : (
        <span className="text-base font-black text-slate-950 tabular-nums">{Number(value || 0)}</span>
      )}
      {translateUi(label)}
    </p>
  );
}

function getCoverStyle(coverUrl) {
  const value = coverUrl || "preset:gradient";
  const presets = {
    "preset:gradient": {
      // No cover photo yet: KunThai's own mix of colours.
      backgroundImage: "linear-gradient(120deg, #064e3b 0%, #0f766e 34%, #0369a1 68%, #6d28d9 100%)",
    },
    "preset:animated": {
      backgroundImage: "linear-gradient(120deg, #0c4a6e 0%, #0e7490 35%, #4338ca 70%, #0f766e 100%)",
      backgroundSize: "220% 220%",
      animation: "kuntai-cover-pan 12s ease-in-out infinite",
    },
    "preset:marketplace": {
      backgroundImage: "linear-gradient(120deg, #7c2d12 0%, #d97706 45%, #be185d 100%)",
    },
    "preset:transport": {
      backgroundImage: "linear-gradient(120deg, #0f172a 0%, #1d4ed8 50%, #059669 100%)",
    },
  };

  if (presets[value]) {
    return presets[value];
  }

  return {
    backgroundImage: `linear-gradient(120deg, rgba(15,23,42,0.08), rgba(255,255,255,0.12)), url("${resizedImageUrl(value, { width: 1080, quality: 72 })}")`,
    backgroundSize: "cover",
    backgroundPosition: "center",
  };
}

// The balance on a Visibility Credits card. While it loads, a soft shimmer
// sweeps a number-shaped pill (never "…"); once known, the number counts up
// to the exact balance with a small pop. Reduced motion shows it directly.
export function CreditBalanceValue({ loading, value }) {
  const [shown, setShown] = useState(loading ? 0 : value);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    if (loading) return undefined;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reduce) {
      setShown(value);
      return undefined;
    }
    const controls = animate(shownRef.current, value, {
      duration: Math.min(1.1, 0.35 + Math.abs(value - shownRef.current) / 400),
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => setShown(Math.round(latest)),
    });
    return () => controls.stop();
  }, [loading, value]);

  if (loading) {
    return (
      <span className="kt-credit-balance-loading relative inline-flex h-[1.875rem] w-16 items-center overflow-hidden rounded-xl" role="status" aria-label="Loading balance">
        <span className="kt-credit-balance-sweep absolute inset-0" />
        <span className="relative ml-2 flex gap-1">
          <span className="kt-credit-balance-dot h-1.5 w-1.5 rounded-full" />
          <span className="kt-credit-balance-dot h-1.5 w-1.5 rounded-full" style={{ animationDelay: "0.15s" }} />
          <span className="kt-credit-balance-dot h-1.5 w-1.5 rounded-full" style={{ animationDelay: "0.3s" }} />
        </span>
      </span>
    );
  }

  return (
    <motion.span
      key="credit-balance"
      initial={{ scale: 0.85, opacity: 0.4 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 380, damping: 22 }}
      className="inline-block text-3xl font-black leading-none text-slate-950 tabular-nums"
    >
      {shown}
    </motion.span>
  );
}
