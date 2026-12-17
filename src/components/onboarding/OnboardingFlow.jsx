import { useEffect, useMemo, useRef, useState } from "react";

import { finishOnboarding, updateOnboardingProfile } from "../../Backend/services/onboardingService";
import { isSignedOutError } from "../../Backend/services/onboardingDone";
import { fetchUserTopicFollows, saveUserTopicFollows } from "../../Backend/services/explore/topicService";
import { getActiveCountryProfile } from "../../data/globalCountryProfiles";
import ProfileStep from "./ProfileStep";
import InterestsStep from "./InterestsStep";
import { StepSlideTransition } from "../shared/motion";
import { useI18n, t } from "../../i18n";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";

function normalizeProfile(profile) {
  const countryProfile = getActiveCountryProfile(profile?.country || profile?.countryCode);
  // Names the person saved always win. Otherwise an Apple, Google or Facebook
  // sign-in pre-fills first/last name from the provider (still editable, and
  // Apple requires not asking again for a name it already shared). Phone
  // sign-ups still start empty. providerFirstName/LastName exist only on the
  // raw account profile, so a field the person clears is not refilled.
  const hasUserEnteredName = Boolean(profile?.firstName || profile?.middleName || profile?.lastName);
  const useProviderName = !hasUserEnteredName && Boolean(profile?.providerFirstName || profile?.providerLastName);

  return {
    firstName: profile?.firstName || (useProviderName ? profile.providerFirstName : ""),
    middleName: profile?.middleName || "",
    lastName: profile?.lastName || (useProviderName ? profile.providerLastName : ""),
    displayName: hasUserEnteredName ? profile?.displayName ?? "" : "",
    dateOfBirth: profile?.dateOfBirth ?? "",
    username: profile?.username ?? "",
    city: profile?.city ?? "",
    country: profile?.country || countryProfile.name,
    countryCode: profile?.countryCode || countryProfile.iso2,
    currency: profile?.currency || countryProfile.currency.code,
    // Nothing is pre-selected: the account country counts only once saved or
    // picked, and the phone's dial country is its own explicit choice.
    countryConfirmed: Boolean(profile?.countryConfirmed),
    phoneCountryCode: profile?.phoneCountryCode || "",
    address: profile?.address ?? "",
    email: profile?.email ?? "",
    // Phone sign-ups start with the number they just verified.
    phone: profile?.phone || profile?.verifiedPhone || "",
    verifiedPhone: profile?.verifiedPhone || "",
    avatarUrl: profile?.avatarUrl ?? "",
    socialLinks: profile?.socialLinks ?? [],
    provider: profile?.provider ?? "email",
    providerName: profile?.providerName ?? "Email",
    // "Both" (Personal + Business) is preselected whenever the profile has no
    // valid type yet (empty, or the old "email" placeholder), so a sign-up
    // never starts with nothing chosen. "operator" (set for UrRide operators,
    // read by the admin console) is kept.
    accountType: ["personal", "business", "both", "operator"].includes(profile?.accountType) ? profile.accountType : "both",
    interests: profile?.interests ?? [],
    contentTopics: profile?.contentTopics ?? [],
    primarySurface: profile?.primarySurface ?? "explore",
  };
}

// Saved steps keep their old numbers (2 = identity, 3 = choices, 4 = done).
// Step 1 was a "<provider> connected" welcome screen and the old step 4 a
// summary ("You are ready to enter KunThai"); both are gone, so sign-up is
// the identity screen, then the choices screen, which finishes it. Someone
// who stopped on the old summary comes back to the choices screen.
const FIRST_STEP = 2;
const LAST_STEP = 3;

function clampStep(step) {
  return Math.min(Math.max(Number(step) || FIRST_STEP, FIRST_STEP), LAST_STEP);
}

