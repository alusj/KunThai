import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FaApple, FaFacebook } from "react-icons/fa";
import { FcGoogle } from "react-icons/fc";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Eye,
  EyeOff,
  Globe2,
  ShieldAlert,
  UserPlus,
} from "lucide-react";

import supabase from "./Backend/lib/supabaseClient";
import { consumeAuthIntent, enterGuestMode } from "./Backend/services/guestModeService";
import FlagIcon from "./components/FlagIcon";
import { useI18n } from "./i18n";
import {
  requestPhonePasswordRecoveryOtp,
  resendPhoneOtp,
  signInWithPhone,
  signUpWithPhone,
  updateAccountPassword,
  verifyPhoneOtp,
  verifyPhoneRecoveryOtp,
  WHATSAPP_OTP_ENABLED,
} from "./Backend/services/authService";
import {
  clearOtpRequests,
  formatOtpWaitTime,
  getOtpBlockState,
  registerOtpRequest,
} from "./Backend/services/otpRequestGuardService";
import LastOtpNoticeCard from "./components/auth/LastOtpNoticeCard";
import OtpSmsFallbackButton from "./components/auth/OtpSmsFallbackButton";
import { GLOBAL_COUNTRY_CODES } from "./data/globalCountryCodes";
import {
  constrainCountryPhoneInput,
  detectDeviceCountryIso,
  readStoredCountryIso,
  storeCountryContext,
  normalizeCountryPhoneDigits,
  validateCountryPhone,
} from "./data/globalCountryProfiles";
import {
  clearOAuthFlow,
  consumeSwitchAccountPrefill,
  peekOAuthFlow,
  rememberOAuthFlow,
} from "./Backend/services/sessionService";
import {
  checkKunThaiIdentityAvailability,
  isPhoneAlreadyLinkedError,
  PHONE_ALREADY_LINKED_MESSAGE,
} from "./Backend/services/accountIdentityService";
import {
  isNativePlatform,
  OAUTH_SETTLED_EVENT,
  providerQueryParams,
  startNativeOAuth,
} from "./Backend/services/nativeOAuthService";
import FindAccountModal from "./components/auth/FindAccountModal";
import CountrySheet from "./components/auth/CountrySheet";
import "./components/auth/AuthDoor.css";
import EmailRecoveryModal from "./components/auth/EmailRecoveryModal";
import { clearEmailRecoveryFlag, readEmailRecoveryFlag } from "./Backend/services/emailRecoveryService";
import { inlineErrorMessage } from "./Backend/services/friendlyErrorService";
import { takeOAuthReturnFailure } from "./Backend/services/oauthReturnService";
import {
  completeGoogleWebReturn,
  googleDirectAvailable,
  hasGoogleWebReturn,
  prepareGoogleDirectSignIn,
} from "./Backend/services/googleDirectSignIn";
import { uiText as translateUi } from "./i18n/index.js";
import { isNativeApp } from "./Backend/lib/apiUrl";
import { OAUTH_RETURNING_EVENT } from "./Backend/services/oauthProgress";

const isInvalidCredentialsError = (error) =>
  error?.code === "invalid_credentials" || /invalid login credentials/i.test(String(error?.message || ""));

const normalizePhoneDigits = (value, country, existingAccount = false) => {
  if (!country) return "";
  return normalizeCountryPhoneDigits(value, country, { existingAccount });
};

const buildPhoneForAuth = (value, country, existingAccount = false) => {
  if (!country) return "";
  const trimmed = value.trim();

  if (trimmed.startsWith("+")) {
    return `+${trimmed.replace(/\D/g, "")}`;
  }

  return `${country.dialCode}${normalizePhoneDigits(trimmed, country, existingAccount)}`;
};

// The screens scroll inside the sign-in frame (AuthDoor.css), not the page.
const scrollAuthToTop = () => {
  window.requestAnimationFrame(() => {
    document.querySelector(".kt-door__scroll")?.scrollTo?.({ top: 0, behavior: "smooth" });
  });
};

// How long one screen takes to replace another (AuthDoor.css --door-nav-ms).
const DOOR_NAV_MS = 380;
// How deep each screen sits: going deeper moves forward, coming up moves back.
const GUEST_CARD_CLOSE_MS = 220;
const SCREEN_DEPTH = { signin: 0, signup: 1, recovery: 1, signupOtp: 2, recoveryOtp: 2 };

