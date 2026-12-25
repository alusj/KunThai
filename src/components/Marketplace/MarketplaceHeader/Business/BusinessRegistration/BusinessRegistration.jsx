import { useEffect, useRef, useState } from "react";
import { Building2, CheckCircle2, MapPin, ShieldCheck, Truck } from "lucide-react";

import BusinessSellerEntryAnimation from "./BusinessSellerEntryAnimation";
import NearbyAreaScreen from "../../../../transport/NearbyAreaScreen";
import { clearSavedSellerDraft, hasSavedSellerDraft, useSellerRegistration } from "../../../../../Backend/hooks/useSellerRegistration";
import CancelRegistrationButton from "../../../../shared/CancelRegistrationButton";
import RegistrationSteps from "../../../../shared/RegistrationSteps";
import AppBackTab from "../../../../shared/AppBackTab";
import AccountSetupLoader from "../../../../shared/AccountSetupLoader";
import CenteredModal from "../../../../shared/CenteredModal";
import { ScreenSlideTransition, StepSlideTransition } from "../../../../shared/motion";
import { useDirectionalStep } from "../../../../shared/motionHooks";
import BusinessIdentityStep from "./BusinessIdentityStep";
import BusinessEditSections from "./BusinessEditSections";
import LiveBusinessPreview from "./LiveBusinessPreview";
import LocationContactStep from "./LocationContactStep";
import OperationsStep from "./OperationsStep";
import ReviewSubmitStep from "./ReviewSubmitStep";
import TrustPayoutStep from "./TrustPayoutStep";
import UrMallCautionCard from "../../../shared/UrMallCautionCard";
import { useBusinessRegistrationAi } from "./useBusinessRegistrationAi";
import { useI18n, t } from "../../../../../i18n";
import { REGISTRATION_KINDS } from "../../../../../Backend/services/registration/registrationTaskCore";
import { getAdoptableRegistrationTask } from "../../../../../Backend/services/registration/registrationTaskRunner";
import { useBrowserBack } from "../../../../../Backend/hooks/useBrowserBack";

const STEP_TITLE_KEYS = [
  "stepIdentity",
  "stepLocation",
  "stepOperations",
  "stepVerification",
  "stepReview",
];

const STEPS = [
  { labelKey: "urmall.biz.reg.pIdentity", icon: Building2 },
  { labelKey: "urmall.biz.reg.pLocation", icon: MapPin },
  { labelKey: "urmall.biz.reg.pOperations", icon: Truck },
  { labelKey: "urmall.biz.reg.pVerification", icon: ShieldCheck },
  { labelKey: "urmall.biz.reg.pReview", icon: CheckCircle2 },
];

// Cancelling starts a new attempt: everything in the form, the intro and the
// caution included, comes back as if for the first time.
export default function BusinessRegistration(props) {
  const [attempt, setAttempt] = useState(0);
  return <BusinessRegistrationFlow key={attempt} {...props} onRestart={() => setAttempt((current) => current + 1)} />;
}