export default function OnboardingFlow({ profile, onComplete }) {
  useI18n();
  const [step, setStep] = useState(() => clampStep(profile?.onboardingStep));
  const [values, setValues] = useState(() => normalizeProfile(profile));
  const [saving, setSaving] = useState(false);
  const [direction, setDirection] = useState("forward");
  const [finishing, setFinishing] = useState(false);
  const [transitionOrigin, setTransitionOrigin] = useState({ x: "50%", y: "70%" });
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const userEditedRef = useRef(false);
  // Once the person moves between steps, the on-screen step is theirs; a
  // background profile refresh must not send them back to a saved step.
  const navigatedRef = useRef(false);

  const safeValues = useMemo(() => normalizeProfile(values), [values]);

  useEffect(() => {
    if (!profile || finishing || userEditedRef.current) return;

    if (!navigatedRef.current) setStep(clampStep(profile.onboardingStep));
    setValues(normalizeProfile(profile));
    setError("");
    setErrorCode("");
  }, [finishing, profile]);

  // Every step change lands the user at the top of the new screen instead of
  // keeping the scroll position from the previous (often longer) step.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [step]);

  useEffect(() => {
    let active = true;
    fetchUserTopicFollows()
      .then((contentTopics) => {
        if (active) setValues((current) => ({ ...current, contentTopics }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const updateField = (field, value) => {
    userEditedRef.current = true;
    setError("");
    setErrorCode("");
    setValues((current) =>
      typeof field === "object"
        ? {
            ...current,
            ...field,
          }
        : {
            ...current,
            [field]: value,
          },
    );
  };

  const toggleInterest = (interest) => {
    userEditedRef.current = true;
    setValues((current) => {
      const exists = current.interests.includes(interest);
      return {
        ...current,
        interests: exists
          ? current.interests.filter((item) => item !== interest)
          : [...current.interests, interest],
      };
    });
  };

  const toggleContentTopic = (topic) => {
    userEditedRef.current = true;
    setValues((current) => {
      const exists = current.contentTopics.includes(topic);
      return {
        ...current,
        contentTopics: exists
          ? current.contentTopics.filter((item) => item !== topic)
          : [...current.contentTopics, topic],
      };
    });
  };

  // The identity screen saves the account itself (names, birthday, phone,
  // username): the checks that keep accounts real and unique run here.
  const persistStep = async (nextStep) => {
    await updateOnboardingProfile({
      ...safeValues,
      onboardingStep: nextStep,
      onboardingComplete: false,
    });
  };

  const handleNext = async () => {
    const nextStep = Math.min(step + 1, LAST_STEP);
    navigatedRef.current = true;
    setDirection("forward");

    if (saving) return;
    setSaving(true);

    try {
      setError("");
      setErrorCode("");
      await persistStep(nextStep);
      setStep(nextStep);
    } catch (nextError) {
      setError(inlineErrorMessage(nextError, t("onboarding.saveFailed")));
      setErrorCode(nextError.code || "");
    } finally {
      setSaving(false);
    }
  };

  const handleBack = async () => {
    const nextStep = Math.max(step - 1, FIRST_STEP);
    navigatedRef.current = true;
    setDirection("backward");
    setError("");
    setStep(nextStep);
  };

  // "Enter KunThai" (or Skip, which keeps the defaults: Explore first,
  // nothing picked). Saves only this screen's choices and the "done" mark;
  // when the server can't be reached the person goes in anyway and the
  // choices are saved later (finishOnboarding). Only a sign-in that has gone
  // stops them here, with a message.
  const handleFinish = async (event, { skip = false } = {}) => {
    if (saving) return;
    const buttonRect = event?.currentTarget?.getBoundingClientRect?.();
    const origin = buttonRect
      ? { x: `${buttonRect.left + buttonRect.width / 2}px`, y: `${buttonRect.top + buttonRect.height / 2}px` }
      : { x: "50%", y: "70%" };
    const choices = skip
      ? { interests: [], primarySurface: "explore" }
      : { interests: safeValues.interests, primarySurface: safeValues.primarySurface || "explore" };

    navigatedRef.current = true;
    setSaving(true);
    setError("");
    setErrorCode("");

    try {
      // Topics are kept on the phone first and synced on their own; they
      // never hold up entering KunThai.
      if (!skip) saveUserTopicFollows(safeValues.contentTopics, { source: "onboarding" }).catch(() => {});
      const { profile: finishedProfile } = await finishOnboarding(profile?.userId || "", choices);
      setTransitionOrigin(origin);
      setFinishing(true);
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      // Always carry the chosen landing surface: the saved profile echo does
      // not reliably include it, which previously defaulted people to Explore.
      onComplete?.(origin, {
        ...safeValues,
        ...(finishedProfile || {}),
        interests: choices.interests,
        primarySurface: choices.primarySurface,
        onboardingComplete: true,
      });
    } catch (error) {
      setSaving(false);
      setError(isSignedOutError(error) ? t("onboardingFinish.signInAgain") : inlineErrorMessage(error, t("onboarding.completeFailed")));
      setErrorCode(error.code || "");
    }
  };

  let content;

  if (step <= FIRST_STEP) {
    // The first screen: nothing to go back to.
    content = <ProfileStep values={safeValues} saving={saving} error={error} errorCode={errorCode} onChange={updateField} onNext={handleNext} />;
  } else {
    content = (
      <InterestsStep
        values={safeValues}
        saving={saving}
        error={error}
        onToggleInterest={toggleInterest}
        onToggleContentTopic={toggleContentTopic}
        onChange={updateField}
        onBack={handleBack}
        onFinish={(event) => handleFinish(event)}
        onSkip={(event) => handleFinish(event, { skip: true })}
      />
    );
  }

  return (
    <div
      // clip, not hidden: hidden would make this a scroll box and stop the
      // phone's bottom button bar from staying pinned (as html/body/#root do).
      className={`${finishing ? "kt-onboarding-collapse-out" : ""} min-h-screen w-full overflow-x-clip`}
      style={{ "--kt-transition-x": transitionOrigin.x, "--kt-transition-y": transitionOrigin.y }}
    >
      <StepSlideTransition direction={direction} stepKey={step}>
        {content}
      </StepSlideTransition>
    </div>
  );
}