// Which screen shows, and the one leaving while the next comes in. "wait":
// the welcome screen still covers this one, which waits off to the side;
// "from": both are drawn where they start; "run": they move; "done": still.
function useDoorNavigation(screen, covered) {
  const [nav, setNav] = useState(() => ({
    shown: screen,
    leaving: null,
    dir: "forward",
    phase: covered ? "wait" : "done",
  }));

  // A new screen: settled during this render, so the first frame drawn is
  // already the start of the move.
  if (nav.shown !== screen) {
    setNav({
      shown: screen,
      leaving: nav.shown,
      dir: (SCREEN_DEPTH[screen] ?? 0) >= (SCREEN_DEPTH[nav.shown] ?? 0) ? "forward" : "back",
      phase: "from",
    });
  }

  useEffect(() => {
    if (nav.phase === "wait" && covered) return undefined;
    if (nav.phase === "wait" || nav.phase === "from") {
      let second = 0;
      const first = window.requestAnimationFrame(() => {
        second = window.requestAnimationFrame(() => setNav((current) => ({ ...current, phase: "run" })));
      });
      return () => {
        window.cancelAnimationFrame(first);
        window.cancelAnimationFrame(second);
      };
    }
    if (nav.phase === "run") {
      const timer = window.setTimeout(
        () => setNav((current) => ({ ...current, leaving: null, phase: "done" })),
        DOOR_NAV_MS + 60,
      );
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [covered, nav.shown, nav.phase]);

  return nav;
}

// The country to start from: the one chosen before on this phone, otherwise
// the country of the phone's time zone. The person can still change it.
function initialAuthCountry() {
  const iso2 = readStoredCountryIso() || detectDeviceCountryIso();
  return GLOBAL_COUNTRY_CODES.find((item) => item.iso2 === iso2) || null;
}

function DoorNotice({ tone = "info", icon: Icon, children }) {
  return (
    <div className={`kt-door__notice kt-door__notice--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      {Icon ? <Icon size={18} aria-hidden="true" /> : null}
      <span>{children}</span>
    </div>
  );
}

const DoorField = forwardRef(function DoorField({ id, label, className = "", ...props }, ref) {
  return (
    <div className="kt-field">
      <label className="kt-field__label" htmlFor={id}>{label}</label>
      <div className="kt-field__box">
        <input {...props} id={id} ref={ref} className={`kt-field__input ${className}`} />
      </div>
    </div>
  );
});

// Password field with a tap-to-reveal eye. People on phones can't see what
// they type, so a hard-to-see password is a common signup blocker; the toggle
// lets them confirm their entry. Defaults to hidden and never persists the
// revealed state anywhere.
const DoorPasswordField = forwardRef(function DoorPasswordField({ id, label, ...props }, ref) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? t("auth.hidePassword") : t("auth.showPassword");

  return (
    <div className="kt-field">
      <label className="kt-field__label" htmlFor={id}>{label}</label>
      <div className="kt-field__box">
        <input {...props} id={id} ref={ref} type={visible ? "text" : "password"} className="kt-field__input" />
        <button
          type="button"
          className="kt-field__reveal"
          onClick={() => setVisible((current) => !current)}
          aria-label={toggleLabel}
          aria-pressed={visible}
          title={toggleLabel}
        >
          {visible ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
});

// One field: the country (flag and dialling code) opens the country sheet,
// the number is typed beside it. Without a country, tapping the number opens
// the sheet first.
function PhoneField({ id, label, country, value, onValueChange, onOpenCountries, existingAccount = false }) {
  const { t } = useI18n();
  return (
    <div className="kt-field">
      <label className="kt-field__label" htmlFor={id}>{label}</label>
      <div className="kt-field__box">
        <button
          type="button"
          className="kt-field__country"
          onClick={onOpenCountries}
          aria-label={country ? `${t("auth.chooseCountryAria")}: ${country.name} ${country.dialCode}` : t("auth.chooseCountryAria")}
        >
          {country ? (
            <FlagIcon code={country.iso2} className="kt-field__flag" />
          ) : (
            <Globe2 size={20} aria-hidden="true" />
          )}
          <span>{country?.dialCode || t("auth.countryShort")}</span>
          <ChevronDown aria-hidden="true" />
        </button>
        <input
          id={id}
          type="tel"
          inputMode="tel"
          value={value}
          onChange={(event) => {
            if (country) onValueChange(constrainCountryPhoneInput(event.target.value, country, { existingAccount }));
          }}
          onFocus={() => {
            if (!country) onOpenCountries();
          }}
          readOnly={!country}
          placeholder={country?.placeholder || t("auth.chooseCountryFirst")}
          autoComplete="tel"
          className="kt-field__input"
          required
        />
      </div>
    </div>
  );
}

function DoorTop({ onBack }) {
  const { t } = useI18n();
  return (
    <div className="kt-door__top">
      {onBack ? (
        <button type="button" className="kt-door__back kt-glass kt-glass-clear" onClick={onBack} aria-label={t("auth.back")}>
          <ChevronLeft size={26} aria-hidden="true" />
        </button>
      ) : (
        <span className="kt-door__mark" role="img" aria-label="KunThai" />
      )}
    </div>
  );
}

function DoorHead({ title, subtitle }) {
  return (
    <div className="kt-door__head">
      <h1 className="kt-door__title">{title}</h1>
      {subtitle ? <p className="kt-door__subtitle">{subtitle}</p> : null}
    </div>
  );
}

function DoorPrimary({ busy, busyLabel, children, ...props }) {
  return (
    <button {...props} className="kt-door__primary">
      {busy ? (
        <>
          <span className="kt-door__spin" aria-hidden="true" />
          <span>{busyLabel}</span>
        </>
      ) : children}
    </button>
  );
}

const SOCIAL_PROVIDERS = [
  { id: "google", name: "Google", Icon: FcGoogle, label: "auth.continueWithGoogle", busy: "auth.connectingGoogle" },
  { id: "apple", name: "Apple", Icon: FaApple, label: "auth.continueWithApple", busy: "auth.connectingApple" },
  { id: "facebook", name: "Facebook", Icon: FaFacebook, label: "auth.continueWithFacebook", busy: "auth.connectingFacebook", color: "#1877F2" },
];

// Google, Apple and Facebook side by side: each says which account it uses,
// and all three fit on the screen with the phone form above them.
function SocialRow({ providerLoading, isLoading, onOAuth }) {
  const { t } = useI18n();
  return (
    <div className="kt-door__social">
      {SOCIAL_PROVIDERS.map(({ id, name, Icon, label, busy, color }) => {
        const connecting = providerLoading === id;
        return (
          <button
            key={id}
            type="button"
            className="kt-door__provider"
            onClick={() => onOAuth(id)}
            disabled={isLoading}
            aria-label={t(connecting ? busy : label)}
            aria-busy={connecting || undefined}
          >
            <span className="kt-door__provider-icon" style={color ? { color } : undefined}>
              {connecting ? <span className="kt-door__spin" /> : <Icon aria-hidden="true" />}
            </span>
            <span aria-hidden="true">{name}</span>
          </button>
        );
      })}
    </div>
  );
}

const LEGAL_PAGES = {
  terms: "https://kunthai.app/terms",
  standards: "https://kunthai.app/policy-center/community-standards",
};

// Opens a public policy page: the in-app browser in the iOS / Android app,
// a new tab on the web.
async function openLegalPage(event, url) {
  if (!isNativeApp()) return; // the link's own target="_blank" handles the web
  event.preventDefault();
  try {
    const { Browser } = await import("@capacitor/browser");
    await Browser.open({ url });
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

// App Store Guideline 1.2: signing in or up means agreeing to the Terms and
// Community Standards (zero tolerance for objectionable content and abuse).
function TermsAgreementNote() {
  const { t } = useI18n();
  const parts = String(t("authTerms.agreement")).split(/(\{terms\}|\{standards\})/);
  return (
    <p className="kt-door__terms">
      {parts.map((part, index) => {
        const key = part === "{terms}" ? "terms" : part === "{standards}" ? "standards" : "";
        if (!key) return <span key={index}>{part}</span>;
        return (
          <a
            key={index}
            href={LEGAL_PAGES[key]}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => openLegalPage(event, LEGAL_PAGES[key])}
          >
            {t(`authTerms.${key}`)}
          </a>
        );
      })}
    </p>
  );
}

// Names the company behind KunThai on the public front page, so the brand and
// the legal business name are visibly linked. Website only; the text is a legal
// name and stays the same in every language.
function CompanyFooter() {
  if (isNativePlatform()) return null;
  return (
    <p className="kt-door__company" lang="en" dir="ltr">
      © {new Date().getFullYear()} KunThai by KAFT. KunThai is a product of KAFT Limited, Freetown, Sierra Leone.
    </p>
  );
}

// `covered`: the welcome screen is over this one; its first screen waits to
// slide in until the welcome screen leaves.
export default function Login({ finishingSignIn = false, covered = false }) {
  const { t } = useI18n();
  const [mode, setMode] = useState(() => (consumeAuthIntent() === "signup" ? "signup" : "signin"));
  const [signupStep, setSignupStep] = useState("details");
  const [guestPromptOpen, setGuestPromptOpen] = useState(false);
  // The guest card sinks away before it is removed (Go back, a tap outside it, Escape).
  const [guestPromptClosing, setGuestPromptClosing] = useState(false);
  const [guestEntering, setGuestEntering] = useState(false);

  const [signInAccount, setSignInAccount] = useState("");
  const [selectedCountry, setSelectedCountry] = useState(initialAuthCountry);
  const [countrySheetOpen, setCountrySheetOpen] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [pendingPhone, setPendingPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  // When the current phone code was sent; drives the "Send by SMS" fallback.
  const [otpSentAt, setOtpSentAt] = useState(0);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [providerLoading, setProviderLoading] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [phoneConflict, setPhoneConflict] = useState(false);
  // Sign-in with a number that has no KunThai account: offer sign-up instead.
  const [noAccountNumber, setNoAccountNumber] = useState("");
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryPhone, setRecoveryPhone] = useState("");
  const [emailRecoveryOpen, setEmailRecoveryOpen] = useState(false);

  const [forgotChecking, setForgotChecking] = useState(false);
  // Why "Forgot password?" could not start yet, shown right under the link
  // (the form-level error sits above the fold when the keyboard is open).
  const [forgotHint, setForgotHint] = useState("");
  const [recoveryStep, setRecoveryStep] = useState("password");
  const [recoveryActivePhone, setRecoveryActivePhone] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [recoveryOtp, setRecoveryOtp] = useState("");
  const [lastOtpNoticeOpen, setLastOtpNoticeOpen] = useState(false);
  const otpInputRef = useRef(null);
  const scrollRef = useRef(null);

  const redirectTo = window.location.origin;
  const phoneDigits = useMemo(
    () => normalizePhoneDigits(phoneNumber, selectedCountry),
    [phoneNumber, selectedCountry],
  );

  // Not while KunThai is entering as a guest: that would leave the person
  // unsure whether it happened.
  const guestCanClose = guestPromptOpen && !guestPromptClosing && !guestEntering;
  const closeGuestPrompt = () => {
    if (guestCanClose) setGuestPromptClosing(true);
  };

  useEffect(() => {
    if (!guestPromptClosing) return undefined;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const timer = window.setTimeout(() => {
      setGuestPromptOpen(false);
      setGuestPromptClosing(false);
    }, still ? 0 : GUEST_CARD_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [guestPromptClosing]);

  useEffect(() => {
    if (!guestCanClose) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setGuestPromptClosing(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [guestCanClose]);

  useEffect(() => {
    const prefill = consumeSwitchAccountPrefill();
    if (!prefill?.identifier) return;

    setMode("signin");
    setSignInAccount(prefill.identifier);
    setMessage(t("auth.msgSignInToContinue", { name: prefill.displayName || prefill.identifier }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Web: a social sign-in that failed on the way back (provider/Supabase error,
  // or a code that could not be exchanged) used to drop the person silently on
  // this screen. Say what went wrong instead.
  useEffect(() => {
    let active = true;
    const flow = peekOAuthFlow();
    takeOAuthReturnFailure(supabase, flow?.provider).then((failure) => {
      if (!active || !failure) return;
      clearOAuthFlow();
      // An email recovery link that could not be used (expired, or opened in
      // another browser than the one that asked for it).
      if (!flow && readEmailRecoveryFlag()) {
        clearEmailRecoveryFlag();
        setError(t("auth.emailRecovery.linkFailed"));
        return;
      }
      setError(failure);
    });
    return () => {
      active = false;
    };
    // Once per page load; `t` only reads the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native OAuth completes asynchronously through the deep-link callback. This
  // listener releases the provider button and surfaces provider/cancel errors;
  // on success the auth-state change routes away from Login on its own.
  // From the moment Google / Facebook / Apple hand back an account until the
  // app routes away, the form stays covered by "Signing you in...".
  const [completingSignIn, setCompletingSignIn] = useState(() => hasGoogleWebReturn());
  // Web: back from "Continue with Google" through kunthai.app. On success the
  // auth-state change routes away from Login; otherwise say what happened.
  useEffect(() => {
    if (!hasGoogleWebReturn()) return undefined;
    let active = true;
    completeGoogleWebReturn(supabase).then((result) => {
      if (!active || !result || result.status === "success") return;
      setCompletingSignIn(false);
      clearOAuthFlow();
      if (result.status === "error") setError(result.message || t("auth.errUnableSignIn"));
    });
    return () => {
      active = false;
    };
    // Once per page load; `t` only reads the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    function handleReturning(event) {
      setCompletingSignIn(event.detail?.active !== false);
    }
    window.addEventListener(OAUTH_RETURNING_EVENT, handleReturning);
    return () => window.removeEventListener(OAUTH_RETURNING_EVENT, handleReturning);
  }, []);
  // Never leave the cover up if nothing routes away (a stalled network).
  useEffect(() => {
    if (!completingSignIn || finishingSignIn) return undefined;
    const timer = window.setTimeout(() => setCompletingSignIn(false), 25000);
    return () => window.clearTimeout(timer);
  }, [completingSignIn, finishingSignIn]);

  useEffect(() => {
    function handleOAuthSettled(event) {
      const detail = event.detail || {};
      setProviderLoading("");
      if (detail.status !== "success") setCompletingSignIn(false);
      if (detail.status === "error") {
        const emailLink = !peekOAuthFlow() && readEmailRecoveryFlag();
        clearOAuthFlow();
        if (emailLink) {
          clearEmailRecoveryFlag();
          setError(t("auth.emailRecovery.linkFailed"));
          return;
        }
        setError(inlineErrorMessage(detail, t("auth.errUnableSignIn")));
      } else if (detail.status === "cancelled") {
        clearOAuthFlow();
      }
    }

    window.addEventListener(OAUTH_SETTLED_EVENT, handleOAuthSettled);
    return () => window.removeEventListener(OAUTH_SETTLED_EVENT, handleOAuthSettled);
  }, [t]);

  function resetMessages() {
    setError("");
    setMessage("");
    setPhoneConflict(false);
    setNoAccountNumber("");
  }

  function handleCountryChange(country) {
    setSelectedCountry(country);
    setSignInAccount("");
    setPhoneNumber("");
    resetMessages();
  }

  function switchMode(nextMode) {
    setMode(nextMode);
    setSignupStep("details");
    setConfirmPassword("");
    setOtpCode("");
    setPendingPhone("");
    setRecoveryOpen(false);
    setRecoveryPhone("");
    setRecoveryStep("password");
    setRecoveryOtp("");
    setNewPassword("");
    setConfirmNewPassword("");
    setLastOtpNoticeOpen(false);
    resetMessages();
    scrollAuthToTop();
  }

  async function handleOAuth(provider, intent = "signin") {
    try {
      resetMessages();
      setProviderLoading(provider);
      rememberOAuthFlow(provider, intent);

      if (isNativePlatform()) {
        // Native: open the provider in the system browser. The deep-link
        // callback establishes the session; the settled-event listener above
        // clears this loading state (success, cancel, or error).
        await startNativeOAuth({ provider, intent });
        return;
      }

      // Google through kunthai.app, so Google's account chooser shows
      // kunthai.app instead of the Supabase address (googleDirectSignIn.js).
      if (provider === "google" && googleDirectAvailable({ origin: window.location.origin })) {
        const url = await prepareGoogleDirectSignIn({
          native: false,
          prompt: providerQueryParams(provider, intent).prompt,
        });
        window.location.assign(url);
        return;
      }

      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo,
          queryParams: providerQueryParams(provider, intent),
        },
      });

      if (authError) {
        throw authError;
      }
      // Web redirects the page to the provider; nothing else runs here.
    } catch (err) {
      clearOAuthFlow();
      setError(inlineErrorMessage(err, t("auth.errContinueProvider", { provider })));
      setProviderLoading("");
    }
  }

  function validatePhoneDigits(digits, country, existingAccount = false) {
    if (!country) {
      setError(t("auth.errChooseCountryPhone"));
      return false;
    }

    if (!validateCountryPhone(digits, country, { existingAccount }).valid) {
      const expected =
        country.minLength === country.maxLength
          ? t("auth.expectedDigits", { n: country.minLength })
          : t("auth.expectedDigitsRange", { min: country.minLength, max: country.maxLength });

      setError(t("auth.errPhoneDigits", { country: country.name, expected }));
      return false;
    }

    return true;
  }

  function validatePhoneSignup() {
    return validatePhoneDigits(phoneDigits, selectedCountry);
  }

  async function handleSignInWithPhone(event) {
    event.preventDefault();

    const account = signInAccount.trim();
    const authPhone = buildPhoneForAuth(account, selectedCountry, true);

    try {
      resetMessages();
      setLoading(true);

      if (!validatePhoneDigits(account, selectedCountry, true)) {
        return;
      }
      const response = await signInWithPhone(authPhone, password);

      if (response.error) {
        throw response.error;
      }

      setMessage(t("auth.msgWelcomeBack"));
    } catch (err) {
      // New people often try "Log in" first. When the number has no account,
      // say so and offer sign-up instead of "Invalid login credentials". The
      // signup preflight is the existence check (phone_exists = registered).
      if (isInvalidCredentialsError(err)) {
        const registered = await checkKunThaiIdentityAvailability({ phone: authPhone, country: selectedCountry })
          .then(() => false)
          .catch((lookupError) => (isPhoneAlreadyLinkedError(lookupError) ? true : null));
        if (registered === false) {
          // Shown above the button, which turns into "Sign up instead".
          setNoAccountNumber(account);
          return;
        }
      }

      setError(inlineErrorMessage(err, t("auth.errUnableSignIn")));
    } finally {
      setLoading(false);
    }
  }

  // "Forgot password?" under the password field. Checks the number first:
  // an unregistered number gets the "Sign up instead" notice, not an OTP.
  async function handleForgotPassword() {
    if (forgotChecking || isLoading) return;
    resetMessages();
    setForgotHint("");
    const account = signInAccount.trim();
    const digits = normalizePhoneDigits(account, selectedCountry, true);
    if (!validatePhoneDigits(account, selectedCountry, true)) {
      // validatePhoneDigits set the form error; repeat it beside the link and
      // put the cursor in the number field so the next step is obvious.
      setForgotHint(
        !selectedCountry
          ? t("auth.errChooseCountryPhone")
          : !digits
            ? t("auth.forgotNeedNumber")
            : t("auth.errPhoneDigits", {
              country: selectedCountry.name,
              expected: selectedCountry.minLength === selectedCountry.maxLength
                ? t("auth.expectedDigits", { n: selectedCountry.minLength })
                : t("auth.expectedDigitsRange", { min: selectedCountry.minLength, max: selectedCountry.maxLength }),
            }),
      );
      if (typeof document !== "undefined") document.getElementById("kt-signin-phone")?.focus();
      return;
    }

    setForgotChecking(true);
    // The signup preflight is the existence check (phone_exists = registered).
    const registered = await checkKunThaiIdentityAvailability({
      phone: buildPhoneForAuth(account, selectedCountry, true),
      country: selectedCountry,
    })
      .then(() => false)
      .catch((lookupError) => (isPhoneAlreadyLinkedError(lookupError) ? true : null));
    setForgotChecking(false);

    if (registered === false) {
      setNoAccountNumber(account);
      return;
    }
    // Registered, or the check could not run: the OTP request decides.
    beginPasswordRecovery();
  }

  function beginPasswordRecovery() {
    if (!selectedCountry) {
      setError(t("auth.errChooseCountryRecover"));
      return;
    }
    const authPhone = buildPhoneForAuth(signInAccount.trim(), selectedCountry, true);
    const blockState = getOtpBlockState(authPhone);
    if (blockState.blocked) {
      setError(t("auth.errOtpLimit", { time: formatOtpWaitTime(blockState.blockedUntil) }));
      return;
    }

    resetMessages();
    setRecoveryActivePhone(authPhone);
    setRecoveryStep("password");
    setNewPassword("");
    setConfirmNewPassword("");
    setRecoveryOtp("");
    setMode("recovery");
    scrollAuthToTop();
  }

  async function handleRecoveryPasswordSubmit(event) {
    event.preventDefault();

    if (newPassword.length < 6) {
      setError(t("auth.errNewPasswordLength"));
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError(t("auth.errPasswordsNoMatch"));
      return;
    }

    try {
      resetMessages();
      setLoading(true);

      const guard = registerOtpRequest(recoveryActivePhone);
      const { error: otpError } = await requestPhonePasswordRecoveryOtp(recoveryActivePhone);
      if (otpError) throw otpError;

      setOtpSentAt(Date.now());
      setRecoveryStep("otp");
      setMessage(t("auth.msgOtpSentConfirm", { phone: recoveryActivePhone }));
      if (guard.isSecond) setLastOtpNoticeOpen(true);
      scrollAuthToTop();
    } catch (err) {
      setError(inlineErrorMessage(err, t("auth.errUnableSendRecoveryOtp")));
    } finally {
      setLoading(false);
    }
  }

  async function handleRecoveryOtpVerify(event) {
    event.preventDefault();

    try {
      resetMessages();
      setLoading(true);

      const { error: verifyError } = await verifyPhoneRecoveryOtp(recoveryActivePhone, recoveryOtp.trim());
      if (verifyError) throw verifyError;

      clearOtpRequests(recoveryActivePhone);
      const { error: passwordError } = await updateAccountPassword(newPassword);
      if (passwordError) {
        setError(t("auth.errPasswordNotSaved"));
        return;
      }

      setMessage(t("auth.msgPasswordUpdated"));
    } catch (err) {
      setError(inlineErrorMessage(err, t("auth.errUnableVerifyOtp")));
    } finally {
      setLoading(false);
    }
  }

  async function handleRecoveryResendOtp() {
    try {
      resetMessages();
      setLoading(true);

      const guard = registerOtpRequest(recoveryActivePhone);
      const { error: otpError } = await requestPhonePasswordRecoveryOtp(recoveryActivePhone);
      if (otpError) throw otpError;

      setOtpSentAt(Date.now());
      setMessage(t("auth.msgOtpResent"));
      if (guard.isSecond) setLastOtpNoticeOpen(true);
    } catch (err) {
      setError(inlineErrorMessage(err, t("auth.errUnableResendOtp")));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateAccount(event) {
    event.preventDefault();

    if (password !== confirmPassword) {
      setError(t("auth.errPasswordsNoMatch"));
      return;
    }

    if (!validatePhoneSignup()) {
      return;
    }

    try {
      resetMessages();
      setLoading(true);

      const signupPhone = buildPhoneForAuth(phoneNumber, selectedCountry);
      const blockState = getOtpBlockState(signupPhone);
      if (blockState.blocked) {
        setError(t("auth.errOtpLimit", { time: formatOtpWaitTime(blockState.blockedUntil) }));
        return;
      }

      const { error: authError } = await signUpWithPhone(signupPhone, password, selectedCountry);

      if (authError) {
        throw authError;
      }

      const guard = registerOtpRequest(signupPhone);
      setPendingPhone(signupPhone);
      setOtpSentAt(Date.now());
      setSignupStep("otp");
      setMessage(t("auth.msgOtpSentVerify"));
      if (guard.isSecond) setLastOtpNoticeOpen(true);
      scrollAuthToTop();
    } catch (err) {
      if (isPhoneAlreadyLinkedError(err)) {
        setPhoneConflict(true);
        setRecoveryPhone(buildPhoneForAuth(phoneNumber, selectedCountry));
        setError(PHONE_ALREADY_LINKED_MESSAGE);
        return;
      }

      setError(inlineErrorMessage(err, t("auth.errUnableCreate")));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyPhoneOtp(event) {
    event.preventDefault();

    try {
      resetMessages();
      setLoading(true);

      const { error: authError } = await verifyPhoneOtp(pendingPhone, otpCode.trim());

      if (authError) {
        throw authError;
      }

      clearOtpRequests(pendingPhone);
      setMessage(t("auth.msgPhoneVerified"));
    } catch (err) {
      setError(inlineErrorMessage(err, t("auth.errUnableVerifyOtp")));
    } finally {
      setLoading(false);
    }
  }

  async function handleResendPhoneOtp() {
    try {
      resetMessages();
      setLoading(true);

      const guard = registerOtpRequest(pendingPhone);
      const { error: authError } = await resendPhoneOtp(pendingPhone);

      if (authError) {
        throw authError;
      }

      setOtpSentAt(Date.now());
      setMessage(t("auth.msgOtpResent"));
      if (guard.isSecond) setLastOtpNoticeOpen(true);
    } catch (err) {
      setError(inlineErrorMessage(err, t("auth.errUnableResendOtp")));
    } finally {
      setLoading(false);
    }
  }

  const isLoading = providerLoading !== "" || loading;
  const forgotVisible = Boolean(selectedCountry);
  const screen = mode === "signin"
    ? "signin"
    : mode === "signup"
      ? (signupStep === "otp" ? "signupOtp" : "signup")
      : (recoveryStep === "otp" ? "recoveryOtp" : "recovery");
  const nav = useDoorNavigation(screen, covered);

  // Every new screen starts at its top.
  useLayoutEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [nav.shown]);

  const openCountries = () => setCountrySheetOpen(true);

  const notices = (
    <div className="kt-door__notices">
      {message ? <DoorNotice tone="success" icon={CheckCircle2}>{translateUi(message)}</DoorNotice> : null}
      {error ? <DoorNotice tone="danger" icon={AlertCircle}>{translateUi(error)}</DoorNotice> : null}
      {phoneConflict ? (
        <button type="button" className="kt-door__secondary" onClick={() => setRecoveryOpen(true)}>
          {t("auth.findMyAccount")}
        </button>
      ) : null}
    </div>
  );

  const otherWaysIn = (intent) => (
    <>
      <p className={`kt-door__or${intent === "signin" ? " kt-door__or--close" : ""}`}>{t("authScreen.continueWith")}</p>
      <SocialRow
        providerLoading={providerLoading}
        isLoading={isLoading}
        onOAuth={(provider) => handleOAuth(provider, intent)}
      />
    </>
  );

  function renderScreen(key) {
    if (key === "signin") {
      return (
        <>
          <div className="kt-door__lead">
            <DoorHead title={t("authScreen.signInTitle")} />
          </div>
          <form onSubmit={handleSignInWithPhone} className="kt-door__form">
            <PhoneField
              id="kt-signin-phone"
              existingAccount
              label={t("authScreen.phoneLabel")}
              country={selectedCountry}
              value={signInAccount}
              onOpenCountries={openCountries}
              onValueChange={(value) => {
                setSignInAccount(value);
                setNoAccountNumber("");
                setForgotHint("");
              }}
            />

            <DoorPasswordField
              id="kt-signin-password"
              label={t("auth.password")}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t("auth.enterPassword")}
              autoComplete="current-password"
              required
            />

            {/* Opens under the password as soon as a country is known. */}
            <div
              className={`kt-door__reveal-row${forgotVisible ? " is-open" : ""}`}
              aria-hidden={!forgotVisible}
              inert={forgotVisible ? undefined : "true"}
            >
              <div>
                <div className="kt-door__forgot">
                  <button
                    type="button"
                    className="kt-door__link"
                    onClick={handleForgotPassword}
                    disabled={isLoading || forgotChecking}
                  >
                    {forgotChecking ? t("auth.forgotChecking") : t("auth.forgotPassword")}
                  </button>
                  {forgotHint ? <p role="alert" className="kt-door__hint">{translateUi(forgotHint)}</p> : null}
                </div>
              </div>
            </div>

            {notices}

            <div>
              {/* Unregistered number: the notice opens above the button (pushing
                  it down) and the button becomes "Sign up instead". */}
              <div className={`kt-door__unfold${noAccountNumber ? " is-open" : ""}`} aria-hidden={!noAccountNumber}>
                <div>
                  <div role={noAccountNumber ? "alert" : undefined} className="kt-door__notice kt-door__notice--info">
                    <UserPlus size={18} aria-hidden="true" />
                    <span>{t("auth.errNoAccountForNumber")}</span>
                  </div>
                </div>
              </div>

              {noAccountNumber ? (
                <button
                  type="button"
                  className="kt-door__primary"
                  onClick={() => {
                    const number = noAccountNumber;
                    switchMode("signup");
                    setPhoneNumber(number);
                  }}
                >
                  {t("auth.signUpInstead")}
                </button>
              ) : (
                <DoorPrimary type="submit" disabled={isLoading} busy={loading} busyLabel={t("authScreen.signingIn")}>
                  {t("authScreen.signInAction")}
                </DoorPrimary>
              )}
            </div>

            <button
              type="button"
              className="kt-door__guest"
              onClick={() => setGuestPromptOpen(true)}
              disabled={isLoading}
            >
              <Eye size={20} aria-hidden="true" />
              <span>{t("auth.visitAsGuest")}</span>
            </button>

            <button
              type="button"
              className="kt-door__link kt-door__link--center"
              onClick={() => {
                resetMessages();
                setEmailRecoveryOpen(true);
              }}
              disabled={isLoading}
            >
              {t("auth.emailRecovery.entry")}
            </button>
          </form>

          {otherWaysIn("signin")}

          <TermsAgreementNote />
          <CompanyFooter />
        </>
      );
    }

    if (key === "signup") {
      return (
        <>
          <DoorTop onBack={() => switchMode("signin")} />
          <DoorHead title={t("authScreen.signUpTitle")} subtitle={t("authScreen.signUpSubtitle")} />
          <form onSubmit={handleCreateAccount} className="kt-door__form">
            <PhoneField
              id="kt-signup-phone"
              label={t("authScreen.phoneLabel")}
              country={selectedCountry}
              value={phoneNumber}
              onOpenCountries={openCountries}
              onValueChange={setPhoneNumber}
            />

            <DoorPasswordField
              id="kt-signup-password"
              label={t("auth.password")}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t("auth.enterPassword")}
              autoComplete="new-password"
              required
            />

            <DoorPasswordField
              id="kt-signup-confirm"
              label={t("auth.confirmPassword")}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder={t("auth.confirmPasswordPlaceholder")}
              autoComplete="new-password"
              required
            />

            {notices}

            <DoorPrimary type="submit" disabled={isLoading} busy={loading} busyLabel={t("authScreen.creatingAccount")}>
              {t("authScreen.signUpAction")}
            </DoorPrimary>
          </form>

          {otherWaysIn("signup")}

          <TermsAgreementNote />
        </>
      );
    }

    if (key === "signupOtp") {
      return (
        <>
          <DoorTop
            onBack={() => {
              resetMessages();
              setSignupStep("details");
            }}
          />
          <DoorHead
            title={t("auth.verifyPhoneTitle")}
            subtitle={t(WHATSAPP_OTP_ENABLED ? "auth.otpSentToWhatsApp" : "auth.otpSentTo", { phone: pendingPhone })}
          />
          <form onSubmit={handleVerifyPhoneOtp} className="kt-door__form">
            <DoorField
              id="kt-signup-code"
              label={t("authScreen.codeLabel")}
              type="text"
              inputMode="numeric"
              ref={otpInputRef}
              value={otpCode}
              onChange={(event) => setOtpCode(event.target.value.replace(/\D/g, "").slice(0, 8))}
              autoComplete="one-time-code"
              className="kt-field__input--code"
              required
            />

            {notices}

            <DoorPrimary type="submit" disabled={isLoading} busy={loading} busyLabel={t("auth.verifying")}>
              {t("auth.verifyPhone")}
            </DoorPrimary>

            <button
              type="button"
              className="kt-door__link kt-door__link--center"
              onClick={handleResendPhoneOtp}
              disabled={isLoading}
            >
              {t("authScreen.resendCode")}
            </button>

            {WHATSAPP_OTP_ENABLED ? (
              <div className="kt-door__sms">
                <OtpSmsFallbackButton phone={pendingPhone} sentAt={otpSentAt} disabled={isLoading} />
              </div>
            ) : null}
          </form>
        </>
      );
    }

    if (key === "recovery") {
      return (
        <>
          <DoorTop onBack={() => switchMode("signin")} />
          <DoorHead
            title={t("auth.resetPasswordTitle")}
            subtitle={t("auth.resetPasswordSubtitle", { phone: recoveryActivePhone })}
          />
          <form onSubmit={handleRecoveryPasswordSubmit} className="kt-door__form">
            <DoorPasswordField
              id="kt-recovery-password"
              label={t("auth.newPassword")}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder={t("auth.enterNewPassword")}
              autoComplete="new-password"
              required
            />

            <DoorPasswordField
              id="kt-recovery-confirm"
              label={t("auth.confirmNewPassword")}
              value={confirmNewPassword}
              onChange={(event) => setConfirmNewPassword(event.target.value)}
              placeholder={t("auth.confirmNewPasswordPlaceholder")}
              autoComplete="new-password"
              required
            />

            {notices}

            <DoorPrimary type="submit" disabled={isLoading} busy={loading} busyLabel={t("auth.sendingOtp")}>
              {t("auth.sendVerificationOtp")}
            </DoorPrimary>
          </form>
        </>
      );
    }

    // key === "recoveryOtp"
    return (
      <>
        <DoorTop
          onBack={() => {
            resetMessages();
            setRecoveryStep("password");
          }}
        />
        <DoorHead
          title={t("auth.confirmItsYouTitle")}
          subtitle={t(WHATSAPP_OTP_ENABLED ? "auth.recoveryOtpSubtitleWhatsApp" : "auth.recoveryOtpSubtitle", { phone: recoveryActivePhone })}
        />
        <form onSubmit={handleRecoveryOtpVerify} className="kt-door__form">
          <DoorField
            id="kt-recovery-code"
            label={t("authScreen.codeLabel")}
            type="text"
            inputMode="numeric"
            ref={otpInputRef}
            value={recoveryOtp}
            onChange={(event) => setRecoveryOtp(event.target.value.replace(/\D/g, "").slice(0, 8))}
            autoComplete="one-time-code"
            className="kt-field__input--code"
            required
          />

          {notices}

          <DoorPrimary type="submit" disabled={isLoading} busy={loading} busyLabel={t("auth.verifying")}>
            {t("auth.verifyUpdatePassword")}
          </DoorPrimary>

          <button
            type="button"
            className="kt-door__link kt-door__link--center"
            onClick={handleRecoveryResendOtp}
            disabled={isLoading}
          >
            {t("authScreen.resendCode")}
          </button>

          {WHATSAPP_OTP_ENABLED ? (
            <div className="kt-door__sms">
              <OtpSmsFallbackButton phone={recoveryActivePhone} sentAt={otpSentAt} disabled={isLoading} />
            </div>
          ) : null}
        </form>
      </>
    );
  }

  // "New to KunThai? Sign up" under sign-in, and the way back under sign-up.
  const foot = screen === "signin"
    ? { text: t("authScreen.newHere"), action: t("authScreen.signUpLink"), go: () => switchMode("signup") }
    : screen === "signup"
      ? { text: t("authScreen.haveAccount"), action: t("authScreen.signInLink"), go: () => switchMode("signin") }
      : null;

  return (
    <div className={`kt-door kt-auth-shell${foot ? " has-foot" : ""}`}>
      {finishingSignIn || completingSignIn ? (
        // Signed in; the account check is still running. Cover the form so it
        // does not look like sign-in bounced back to this screen.
        <div role="status" aria-live="polite" className="kt-door__cover">
          <span className="kt-door__cover-mark" aria-hidden="true">
            <span className="kt-door__mark" />
          </span>
          <p>{t("auth.signingYouIn")}</p>
        </div>
      ) : null}

      <div ref={scrollRef} className="kt-door__scroll">
        <div className={`kt-door__stage is-${nav.dir} is-${nav.phase === "wait" ? "from" : nav.phase}`}>
          {nav.leaving ? (
            <section key={nav.leaving} className="kt-door__screen is-leaving" aria-hidden="true" inert="true">
              {renderScreen(nav.leaving)}
            </section>
          ) : null}
          <section key={nav.shown} className="kt-door__screen is-current">
            {renderScreen(nav.shown)}
          </section>
        </div>
      </div>

      {foot ? (
        <div key={screen} className={`kt-door__foot${nav.phase === "wait" ? " is-waiting" : ""}`}>
          <span>{foot.text}</span>
          <button type="button" className="kt-door__foot-link" onClick={foot.go} disabled={isLoading}>
            {foot.action}
          </button>
        </div>
      ) : null}

      <CountrySheet
        open={countrySheetOpen}
        country={selectedCountry}
        onClose={() => setCountrySheetOpen(false)}
        onPick={(item) => {
          storeCountryContext(item);
          handleCountryChange(item);
          setCountrySheetOpen(false);
        }}
      />

      <LastOtpNoticeCard
        open={lastOtpNoticeOpen}
        onCancel={() => setLastOtpNoticeOpen(false)}
        onVerify={() => {
          setLastOtpNoticeOpen(false);
          otpInputRef.current?.focus();
        }}
      />

      {recoveryOpen ? (
        <FindAccountModal
          country={selectedCountry}
          phone={recoveryPhone}
          redirectTo={redirectTo}
          onClose={() => setRecoveryOpen(false)}
          onTryAnotherNumber={() => {
            setRecoveryOpen(false);
            setPhoneNumber("");
            setRecoveryPhone("");
            resetMessages();
          }}
        />
      ) : null}

      {emailRecoveryOpen ? <EmailRecoveryModal onClose={() => setEmailRecoveryOpen(false)} /> : null}

      {guestPromptOpen ? (
        <div
          className={`kt-door__scrim${guestPromptClosing ? " is-closing" : ""}`}
          role="presentation"
          // A tap on the dimmed area around the card (not on the card) closes it.
          onClick={(event) => {
            if (event.target === event.currentTarget) closeGuestPrompt();
          }}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="kt-guest-title"
            className="kt-door__dialog"
          >
            <span className="kt-door__dialog-icon">
              <ShieldAlert size={24} aria-hidden="true" />
            </span>
            <h2 id="kt-guest-title">{t("auth.guestTitle")}</h2>
            <p>{t("auth.guestBody")}</p>
            <div className="kt-door__dialog-actions">
              <button
                type="button"
                className="kt-door__secondary"
                onClick={closeGuestPrompt}
                disabled={guestEntering}
              >
                {t("auth.guestGoBack")}
              </button>
              <button
                type="button"
                className="kt-door__primary"
                disabled={guestEntering}
                onClick={async () => {
                  setGuestEntering(true);
                  try {
                    await enterGuestMode();
                  } catch (guestError) {
                    setError(inlineErrorMessage(guestError, t("auth.errUnableGuest")));
                    setGuestPromptOpen(false);
                  } finally {
                    setGuestEntering(false);
                  }
                }}
              >
                {guestEntering ? t("auth.guestEntering") : t("auth.guestEnter")}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