function BusinessRegistrationFlow({ mode = "create", onComplete, onExit, onRestart }) {
  useI18n();
  const editing = mode === "edit";
  // A saved draft, a business already saving (or one that failed while the
  // user was elsewhere) reopens straight on its step / its saving screen,
  // never on the intro and caution again.
  const [resuming] = useState(() => !editing && (Boolean(getAdoptableRegistrationTask(REGISTRATION_KINDS.URMALL)) || hasSavedSellerDraft()));
  const [showIntro, setShowIntro] = useState(!editing && !resuming);
  const [acceptedCaution, setAcceptedCaution] = useState(editing || resuming);
  const [leavingCaution, setLeavingCaution] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [transitionOrigin, setTransitionOrigin] = useState({ x: "50%", y: "70%" });
  const transitionOriginRef = useRef(transitionOrigin);
  const registration = useSellerRegistration({ mode, onComplete: completeSellerRegistration });
  // KAI can see this form and fill it (never images, documents, the map pin or bank details).
  useBusinessRegistrationAi(registration, { editing, active: acceptedCaution && !showIntro && !finishing });
  const [saveCheckpointOpen, setSaveCheckpointOpen] = useState(false);
  const [locationPickerMode, setLocationPickerMode] = useState(null);
  const stepSlideDirection = useDirectionalStep(registration.step);

  function completeSellerRegistration(business) {
    if (editing) {
      onComplete?.(business);
      return;
    }

    const origin = transitionOriginRef.current;
    setFinishing(true);
    window.setTimeout(() => onComplete?.(business, origin), 480);
  }

  function submitRegistration(event) {
    const buttonRect = event?.currentTarget?.getBoundingClientRect?.();
    const origin = buttonRect
      ? { x: `${buttonRect.left + buttonRect.width / 2}px`, y: `${buttonRect.top + buttonRect.height / 2}px` }
      : { x: "50%", y: "70%" };

    transitionOriginRef.current = origin;
    setTransitionOrigin(origin);
    registration.submit();
  }

  // Back while the business is saving leaves the screen; the save carries on
  // in the background and a toast reports it.
  function leaveWhileSaving() {
    onExit?.();
  }

  function handleRegistrationBack() {
    if (!editing && registration.submitting) {
      leaveWhileSaving();
      return;
    }

    // Edit mode is a single accordion screen, so Back always leaves to the
    // dashboard rather than walking wizard steps.
    if (!editing && registration.step > 0) {
      registration.back();
      return;
    }

    if (!editing && acceptedCaution && !resuming) {
      setAcceptedCaution(false);
      return;
    }

    onExit?.();
  }

  // Back goes to the step before, like the arrow. The first page (or the
  // editor) has the step of the screen it stands on, which leaves the form.
  useBrowserBack(
    Boolean(!editing && acceptedCaution && (registration.step > 0 || !resuming)),
    handleRegistrationBack,
    `seller-registration-form-${registration.step}`,
    { transient: true },
  );

  const enhancedRegistration = {
    ...registration,
    openCurrentLocationPicker() {
      registration.closeLocationPrompt();
      setLocationPickerMode("current");
    },
    // Accepts "main" or a branch index so the picked pin lands on the right
    // address row; calls without a target keep whatever address was targeted.
    openDropPinPicker(target) {
      registration.closeLocationPrompt();
      if (target === "main" || typeof target === "number") {
        registration.targetLocation(target);
      }
      setLocationPickerMode("dropPin");
    },
  };

  const StepComponent = [
    BusinessIdentityStep,
    LocationContactStep,
    OperationsStep,
    TrustPayoutStep,
    ReviewSubmitStep,
  ][enhancedRegistration.step];

  useEffect(() => {
    if (editing || resuming) return undefined;

    const timer = window.setTimeout(() => {
      setShowIntro(false);
    }, 700);

    return () => window.clearTimeout(timer);
  }, [editing, resuming]);

  useEffect(() => {
    if (acceptedCaution) {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
  }, [acceptedCaution]);

  // Each wizard step should start at the top, not wherever the previous (longer)
  // step was scrolled to.
  useEffect(() => {
    if (editing) return;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [registration.step, editing]);

  function acceptSellerCaution() {
    setLeavingCaution(true);

    window.setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      setAcceptedCaution(true);
      setLeavingCaution(false);
    }, 120);
  }
  if (!acceptedCaution) {
    return (
      <>
        <BusinessSellerEntryAnimation show={showIntro} />

        {/* Drawn under the entrance already, so it never opens onto a blank page. */}
          <ScreenSlideTransition screenKey="seller-registration-caution" className="min-h-full bg-gray-50">
            <div className="flex min-h-full px-4 py-4 sm:py-6">
              <section
                className={`mx-auto flex min-h-full w-full max-w-3xl flex-col rounded-[2rem] border border-blue-100 bg-white p-5 shadow-sm transition-all duration-300 ${
                  leavingCaution
                    ? "-translate-x-10 opacity-0"
                    : "translate-x-0 opacity-100"
                }`}
              >
                <div>
                  <div className="mb-5">
                    <AppBackTab
                      onBack={onExit}
                      label={t("urmall.biz.reg.backToUrmall")}
                      historyKey="seller-registration-caution"
                      useHistoryLayer={false}
                      className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
                    />
                  </div>

                  <p className="text-xs font-black uppercase tracking-wide text-blue-700">
                    {t("urmall.biz.reg.beforeContinue")}
                  </p>

                  <h1 className="mt-2 text-3xl font-black text-gray-950">
                    {t("urmall.biz.reg.welcomeTitle")}
                  </h1>

                  <UrMallCautionCard />
                </div>

                <div className="mt-auto pt-8">
                  <button
                    type="button"
                    onClick={acceptSellerCaution}
                    disabled={leavingCaution}
                    className="h-14 w-full rounded-2xl bg-blue-600 px-5 text-sm font-black text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:opacity-70"
                  >
                    {leavingCaution
                      ? t("urmall.biz.reg.opening")
                      : t("urmall.biz.reg.acceptPolicy")}
                  </button>
                </div>
              </section>
            </div>
          </ScreenSlideTransition>
      </>
    );
  }

  function handleSaveDraft() {
    if (editing) return;
    registration.saveDraft();
    setSaveCheckpointOpen(true);
  }

  function cancelRegistration() {
    clearSavedSellerDraft();
    onRestart?.();
  }

  function handleSaveAndExit() {
    setSaveCheckpointOpen(false);
    onExit?.();
  }

  if (locationPickerMode) {
    return (
      <div className="kt-explore-stack-enter min-h-dvh">
        <NearbyAreaScreen
          mode="businessLocationPicker"
          pickerStart={locationPickerMode}
          backLabel={t("urmall.biz.reg.backToLocationForm")}
          onBack={() => setLocationPickerMode(null)}
          onLocationPicked={(location) => {
            registration.acceptAreaViewLocation(location);
            setLocationPickerMode(null);
          }}
        />
      </div>
    );
  }

  return (
    <ScreenSlideTransition
      screenKey={editing ? "seller-business-editor" : "seller-registration-form"}
      className={`${finishing ? "kt-onboarding-collapse-out" : ""} min-h-full bg-gray-50`}
      style={{ "--kt-transition-x": transitionOrigin.x, "--kt-transition-y": transitionOrigin.y }}
    >
      <AccountSetupLoader
        open={!editing && (registration.submitting || finishing)}
        sector="urmall"
        kind={REGISTRATION_KINDS.URMALL}
        progress={registration.saveProgress}
        onBack={!editing && registration.submitting && !finishing && onExit ? leaveWhileSaving : undefined}
      />
      <div className="w-full px-4 py-6 sm:px-6 lg:px-10 xl:px-14">
        <div className="mb-6 flex items-start gap-3">
          <AppBackTab
            onBack={handleRegistrationBack}
            label={editing ? t("urmall.biz.reg.backPrevScreen") : registration.step > 0 ? t("urmall.biz.reg.backPrevStep") : t("urmall.biz.reg.backToGuidance")}
            historyKey={editing ? "seller-business-editor" : "seller-registration-form"}
            useHistoryLayer={false}
            className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-sm font-black uppercase text-blue-700">
                {editing ? t("urmall.biz.reg.editorEyebrow") : t("urmall.biz.reg.regEyebrow")}
              </p>
              {!editing ? (
                <span className="shrink-0 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700">
                  {t("urmall.biz.reg.stepXofY", { n: registration.step + 1, total: STEPS.length })}
                </span>
              ) : null}
            </div>
            <h1 className="mt-1 text-2xl font-black text-gray-950">
              {editing ? t("urmall.biz.reg.editTitle") : t("urmall.biz.reg.createTitle")}
            </h1>
            <p className="mt-2 max-w-2xl text-sm font-medium leading-6 text-gray-600">
              {editing
                ? t("urmall.biz.reg.editSubtitle")
                : t("urmall.biz.reg.createSubtitle")}
            </p>
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
          {editing ? (
            <BusinessEditSections registration={enhancedRegistration} />
          ) : (
          <main className="space-y-4">
            <RegistrationSteps
              steps={STEPS}
              step={enhancedRegistration.step}
              maxStepReached={enhancedRegistration.maxStepReached}
              onSelect={enhancedRegistration.goToStep}
              tone="blue"
            />

            <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <h2 className="text-xl font-black text-gray-950">
                {t(`urmall.biz.reg.${STEP_TITLE_KEYS[enhancedRegistration.step]}`)}
              </h2>

              <div className="mt-5">
                <StepSlideTransition
                  stepKey={enhancedRegistration.step}
                  direction={stepSlideDirection}
                >
                  <StepComponent registration={enhancedRegistration} />
                </StepSlideTransition>
              </div>
            </section>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={registration.back}
                disabled={enhancedRegistration.step === 0}
                className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm font-black text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t("common.back")}
              </button>

              <div className="flex flex-col gap-2 sm:items-end">
                <div className="flex flex-wrap justify-end gap-3">
                  {!editing ? (
                    <CancelRegistrationButton
                      onConfirm={cancelRegistration}
                      disabled={registration.submitting}
                      className="px-2 py-3 text-sm"
                    />
                  ) : null}
                  {!editing ? (
                    <button
                      type="button"
                      onClick={handleSaveDraft}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-5 py-3 text-sm font-black text-blue-700 transition hover:bg-blue-100"
                    >
                      {t("urmall.biz.reg.saveDraft")}
                    </button>
                  ) : null}

                  {enhancedRegistration.step < 4 ? (
                    <button
                      type="button"
                      onClick={registration.next}
                      className="rounded-lg bg-blue-600 px-5 py-3 text-sm font-black text-white hover:bg-blue-700"
                    >
                      {t("urmall.biz.reg.continue")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={submitRegistration}
                      disabled={registration.submitting}
                      className="rounded-lg bg-emerald-600 px-5 py-3 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {registration.submitting ? (editing ? t("urmall.biz.reg.saving") : t("urmall.biz.reg.submitting")) : editing ? t("urmall.biz.reg.saveChanges") : t("urmall.biz.reg.submitBusiness")}
                    </button>
                  )}
                </div>

                {registration.draftStatus ? (
                  <p className="text-xs font-bold text-blue-700">
                    {registration.draftStatus}
                  </p>
                ) : null}
              </div>
            </div>

            {registration.errors.submit ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700">
                {registration.errors.submit}
              </div>
            ) : null}
          </main>
          )}

          <LiveBusinessPreview
            form={registration.form}
            readinessScore={registration.readinessScore}
          />
        </div>
      </div>

      <CenteredModal open={saveCheckpointOpen} onClose={() => setSaveCheckpointOpen(false)} maxWidth="max-w-lg" labelledBy="biz-save-title">
        <p id="biz-save-title" className="text-lg font-black text-gray-950">
          {t("urmall.biz.reg.savedTitle")}
        </p>
        <p className="mt-2 text-sm font-semibold leading-6 text-gray-600">
          {t("urmall.biz.reg.savedBody")}
        </p>

        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={handleSaveAndExit}
            className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-black text-blue-700 hover:bg-blue-100"
          >
            {t("urmall.biz.reg.save")}
          </button>
          <button
            type="button"
            onClick={() => setSaveCheckpointOpen(false)}
            className="rounded-xl bg-blue-600 px-4 py-3 text-sm font-black text-white hover:bg-blue-700"
          >
            {t("urmall.biz.reg.continue")}
          </button>
        </div>
      </CenteredModal>
    </ScreenSlideTransition>
  );
}
