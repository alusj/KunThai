import DialCodeInput from "../../shared/DialCodeInput";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FiAlertTriangle,
  FiCamera,
  FiCheckCircle,
  FiChevronLeft,
  FiChevronRight,
  FiFileText,
  FiMapPin,
  FiShield,
  FiTruck,
  FiUser,
} from "react-icons/fi";
import useOperatorDocumentsOnFile from "./useOperatorDocumentsOnFile";
import AppBackTab from "../../shared/AppBackTab";
import CancelRegistrationButton from "../../shared/CancelRegistrationButton";
import AccountSetupLoader from "../../shared/AccountSetupLoader";
import CenteredModal from "../../shared/CenteredModal";
import { ScreenSlideTransition, StepSlideTransition } from "../../shared/motion";
import { useDirectionalStep } from "../../shared/motionHooks";
import { scrollToFirstBlockingFieldSoon } from "../../shared/formValidationNavigation";
import {
  clearOperatorDraft,
  getOperatorDraft,
  saveOperatorAccount,
  saveOperatorDraft,
} from "../../services/transportOperatorAccountService";
import { getOnboardingProfile } from "../../../Backend/services/onboardingService";
import {
  formatCountryMoney,
  getActiveCountryProfile,
  getCountryCurrencyCode,
  getCountryPhoneHint,
  normalizeCountryIso,
  validateInternationalPhone,
} from "../../../data/globalCountryProfiles";
import {
  formatDocumentRequirementLabel,
  getUrRideDocumentRequirements,
  getUrRideFleetImageRequirements,
} from "../../../data/globalDocumentRequirements";
import {
  getPersonalFleetTypeOptions,
  getPersonalServiceCategoryOptions,
} from "../../../data/globalTransportCapabilities";
import { useI18n, t } from "../../../i18n";
import { fleetExampleKey } from "./fleetExamples";
import { useAiScreen } from "../../../Backend/services/ai/aiScreenContext";
import { buildFleetRegistrationAiContext } from "./fleetRegistrationAi";
import { t as i18nText } from "../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import usePhoneInUse from "../../../Backend/hooks/usePhoneInUse";
import { isPhoneInUseError } from "../../../Backend/services/phoneOwnershipService";
import DeferredVerificationNotice from "../../shared/DeferredVerificationNotice";
import { useRegistrationRecoveryNotice, useRegistrationTask } from "../../../Backend/hooks/useRegistrationTask";
import { REGISTRATION_KINDS } from "../../../Backend/services/registration/registrationTaskCore";
import { startRegistrationTask } from "../../../Backend/services/registration/registrationTaskRunner";

// Stored enum values stay English; display localized via urride.fleetEdit.enum.
const availabilityOptions = ["Full-time", "Part-time", "Scheduled", "Weekends only", "Night service"];
const fuelTypes = ["Petrol", "Diesel", "Hybrid", "Electric", "Not applicable"];
const carBodyTypes = ["Sedan", "SUV", "Hatchback", "Minivan", "Pickup", "Van"];
const deliveryBodyTypes = ["Open cargo", "Covered cargo", "Delivery box", "Insulated box", "Passenger + cargo"];
const activeCountry = getActiveCountryProfile();
const enumLabel = (value) => t(`urride.fleetEdit.enum.${value}`);

const fleetQuestions = {
  Car: [
    { key: "seatCount", labelKey: "urride.fleetEdit.q.seatCount", type: "number" },
    { key: "doorsWorking", labelKey: "urride.fleetEdit.q.doorsWorking", type: "select" },
    { key: "seatbelts", labelKey: "urride.fleetEdit.q.seatbelts", type: "select" },
    { key: "acOrVentilation", labelKey: "urride.fleetEdit.q.acOrVentilation", type: "select" },
    { key: "lightsMirrors", labelKey: "urride.fleetEdit.q.lightsMirrors", type: "select" },
    { key: "spareTire", labelKey: "urride.fleetEdit.q.spareTire", type: "select" },
    { key: "interiorClean", labelKey: "urride.fleetEdit.q.interiorClean", type: "select" },
  ],
  Motorcycle: [
    { key: "helmet", labelKey: "urride.fleetEdit.q.helmet", type: "select" },
    { key: "brakes", labelKey: "urride.fleetEdit.q.brakes", type: "select" },
    { key: "lightsMirrors", labelKey: "urride.fleetEdit.q.lightsMirrors", type: "select" },
    { key: "passengerFootrest", labelKey: "urride.fleetEdit.q.passengerFootrest", type: "select" },
    { key: "deliveryBox", labelKey: "urride.fleetEdit.q.deliveryBox", type: "select" },
  ],
  Tricycle: [
    { key: "seatCount", labelKey: "urride.fleetEdit.q.seatCount", type: "number" },
    { key: "entrySafe", labelKey: "urride.fleetEdit.q.entrySafe", type: "select" },
    { key: "lightsMirrors", labelKey: "urride.fleetEdit.q.lightsMirrors", type: "select" },
    { key: "coveredSpace", labelKey: "urride.fleetEdit.q.coveredSpace", type: "select" },
    { key: "sideBar", labelKey: "urride.fleetEdit.q.sideBar", type: "select" },
  ],
};

const steps = [
  { labelKey: "urride.fleetEdit.sectionOperator", icon: FiUser },
  { labelKey: "urride.fleetEdit.sectionService", icon: FiTruck },
  { labelKey: "urride.fleetEdit.sectionFleet", icon: FiMapPin },
  { labelKey: "urride.fleetEdit.sectionSafety", icon: FiShield },
  { labelKey: "urride.fleetEdit.sectionDocuments", icon: FiFileText },
  { labelKey: "urride.fleetEdit.sectionReview", icon: FiCheckCircle },
];

function generateOperatorId() {
  return String(Math.floor(10000 + Math.random() * 90000));
}

const defaultForm = {
  name: "",
  phone: "",
  country: activeCountry.name,
  countryCode: activeCountry.iso2,
  currency: activeCountry.currency.code,
  city: "",
  emergencyContact: "",
  category: "Transport",
  fleetType: "Car",
  plateNumber: "",
  fleetName: "",
  make: "",
  model: "",
  year: "",
  color: "",
  operatingArea: "",
  availability: "Full-time",
  fuelType: "",
  carBodyType: "",
  maxLoad: "",
  baseFare: "",
  pricePerKm: "",
  pricePerHour: "",
  priceHint: "",
  homeBaseLocation: "",
  deliveryBodyType: "",
};

function getProfileCountryPatch(profile = {}) {
  const profileCountry = getActiveCountryProfile(profile.country || profile.countryCode);
  return {
    country: profileCountry.name,
    countryCode: profileCountry.iso2,
    currency: getCountryCurrencyCode(profileCountry.iso2),
  };
}

function formatFareReview(value, formCountry) {
  return formatCountryMoney(value, formCountry || activeCountry.iso2, { maximumFractionDigits: 0 });
}

function requirementUploadKey(prefix, requirement) {
  return `${prefix}-${requirement.key}`;
}

function legacyRequirementUploadKey(prefix, requirement) {
  return `${prefix}-${requirement.legacyLabel || requirement.label}`;
}

function getRequirementUpload(uploads, prefix, requirement) {
  return uploads[requirementUploadKey(prefix, requirement)] || uploads[legacyRequirementUploadKey(prefix, requirement)];
}

function getAccountDisplayName(profile) {
  return String(
    profile?.displayName ||
      profile?.display_name ||
      profile?.fullName ||
      profile?.full_name ||
      [profile?.firstName || profile?.first_name, profile?.lastName || profile?.last_name].filter(Boolean).join(" ") ||
      "",
  ).trim();
}

function getAccountPhone(profile) {
  return String(profile?.phone || profile?.phoneNumber || profile?.phone_number || "").trim();
}

function clearFieldError(errors, field) {
  if (!errors[field]) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}

export default function FleetRegistrationDrawer({ onClose, onCancelRegistration, onComplete, onSaveExit, onViewOneKmPreview, backgroundAllowed = true }) {
  useI18n();
  // The fleet is saved by a background task: leaving this screen never
  // cancels it, and reopening shows it (or, after a failure elsewhere, the
  // entered details and picked photos/documents) instead of a fresh form.
  const backgroundTask = useRegistrationTask(REGISTRATION_KINDS.URRIDE_SOLO, { onSettled: handleBackgroundSettled });
  const restored = backgroundTask.adopted?.restore || null;
  const skipDraftLoadRef = useRef(Boolean(restored));
  const submitOriginRef = useRef(null);
  const [step, setStep] = useState(restored?.step ?? 0);
  const [maxStepReached, setMaxStepReached] = useState(restored?.maxStepReached ?? 0);
  const [operatorId, setOperatorId] = useState(() => restored?.operatorId || generateOperatorId());
  const [answers, setAnswers] = useState(restored?.answers || {});
  const [uploads, setUploads] = useState(restored?.uploads || {});
  const [documentsSkipped, setDocumentsSkipped] = useState(Boolean(restored?.documentsSkipped));
  const documentsOnFile = useOperatorDocumentsOnFile();
  const [showSkipWarning, setShowSkipWarning] = useState(false);
  const [showSafetyWarning, setShowSafetyWarning] = useState(false);
  const [showReviewSaveWarning, setShowReviewSaveWarning] = useState(false);
  const [showSaveCheckpoint, setShowSaveCheckpoint] = useState(false);
  const [activePricingGuide, setActivePricingGuide] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [stepError, setStepError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState(() => (
    backgroundTask.adopted?.status === "failed"
      ? t("registrationSaving.failedInline", {
          reason: inlineErrorMessage(backgroundTask.adopted.error, t("urride.fleetReg.submitError")),
        })
      : ""
  ));
  const [savingDraft, setSavingDraft] = useState(false);
  const submitting = backgroundTask.running;
  const [finishing, setFinishing] = useState(false);
  const [transitionOrigin, setTransitionOrigin] = useState({ x: "50%", y: "70%" });
  const [form, setForm] = useState(restored?.form || defaultForm);
  // Operator phone must not be another account's number (emergency contact is exempt).
  const phoneOwnership = usePhoneInUse(form.phone, form.countryCode || form.country);
  const formTopRef = useRef(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      formTopRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [step]);

  // Opened from "Review" after a save was cut short (reload, app closed):
  // say why the details came back and that the files are needed again.
  useRegistrationRecoveryNotice(REGISTRATION_KINDS.URRIDE_SOLO, {
    onNotice: () => setSubmitError(t("registrationSaving.interruptedInline")),
  });

  useEffect(() => {
    let alive = true;
    // A save in progress (or one that failed elsewhere) already brought the
    // entered details back; a saved draft must not replace them.
    if (skipDraftLoadRef.current) return undefined;

    async function loadRegistrationContext() {
      const profile = await getOnboardingProfile().catch(() => null);
      const accountName = getAccountDisplayName(profile);
      const accountPhone = getAccountPhone(profile);
      const countryPatch = getProfileCountryPatch(profile || {});

      try {
        const draft = await getOperatorDraft();
        if (!alive) return;

        if (draft) {
          const draftForm = draft.form || {};
          setStep(draft.step || 0);
          setMaxStepReached(draft.maxStepReached || draft.step || 0);
          setOperatorId(draft.operatorId || generateOperatorId());
          setAnswers(draft.answers || {});
          // A saved draft keeps only file names; the files themselves are gone
          // after a reload. Only uploads with a stored copy are restored, so
          // the form asks again instead of failing on submit.
          setUploads(Object.fromEntries(Object.entries(draft.uploads || {}).filter(([, value]) =>
            value && typeof value === "object" && (value.fileUrl || value.publicUrl || value.url || (value.bucket && value.path)),
          )));
          setDocumentsSkipped(Boolean(draft.documentsSkipped));
          setForm({
            ...defaultForm,
            ...countryPatch,
            ...draftForm,
            name: draftForm.name || accountName || "",
            phone: draftForm.phone || accountPhone || "",
            countryCode: normalizeCountryIso(draftForm.countryCode || draftForm.country) || countryPatch.countryCode,
            currency: draftForm.currency || countryPatch.currency,
          });
          return;
        }

        if (accountName || countryPatch.countryCode) {
          setForm((current) => ({
            ...current,
            ...countryPatch,
            name: current.name || accountName || "",
            phone: current.phone || accountPhone || "",
          }));
        }
      } catch {
        if (alive) setSubmitError(t("urride.fleetReg.signIn"));
      }
    }

    loadRegistrationContext();

    return () => {
      alive = false;
    };
  }, []);

  const fleetImageRequirements = useMemo(() => getUrRideFleetImageRequirements({
    country: form.country,
    countryCode: form.countryCode,
    category: form.category,
  }), [form.category, form.country, form.countryCode]);
  const categoryOptions = useMemo(
    () => getPersonalServiceCategoryOptions(form),
    [form.country, form.countryCode],
  );
  const fleetTypeOptions = useMemo(
    () => getPersonalFleetTypeOptions(form, form.category),
    [form.category, form.country, form.countryCode],
  );

  const documents = useMemo(() => getUrRideDocumentRequirements({
    country: form.country,
    countryCode: form.countryCode,
    category: form.category,
  }), [form.category, form.country, form.countryCode]);

  const questions = fleetQuestions[form.fleetType] || [];
  const fleetImageCount = fleetImageRequirements.filter((requirement) => getRequirementUpload(uploads, "fleet", requirement)).length;
  const stepSlideDirection = useDirectionalStep(step);

  useEffect(() => {
    setForm((current) => {
      const nextCategories = getPersonalServiceCategoryOptions(current);
      const fallbackCategory = current.fleetType === "Motorcycle" ? "Delivery" : "Transport";
      const category = nextCategories.includes(current.category)
        ? current.category
        : nextCategories.includes(fallbackCategory)
          ? fallbackCategory
          : nextCategories[0] || "Transport";
      const nextFleetTypes = getPersonalFleetTypeOptions(current, category);
      const fleetType = nextFleetTypes.includes(current.fleetType) ? current.fleetType : nextFleetTypes[0] || "Car";
      if (category === current.category && fleetType === current.fleetType) return current;
      return { ...current, category, fleetType };
    });
  }, [form.category, form.country, form.countryCode]);

  const update = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => clearFieldError(current, field));
    setStepError("");
  };

  const updateCategory = (value) => {
    setForm((current) => {
      const nextFleetTypes = getPersonalFleetTypeOptions(current, value);
      const fleetType = nextFleetTypes.includes(current.fleetType) ? current.fleetType : nextFleetTypes[0] || "Car";
      return { ...current, category: value, fleetType };
    });
    setFieldErrors((current) => clearFieldError(current, "category"));
    setStepError("");
  };

  const updateAnswer = (field, value) => {
    setAnswers((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => clearFieldError(current, `answer-${field}`));
    setStepError("");
  };

  // KAI can see this registration and fill it one screen at a time; photos and
  // documents only from the person's own pick in KAI's guided questions.
  useAiScreen(() => buildFleetRegistrationAiContext({
    step,
    form,
    answers,
    questions,
    categoryOptions,
    fleetTypeOptions,
    documents,
    imageRequirements: fleetImageRequirements,
    getUpload: (prefix, requirement) => getRequirementUpload(uploads, prefix, requirement),
    uploadKey: requirementUploadKey,
    documentsOnFile: documentsOnFile.byRequirement,
    fieldErrors,
    stepError,
    update,
    updateCategory,
    updateAnswer,
    markUpload,
    // Read when KAI moves to the next screen, after this render.
    wizard: {
      checkStep: () => requireCurrentStep(),
      nextStep: () => proceedToNextStep(),
      checking: () => phoneOwnership.checking,
      confirmSafety: () => confirmSafetyAndContinue(),
      safetyText: () => `${t("urride.fleetReg.safetyTitle")} ${t("urride.fleetReg.safetyBody")}`,
      safetyLabel: () => t("urride.fleetReg.yesContinue"),
    },
  }), { enabled: !finishing });

  const markUpload = (field, file) => {
    setUploads((current) => ({
      ...current,
      [field]: file ? { file, fileName: file.name } : "",
    }));
    setFieldErrors((current) => clearFieldError(current, field));
    if (field.startsWith("doc-")) setDocumentsSkipped(false);
    setStepError("");
  };

  const getStepErrors = (targetStep = step) => {
    const nextErrors = {};

    if (targetStep === 0) {
      if (!form.name.trim()) nextErrors.name = t("urride.fleetReg.req.name");
      const phoneValidation = validateInternationalPhone(form.phone, form.countryCode || form.country);
      if (!form.phone.trim()) nextErrors.phone = t("urride.fleetReg.req.phone");
      else if (!phoneValidation.valid) nextErrors.phone = phoneValidation.message;
      else if (phoneOwnership.blockingMessage) nextErrors.phone = phoneOwnership.blockingMessage;
      if (!form.city.trim()) nextErrors.city = t("urride.fleetReg.req.city");
      const emergencyValidation = validateInternationalPhone(form.emergencyContact, form.countryCode || form.country);
      if (!form.emergencyContact.trim()) nextErrors.emergencyContact = t("urride.fleetReg.req.emergency");
      else if (!emergencyValidation.valid) nextErrors.emergencyContact = emergencyValidation.message;
      return nextErrors;
    }

    if (targetStep === 1) {
      if (!form.category) nextErrors.category = t("urride.fleetReg.req.category");
      if (!form.fleetType) nextErrors.fleetType = t("urride.fleetReg.req.fleetType");
      return nextErrors;
    }

    if (targetStep === 2) {
      if (!form.fleetName.trim()) nextErrors.fleetName = t("urride.fleetReg.req.fleetName");
      if (!form.plateNumber.trim()) nextErrors.plateNumber = t("urride.fleetReg.req.plate");
      if (!form.make.trim()) nextErrors.make = t("urride.fleetReg.req.make");
      if (!form.model.trim()) nextErrors.model = t("urride.fleetReg.req.model");
      if (!form.year.trim()) nextErrors.year = t("urride.fleetReg.req.year");
      if (!form.color.trim()) nextErrors.color = t("urride.fleetReg.req.color");
      if (!form.operatingArea.trim()) nextErrors.operatingArea = t("urride.fleetReg.req.area");
      if (!form.homeBaseLocation.trim()) nextErrors.homeBaseLocation = t("urride.fleetReg.req.homeBase");
      if (!form.baseFare.trim()) nextErrors.baseFare = t("urride.fleetReg.req.startPrice");
      if (!form.pricePerKm.trim()) nextErrors.pricePerKm = t("urride.fleetReg.req.perKm");
      if (!form.pricePerHour.trim()) nextErrors.pricePerHour = t("urride.fleetReg.req.perHour");
      return nextErrors;
    }

    if (targetStep === 3) {
      questions.forEach((question) => {
        if (question.type === "number" && !String(answers[question.key] || "").trim()) {
          nextErrors[`answer-${question.key}`] = t("urride.fleetReg.req.suffix", { label: t(question.labelKey) });
        }
      });
      return nextErrors;
    }

    if (targetStep === 4) {
      fleetImageRequirements.forEach((requirement) => {
        if (!getRequirementUpload(uploads, "fleet", requirement)) {
          nextErrors[requirementUploadKey("fleet", requirement)] = t("urride.fleetReg.req.suffix", { label: formatDocumentRequirementLabel(requirement) });
        }
      });
      return nextErrors;
    }

    return nextErrors;
  };

  const requireCurrentStep = () => {
    const nextErrors = getStepErrors();
    const messages = Object.values(nextErrors);
    if (!messages.length) {
      setStepError("");
      setFieldErrors({});
      return true;
    }

    const preview = messages.slice(0, 4).join(", ");
    const extra = messages.length > 4 ? t("urride.fleetReg.stepErrorMore", { count: messages.length - 4 }) : "";
    setFieldErrors(nextErrors);
    setStepError(t("urride.fleetReg.stepError", { preview, extra }));
    scrollToFirstBlockingFieldSoon();
    return false;
  };

  const normalizedAnswers = () =>
    questions.reduce(
      (nextAnswers, question) => ({
        ...nextAnswers,
        [question.key]: question.type === "select" ? answers[question.key] || "Yes" : answers[question.key] || "",
      }),
      answers,
    );

  const buildPayload = (status = "draft") => {
    // Every document is "if applicable": any one uploaded is a submission.
    // A document KunThai already holds (from an earlier registration or a
    // company invitation) counts: it is not asked for again.
    const hasVerificationDocument = documents.some((requirement) =>
      getRequirementUpload(uploads, "doc", requirement) || documentsOnFile.byRequirement[requirement.key]
    );
    const verificationDeferred = documentsSkipped || !hasVerificationDocument;
    return {
      operatorId,
      displayCode: `KT-${operatorId}`,
      step,
      maxStepReached,
      form,
      answers: normalizedAnswers(),
      uploads,
      documentsSkipped: verificationDeferred,
      verificationStatus: verificationDeferred ? "notVerified" : "pending",
      status,
      savedAt: new Date().toISOString(),
    };
  };

  const saveDraftCheckpoint = async () => {
    setSavingDraft(true);
    try {
      await saveOperatorDraft(buildPayload("draft"));
      setSubmitError("");
      return true;
    } catch (error) {
      setSubmitError(inlineErrorMessage(error, t("urride.fleetReg.draftError")));
      return false;
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSave = async () => {
    const saved = await saveDraftCheckpoint();
    if (saved) setShowSaveCheckpoint(true);
  };

  const continueAfterSave = () => {
    setShowSaveCheckpoint(false);
    setSavedMessage(t("urride.fleetReg.checkpointSaved"));
    window.setTimeout(() => setSavedMessage(""), 4200);
  };

  const cancelRegistration = async () => {
    try {
      await clearOperatorDraft();
      onCancelRegistration?.();
    } catch (error) {
      setSubmitError(inlineErrorMessage(error, t("urride.fleetReg.draftError")));
    }
  };

  const saveAndExit = () => {
    setShowSaveCheckpoint(false);
    if (onSaveExit) {
      onSaveExit();
      return;
    }
    onClose?.();
  };

  const handleViewOneKm = async () => {
    const saved = await saveDraftCheckpoint();
    if (saved) {
      onViewOneKmPreview?.();
    }
  };

  // The save runs outside this screen; a second tap while it runs joins it.
  const handleSubmit = async (origin = { x: "50%", y: "70%" }) => {
    if (!requireCurrentStep()) return;

    setSubmitError("");
    submitOriginRef.current = origin;
    const payload = buildPayload("submitted");
    startRegistrationTask(REGISTRATION_KINDS.URRIDE_SOLO, {
      restore: { step, maxStepReached, operatorId, answers, uploads, documentsSkipped, form },
      matchHint: form.plateNumber,
      expectedUploads: Object.values(uploads).filter((value) => value && typeof value === "object" && value.file).length,
      run: (report) => saveOperatorAccount(payload, { onProgress: report }),
    });
  };

  async function handleBackgroundSettled(task) {
    if (task.status !== "succeeded") {
      const message = inlineErrorMessage(task.error, t("urride.fleetReg.submitError"));
      // Refused because the phone is another account's: mark the phone too.
      if (isPhoneInUseError(task.error)) setFieldErrors((current) => ({ ...current, phone: message }));
      setSubmitError(message);
      return;
    }
    const origin = submitOriginRef.current || { x: "50%", y: "70%" };
    setTransitionOrigin(origin);
    setFinishing(true);
    await new Promise((resolve) => window.setTimeout(resolve, 480));
    onComplete?.(task.result, origin);
  }

  // Back while the fleet is saving leaves the screen; the save carries on in
  // the background and a toast reports it.
  const leaveWhileSaving = () => {
    if (onSaveExit) {
      onSaveExit();
      return;
    }
    onClose?.();
  };

  const handleSkipDocuments = () => {
    const imageErrors = getStepErrors(4);
    if (Object.keys(imageErrors).length) {
      setFieldErrors(imageErrors);
      setStepError(t("urride.fleetReg.stepError", {
        preview: Object.values(imageErrors).slice(0, 4).join(", "),
        extra: "",
      }));
      setShowSkipWarning(false);
      scrollToFirstBlockingFieldSoon();
      return;
    }
    setDocumentsSkipped(true);
    setFieldErrors({});
    setStepError("");
    setShowSkipWarning(false);
    setMaxStepReached(5);
    setStep(5);
  };

  const nextStep = () => {
    if (!requireCurrentStep()) return;

    if (step === 3) {
      setShowSafetyWarning(true);
      return;
    }

    proceedToNextStep();
  };

  const proceedToNextStep = () => {
    setStep((current) => {
      const next = Math.min(current + 1, steps.length - 1);
      setMaxStepReached((reached) => Math.max(reached, next));
      return next;
    });
  };

  const confirmSafetyAndContinue = () => {
    setAnswers(normalizedAnswers());
    setShowSafetyWarning(false);
    proceedToNextStep();
  };

  const saveReviewDraft = async () => {
    try {
      await saveOperatorDraft(buildPayload("draft"));
      setShowReviewSaveWarning(false);
      setSavedMessage(t("urride.fleetReg.reviewCheckpointSaved"));
      window.setTimeout(() => setSavedMessage(""), 4200);
    } catch (error) {
      setSubmitError(inlineErrorMessage(error, t("urride.fleetReg.draftError")));
    }
  };
  const prevStep = () => setStep((current) => Math.max(current - 1, 0));
  const handleRegistrationBack = () => {
    if (submitting && backgroundAllowed) {
      leaveWhileSaving();
      return;
    }

    if (step > 0) {
      prevStep();
      return;
    }

    onClose?.();
  };
  const goToStep = (index) => {
    if (index <= maxStepReached) {
      setStep(index);
    }
  };

  return (
    <ScreenSlideTransition
      screenKey="transport-solo-registration-form"
      className={`${finishing ? "kt-onboarding-collapse-out" : ""} kt-mobile-viewport kt-safe-screen bg-gray-50 [transform:translateZ(0)]`}
      style={{ "--kt-transition-x": transitionOrigin.x, "--kt-transition-y": transitionOrigin.y }}
    >
      <AccountSetupLoader
        open={submitting || finishing}
        sector="urride"
        kind={REGISTRATION_KINDS.URRIDE_SOLO}
        progress={backgroundTask.progress}
        onBack={backgroundAllowed && submitting && !finishing ? leaveWhileSaving : undefined}
      />
      <header className="sticky top-0 z-30 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4 lg:px-8">
        <div className="flex w-full items-center gap-3 sm:gap-4">
          <AppBackTab
            onBack={handleRegistrationBack}
            label={step > 0 ? t("urride.fleetReg.backStep") : t("urride.fleetReg.backScreen")}
            historyKey="transport-registration"
            className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
          />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-bold text-gray-950">{t("urride.fleetReg.title")}</h1>
            <p className="hidden truncate text-xs text-gray-500 sm:block">
              {t("urride.fleetReg.operatorIdNote", { id: operatorId })}
            </p>
          </div>
          {savedMessage && (
            <span className="hidden max-w-sm rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800 sm:inline-flex">
              {savedMessage}
            </span>
          )}
          <div className="shrink-0 rounded-full border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-bold text-green-700 sm:px-3">
            {t("urride.fleetReg.stepOf", { step: step + 1, total: steps.length })}
          </div>
        </div>
      </header>

      <main ref={formTopRef} className="grid w-full gap-5 px-3 py-4 sm:px-5 sm:py-5 lg:grid-cols-[280px_minmax(0,1fr)] lg:px-8 xl:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="min-w-0 lg:sticky lg:top-20 lg:h-fit">
          <div className="grid grid-cols-2 gap-2 rounded-2xl border border-gray-100 bg-white p-2 shadow-sm sm:grid-cols-3 sm:p-3 lg:grid-cols-1">
            {steps.map((item, index) => {
              const locked = index > maxStepReached;
              return (
                <button
                  key={item.labelKey}
                  type="button"
                  onClick={() => goToStep(index)}
                  disabled={locked}
                  title={locked ? t("urride.fleetReg.lockedTitle") : t(item.labelKey)}
                  className={`min-h-12 rounded-2xl border px-2 py-2 text-xs font-semibold transition sm:px-3 sm:py-3 lg:text-left ${
                    step === index
                      ? "border-green-500 bg-green-50 text-green-700"
                      : locked
                        ? "border-gray-100 bg-gray-50 text-gray-300"
                        : "border-gray-100 bg-white text-gray-500 hover:bg-gray-50"
                  }`}
                >
                  <span className="flex min-w-0 items-center justify-center gap-2 lg:justify-start">
                    <item.icon size={16} />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="min-w-0 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6">
          {savedMessage && (
            <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900 sm:hidden">
              {savedMessage}
            </div>
          )}
          {stepError && (
            <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">
              {stepError}
            </div>
          )}
          <StepSlideTransition stepKey={step} direction={stepSlideDirection}>
          {step === 0 && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <FormInput
                label={t("urride.fleetEdit.nameLabel")}
                value={form.name}
                onChange={(value) => update("name", value)}
                placeholder={t("registrationExamples.urride.operatorName")}
                autoComplete="name"
                helper={t("urride.fleetEdit.nameHelper")}
                error={fieldErrors.name}
              />
              <FormInput
                label={t("urride.fleetEdit.phoneLabel")}
                type="tel"
                dialCountry={form.countryCode || form.country || ""}
                value={form.phone}
                onChange={(value) => update("phone", value)}
                placeholder={getCountryPhoneHint(form.countryCode || form.country)}
                autoComplete="tel"
                helper={t("urride.fleetEdit.phoneHelper")}
                error={phoneOwnership.fieldError(fieldErrors.phone)}
              />
              <LocationInput
                label={t("urride.fleetEdit.cityLabel")}
                value={form.city}
                onChange={(value) => update("city", value)}
                placeholder={t("urride.fleetEdit.cityLabel")}
                error={fieldErrors.city}
              />
              <FormInput
                label={t("urride.fleetEdit.emergencyLabel")}
                type="tel"
                dialCountry={form.countryCode || form.country || ""}
                value={form.emergencyContact}
                onChange={(value) => update("emergencyContact", value)}
                placeholder={getCountryPhoneHint(form.countryCode || form.country)}
                autoComplete="tel"
                helper={t("urride.fleetEdit.emergencyHelper")}
                error={fieldErrors.emergencyContact}
              />
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
                <SelectField
                label={t("urride.fleetEdit.categoryLabel")}
                options={categoryOptions}
                value={form.category}
                onChange={updateCategory}
                helper={t("urride.fleetEdit.categoryHelper")}
                error={fieldErrors.category}
              />
              <SelectField
                label={t("urride.fleetEdit.fleetTypeLabel")}
                options={fleetTypeOptions}
                value={form.fleetType}
                onChange={(value) => update("fleetType", value)}
                helper={t("urride.fleetEdit.fleetTypeHelper")}
                error={fieldErrors.fleetType}
              />
            </div>
          )}

          {step === 2 && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              <FormInput label={t("urride.fleetEdit.fleetNameLabel")} value={form.fleetName} onChange={(value) => update("fleetName", value)} placeholder={t(fleetExampleKey("fleetName", form.fleetType, form.category))} helper={t("urride.fleetEdit.fleetNameHelper")} error={fieldErrors.fleetName} />
              <FormInput label={t("urride.fleetEdit.plateLabel")} value={form.plateNumber} onChange={(value) => update("plateNumber", value.toUpperCase())} placeholder={t(fleetExampleKey("plate", form.fleetType, form.category))} helper={t("urride.fleetEdit.plateHelper")} error={fieldErrors.plateNumber} />
              <FormInput label={t("urride.fleetEdit.makeLabel")} value={form.make} onChange={(value) => update("make", value)} placeholder={t(fleetExampleKey("make", form.fleetType, form.category))} error={fieldErrors.make} />
              <FormInput label={t("urride.fleetEdit.modelLabel")} value={form.model} onChange={(value) => update("model", value)} placeholder={t(fleetExampleKey("model", form.fleetType, form.category))} error={fieldErrors.model} />
              <FormInput label={t("urride.fleetEdit.yearLabel")} type="number" value={form.year} onChange={(value) => update("year", value)} placeholder={t("registrationExamples.urride.year")} min="1950" helper={t("urride.fleetEdit.yearHelper")} error={fieldErrors.year} />
              <FormInput label={t("urride.fleetEdit.colorLabel")} value={form.color} onChange={(value) => update("color", value)} placeholder={t(fleetExampleKey("color", form.fleetType, form.category))} error={fieldErrors.color} />
              <LocationInput label={t("urride.fleetEdit.areaLabel")} value={form.operatingArea} onChange={(value) => update("operatingArea", value)} placeholder={t("urride.fleetEdit.areaLabel")} error={fieldErrors.operatingArea} />
              <LocationInput label={t("urride.fleetEdit.homeBaseLabel")} value={form.homeBaseLocation} onChange={(value) => update("homeBaseLocation", value)} placeholder={t("urride.fleetEdit.homeBaseLabel")} error={fieldErrors.homeBaseLocation} />
              <FormInput label={t("urride.fleetEdit.startPriceLabel")} type="number" value={form.baseFare} onChange={(value) => update("baseFare", value)} placeholder={t("urride.fleetEdit.startPriceLabel")} min="0" helper={t("urride.fleetEdit.startPriceHelper")} error={fieldErrors.baseFare} />
              <div>
                <FormInput label={t("urride.fleetEdit.perKmLabel")} type="number" value={form.pricePerKm} onChange={(value) => update("pricePerKm", value)} placeholder={t("urride.fleetEdit.perKmPlaceholder")} min="0" helper={t("urride.fleetEdit.perKmHelper")} error={fieldErrors.pricePerKm} />
                <PricingGuide
                  type="km"
                  open={activePricingGuide === "km"}
                  onToggle={() => setActivePricingGuide((current) => (current === "km" ? "" : "km"))}
                  onViewOneKm={handleViewOneKm}
                  disabled={savingDraft}
                />
              </div>
              <div>
                <FormInput label={t("urride.fleetEdit.perHourLabel")} type="number" value={form.pricePerHour} onChange={(value) => update("pricePerHour", value)} placeholder={t("urride.fleetEdit.perHourPlaceholder")} min="0" helper={t("urride.fleetEdit.perHourHelper")} error={fieldErrors.pricePerHour} />
                <PricingGuide
                  type="hour"
                  open={activePricingGuide === "hour"}
                  onToggle={() => setActivePricingGuide((current) => (current === "hour" ? "" : "hour"))}
                />
              </div>
              <FormInput label={t("urride.fleetEdit.priceNoteLabel")} value={form.priceHint} onChange={(value) => update("priceHint", value)} placeholder={t("registrationExamples.urride.soloPriceNote")} helper={t("urride.fleetEdit.priceNoteHelper")} />
              <SelectField
                label={t("urride.fleetEdit.availabilityLabel")}
                options={availabilityOptions}
                optionLabels={enumLabel}
                value={form.availability}
                onChange={(value) => update("availability", value)}
                helper={t("urride.fleetEdit.availabilityHelper")}
              />
              {form.fleetType === "Car" && (
                <>
                  <SelectField label={t("urride.fleetEdit.fuelLabel")} options={fuelTypes} optionLabels={enumLabel} value={form.fuelType} onChange={(value) => update("fuelType", value)} />
                  <SelectField label={t("urride.fleetEdit.carBodyLabel")} options={carBodyTypes} optionLabels={enumLabel} value={form.carBodyType} onChange={(value) => update("carBodyType", value)} />
                </>
              )}
              {(form.category === "Delivery" || form.category === "Both") && (
                <FormInput label={t("urride.fleetEdit.maxLoadLabel")} value={form.maxLoad} onChange={(value) => update("maxLoad", value)} placeholder={t("registrationExamples.urride.maxLoad")} />
              )}
              {(form.category === "Delivery" || form.category === "Both") && form.fleetType === "Tricycle" && (
                <SelectField label={t("urride.fleetEdit.deliveryBoothLabel")} options={deliveryBodyTypes} optionLabels={enumLabel} value={form.deliveryBodyType} onChange={(value) => update("deliveryBodyType", value)} />
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4">
                <div className="flex items-start gap-3">
                  <FiAlertTriangle className="mt-1 text-amber-700" size={19} />
                  <div>
                    <h2 className="font-semibold text-amber-900">{t("urride.fleetEdit.conditionalTitle")}</h2>
                    <p className="mt-1 text-sm text-amber-800">
                      {t("urride.fleetEdit.conditionalBody")}
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {questions.map((question) => {
                  const questionError = fieldErrors[i18nText("ui.literals.k00387e1fb423", { value0: question.key })];
                  return (
                  <label key={question.key} data-field-error={questionError ? "true" : undefined} className={`block rounded-2xl border p-4 ${questionError ? "border-red-200 bg-red-50" : "border-gray-100"}`}>
                    <span className="text-sm font-semibold text-gray-900">{t(question.labelKey)}</span>
                    {question.type === "number" ? (
                      <input
                        type="number"
                        min="0"
                        value={answers[question.key] || ""}
                        onChange={(event) => updateAnswer(question.key, event.target.value)}
                        placeholder="0"
                        aria-invalid={questionError ? "true" : undefined}
                        className={`mt-3 h-11 w-full rounded-xl border px-3 text-sm outline-none focus:border-green-500 ${questionError ? "border-red-300" : "border-gray-200"}`}
                      />
                    ) : (
                      <select
                        value={answers[question.key] || "Yes"}
                        onChange={(event) => updateAnswer(question.key, event.target.value)}
                        className="mt-3 h-11 w-full rounded-xl border border-gray-200 px-3 text-sm outline-none focus:border-green-500"
                      >
                        <option value="Yes">{t("urride.fleetEdit.answerYes")}</option>
                        <option value="No">{t("urride.fleetEdit.answerNo")}</option>
                        <option value="Needs admin check">{t("urride.fleetEdit.answerAdmin")}</option>
                      </select>
                    )}
                    {questionError ? <span className="mt-2 block text-xs font-bold text-red-600" role="alert">{questionError}</span> : null}
                  </label>
                );
                })}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <section>
                <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-bold text-gray-950">{t("urride.fleetReg.requiredImages")}</h2>
                    <p className="text-xs text-gray-500">{t("urride.fleetReg.imagesHint")}</p>
                  </div>
                  <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold text-gray-700">
                    {fleetImageCount}/4
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {fleetImageRequirements.map((requirement) => (
                    <UploadField
                      key={requirement.key}
                      label={formatDocumentRequirementLabel(requirement)}
                      value={getRequirementUpload(uploads, "fleet", requirement)}
                      error={fieldErrors[requirementUploadKey("fleet", requirement)]}
                      imageOnly
                      onChange={(file) => markUpload(requirementUploadKey("fleet", requirement), file)}
                    />
                  ))}
                </div>
              </section>

              <section>
                <div className="mb-3">
                  <h2 className="font-bold text-gray-950">{t("urride.fleetEdit.documentsTitle")}</h2>
                  <p className="text-xs text-gray-500">{t("urride.fleetEdit.documentsNote")}</p>
                </div>
                <DeferredVerificationNotice subject="operator" className="mb-4" />
                {documentsSkipped && (
                  <div className="mb-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800">
                    {t("urride.fleetReg.skippedNotice")}
                  </div>
                )}
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {documents.map((requirement) => (
                    <UploadField
                      key={requirement.key}
                      label={formatDocumentRequirementLabel(requirement)}
                      value={getRequirementUpload(uploads, "doc", requirement)}
                      received={Boolean(documentsOnFile.byRequirement[requirement.key])}
                      error={fieldErrors[requirementUploadKey("doc", requirement)]}
                      imageOnly={requirement.publicMediaRole === "operator_photo"}
                      onChange={(file) => markUpload(requirementUploadKey("doc", requirement), file)}
                    />
                  ))}
                </div>
                <div className="mt-5">
                  <h3 className="font-bold text-gray-950">{t("urride.fleetEdit.additionalTitle")}</h3>
                  <p className="mt-1 text-xs text-gray-500">
                    {t("urride.fleetEdit.additionalNote")}
                  </p>
                  <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {[1, 2, 3].map((item) => (
                      <UploadField
                        key={item}
                        label={t("urride.fleetEdit.additionalDoc", { n: item })}
                        value={uploads[`doc-additional-${item}`]}
                        onChange={(file) => markUpload(`doc-additional-${item}`, file)}
                      />
                    ))}
                  </div>
                </div>
              </section>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-green-100 bg-green-50 p-4">
                <p className="text-sm font-semibold text-green-800">{t("urride.fleetReg.operatorIdLabel")}</p>
                <p className="mt-1 text-3xl font-bold text-gray-950">{t("urride.fleetReg.operatorIdValue", { id: operatorId })}</p>
                <p className="mt-1 text-xs text-green-700">
                  {t("urride.fleetReg.searchNote")}
                </p>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                <ReviewRow label={t("urride.fleetEdit.reviewOperator")} value={form.name || t("urride.fleetReg.notFilled")} />
                <ReviewRow label={t("urride.fleetEdit.reviewCategory")} value={form.category} />
                <ReviewRow label={t("urride.fleetEdit.reviewFleetType")} value={form.fleetType} />
                <ReviewRow label={t("urride.fleetEdit.reviewPlate")} value={form.plateNumber || t("urride.fleetReg.notFilled")} />
                <ReviewRow label={t("urride.fleetEdit.reviewHomeBase")} value={form.homeBaseLocation || t("urride.fleetReg.notFilled")} />
                <ReviewRow label={t("urride.fleetEdit.reviewStartPrice")} value={form.baseFare ? formatFareReview(form.baseFare, form.currency || form.countryCode || form.country) : t("urride.fleetReg.notFilled")} />
                <ReviewRow label={t("urride.fleetEdit.reviewDistanceRate")} value={form.pricePerKm ? t("urride.fleetEdit.ratePerKm", { price: formatFareReview(form.pricePerKm, form.currency || form.countryCode || form.country) }) : t("urride.fleetReg.notFilled")} />
                <ReviewRow label={t("urride.fleetEdit.reviewTimeRate")} value={form.pricePerHour ? t("urride.fleetEdit.ratePerHour", { price: formatFareReview(form.pricePerHour, form.currency || form.countryCode || form.country) }) : t("urride.fleetReg.notFilled")} />
                <ReviewRow label={t("urride.fleetReg.fleetImagesRow")} value={t("urride.fleetReg.imagesUploaded", { count: fleetImageCount, total: fleetImageRequirements.length })} />
                <ReviewRow
                  label={t("urride.fleetEdit.reviewCurrentStatus")}
                  value={documentsSkipped ? t("urride.fleetEdit.unverified") : t("urride.fleetEdit.pending")}
                />
              </div>
            </div>
          )}
          </StepSlideTransition>

          <div className="mt-6 border-t border-gray-100 pt-4">
            {submitError && (
              <p className="mb-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
                {submitError}
              </p>
            )}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={prevStep}
                disabled={step === 0}
                className="h-11 w-full rounded-2xl border border-gray-200 px-4 text-sm font-semibold text-gray-700 disabled:opacity-40 sm:w-auto"
              >
                <span className="flex items-center gap-2">
                  <FiChevronLeft size={17} />
                  {t("urride.fleetReg.back")}
                </span>
              </button>

              <div className="grid gap-2 sm:flex sm:items-center sm:justify-end">
              {onCancelRegistration ? (
                <CancelRegistrationButton onConfirm={cancelRegistration} disabled={savingDraft} className="h-11 px-2 text-sm" />
              ) : null}
              {step === 4 ? (
              <button
                type="button"
                onClick={() => setShowSkipWarning(true)}
                className="h-11 w-full rounded-2xl border border-amber-200 bg-amber-50 px-5 text-sm font-semibold text-amber-800 hover:bg-amber-100 transition sm:w-auto"
              >
                {t("urride.fleetReg.skipForNow")}
              </button>
              ) : null}
              <button
                type="button"
                onClick={handleSave}
                disabled={savingDraft}
                className="h-11 w-full rounded-2xl border border-green-200 bg-green-50 px-5 text-sm font-semibold text-green-700 hover:bg-green-100 transition sm:w-auto"
              >
                {savingDraft ? t("urride.fleetReg.saving") : t("urride.fleetReg.save")}
              </button>
              {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={nextStep}
                className="h-11 w-full rounded-2xl bg-green-600 px-5 text-sm font-semibold text-white hover:bg-green-700 transition sm:w-auto"
              >
                <span className="flex items-center gap-2">
                  {t("urride.fleetReg.continue")}
                  <FiChevronRight size={17} />
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowReviewSaveWarning(true)}
                disabled={submitting}
                className="h-11 w-full rounded-2xl bg-green-600 px-5 text-sm font-semibold text-white hover:bg-green-700 transition disabled:opacity-60 sm:w-auto"
              >
                {submitting ? t("urride.fleetReg.submitting") : t("urride.fleetReg.reviewSubmit")}
              </button>
            )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <CenteredModal open={showSkipWarning} onClose={() => setShowSkipWarning(false)} maxWidth="max-w-md" labelledBy="fleet-skip-title">
        <div className="flex items-start gap-3">
          <FiAlertTriangle className="mt-1 shrink-0 text-amber-600" size={22} />
          <div>
            <h2 id="fleet-skip-title" className="text-lg font-black text-gray-950">{t("urride.fleetReg.skipTitle")}</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              {t("urride.fleetReg.skipBody")}
            </p>
            <p className="mt-3 rounded-2xl border-2 border-red-200 bg-red-50 px-3 py-2.5 text-sm font-semibold leading-6 text-red-900">
              <span className="block font-black uppercase tracking-wide text-red-700">{t("verificationNotice.warningTitle")}</span>
              {t("verificationNotice.warningBody")}
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setShowSkipWarning(false)}
            className="h-11 rounded-2xl border border-gray-200 text-sm font-bold text-gray-700"
          >
            {t("urride.fleetReg.goBack")}
          </button>
          <button
            type="button"
            onClick={handleSkipDocuments}
            className="h-11 rounded-2xl bg-amber-600 text-sm font-bold text-white"
          >
            {t("urride.fleetReg.skipContinue")}
          </button>
        </div>
      </CenteredModal>

      <CenteredModal open={showSafetyWarning} onClose={() => setShowSafetyWarning(false)} maxWidth="max-w-lg" labelledBy="fleet-safety-title">
        <div className="flex items-start gap-3">
          <FiShield className="mt-1 shrink-0 text-green-700" size={22} />
          <div>
            <h2 id="fleet-safety-title" className="text-lg font-black text-gray-950">{t("urride.fleetReg.safetyTitle")}</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              {t("urride.fleetReg.safetyBody")}
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setShowSafetyWarning(false)}
            className="h-11 rounded-2xl border border-gray-200 text-sm font-bold text-gray-700"
          >
            {t("urride.fleetReg.editSafety")}
          </button>
          <button
            type="button"
            onClick={confirmSafetyAndContinue}
            className="h-11 rounded-2xl bg-green-600 text-sm font-bold text-white"
          >
            {t("urride.fleetReg.yesContinue")}
          </button>
        </div>
      </CenteredModal>

      <CenteredModal open={showSaveCheckpoint} onClose={() => setShowSaveCheckpoint(false)} maxWidth="max-w-lg" labelledBy="fleet-save-title">
        <div className="flex items-start gap-3">
          <FiCheckCircle className="mt-1 shrink-0 text-green-700" size={23} />
          <div>
            <h2 id="fleet-save-title" className="text-lg font-black text-gray-950">{t("urride.fleetReg.savedTitle")}</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              {t("urride.fleetReg.savedBody")}
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={saveAndExit}
            className="h-11 rounded-2xl border border-green-200 bg-green-50 text-sm font-bold text-green-700 hover:bg-green-100"
          >
            {t("urride.fleetReg.save")}
          </button>
          <button
            type="button"
            onClick={continueAfterSave}
            className="h-11 rounded-2xl bg-green-600 text-sm font-bold text-white hover:bg-green-700"
          >
            {t("urride.fleetReg.continue")}
          </button>
        </div>
      </CenteredModal>

      <CenteredModal open={showReviewSaveWarning} onClose={() => setShowReviewSaveWarning(false)} maxWidth="max-w-lg" labelledBy="fleet-review-title">
        <div className="flex items-start gap-3">
          <FiAlertTriangle className="mt-1 shrink-0 text-amber-600" size={22} />
          <div>
            <h2 id="fleet-review-title" className="text-lg font-black text-gray-950">{t("urride.fleetReg.reviewTitle")}</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">
              {t("urride.fleetReg.reviewBody")}
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => setShowReviewSaveWarning(false)}
            className="h-11 rounded-2xl border border-gray-200 text-sm font-bold text-gray-700"
          >
            {t("urride.fleetReg.goBack")}
          </button>
          <button
            type="button"
            onClick={saveReviewDraft}
            className="h-11 rounded-2xl border border-green-200 bg-green-50 text-sm font-bold text-green-700"
          >
            {t("urride.fleetReg.save")}
          </button>
          <button
            type="button"
            onClick={async (event) => {
              const buttonRect = event.currentTarget.getBoundingClientRect();
              const origin = {
                x: `${buttonRect.left + buttonRect.width / 2}px`,
                y: `${buttonRect.top + buttonRect.height / 2}px`,
              };
              try {
                setShowReviewSaveWarning(false);
                await saveOperatorDraft(buildPayload("draft"));
                await handleSubmit(origin);
              } catch (error) {
                setSubmitError(inlineErrorMessage(error, t("urride.fleetReg.draftError")));
              }
            }}
            className="h-11 rounded-2xl bg-green-600 text-sm font-bold text-white"
          >
            {t("urride.fleetReg.saveAndContinue")}
          </button>
        </div>
      </CenteredModal>
    </ScreenSlideTransition>
  );
}

function PricingGuide({ type, open, onToggle, onViewOneKm, disabled = false }) {
  useI18n();
  const isDistance = type === "km";
  const audience = isDistance ? t("urride.fleetReg.audienceDistance") : t("urride.fleetReg.audienceTime");

  return (
    <div className="mt-2 rounded-2xl border border-green-100 bg-green-50 px-3 py-3">
      <p className="text-xs font-bold leading-5 text-green-800">
        {t("urride.fleetReg.fairPrice", { audience })}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onToggle}
          className="rounded-full border border-green-200 bg-white px-3 py-1.5 text-xs font-black text-green-700 hover:bg-green-100"
        >
          {open ? t("urride.fleetReg.showLess") : t("urride.fleetReg.readMore")}
        </button>
        {isDistance ? (
          <button
            type="button"
            onClick={onViewOneKm}
            disabled={disabled}
            className="rounded-full bg-slate-950 px-3 py-1.5 text-xs font-black text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {disabled ? t("urride.fleetReg.saving") : t("urride.fleetReg.viewOneKm")}
          </button>
        ) : null}
      </div>
      {open ? (
        <div className="mt-3 rounded-2xl bg-white px-3 py-3 text-xs font-semibold leading-5 text-gray-600">
          <p>{isDistance ? t("urride.fleetReg.distanceBody") : t("urride.fleetReg.hourBody")}</p>
        </div>
      ) : null}
    </div>
  );
}

function FormInput({ error = "", label, value, onChange, type = "text", placeholder = "", helper = "", dialCountry, ...props }) {
  useUiLocale();
  // A phone field: the country code is fixed text and only the number is typed.
  const InputTag = dialCountry !== undefined ? DialCodeInput : "input";
  if (dialCountry !== undefined) props.dialCountry = dialCountry;
  return (
    <label className="block" data-field-error={error ? "true" : undefined}>
      <span className="mb-2 block text-sm font-semibold text-gray-800">{translateUi(label)}</span>
      <InputTag
        {...props}
        type={type}
        value={value}
        placeholder={translateUi(placeholder)}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? "true" : undefined}
        className={`h-12 w-full rounded-2xl border bg-gray-50 px-4 text-sm font-medium outline-none transition placeholder:text-gray-400 focus:border-green-500 focus:bg-white focus:ring-4 focus:ring-green-100 ${error ? "border-red-300" : "border-gray-200"}`}
      />
      {error ? <span className="mt-2 block text-xs font-bold leading-5 text-red-600" role="alert">{translateUi(error)}</span> : null}
      {helper ? <span className="mt-2 block text-xs font-medium leading-5 text-gray-500">{translateUi(helper)}</span> : null}
    </label>
  );
}

function LocationInput({ error = "", label, value, onChange, placeholder = "", helper = "" }) {
  useUiLocale();
  return (
    <label className="block" data-field-error={error ? "true" : undefined}>
      <span className="mb-2 block text-sm font-semibold text-gray-800">{translateUi(label)}</span>
      <input
        value={value}
        placeholder={translateUi(placeholder)}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? "true" : undefined}
        className={`h-12 w-full rounded-2xl border bg-gray-50 px-4 text-sm font-medium outline-none transition placeholder:text-gray-400 focus:border-green-500 focus:bg-white focus:ring-4 focus:ring-green-100 ${error ? "border-red-300" : "border-gray-200"}`}
      />
      {error ? <span className="mt-2 block text-xs font-bold leading-5 text-red-600" role="alert">{translateUi(error)}</span> : null}
      {helper ? <span className="mt-2 block text-xs font-medium leading-5 text-gray-500">{translateUi(helper)}</span> : null}
    </label>
  );
}

function SelectField({ error = "", label, options, value, onChange, helper = "", optionLabels }) {
  useUiLocale();
  return (
    <label className="block" data-field-error={error ? "true" : undefined}>
      <span className="mb-2 block text-sm font-semibold text-gray-800">{translateUi(label)}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? "true" : undefined}
        className={`h-12 w-full rounded-2xl border bg-gray-50 px-4 text-sm font-semibold text-gray-700 outline-none transition focus:border-green-500 focus:bg-white focus:ring-4 focus:ring-green-100 ${error ? "border-red-300" : "border-gray-200"}`}
      >
        {!value ? <option value="">{t("urride.fleetEdit.selectPlaceholder", { label: String(label).toLowerCase() })}</option> : null}
        {options.map((option) => (
          <option key={option} value={option}>
            {optionLabels ? optionLabels(option) : translateUi(option)}
          </option>
        ))}
      </select>
      {error ? <span className="mt-2 block text-xs font-bold leading-5 text-red-600" role="alert">{translateUi(error)}</span> : null}
      {helper ? <span className="mt-2 block text-xs font-medium leading-5 text-gray-500">{translateUi(helper)}</span> : null}
    </label>
  );
}

// Fleet photos and the operator selfie are shown to passengers, so they must
// be images; only documents may be PDFs.
function isImageFile(file) {
  return !file || String(file.type || "").startsWith("image/");
}

function UploadField({ error = "", label, value, onChange, imageOnly = false, received = false }) {
  useUiLocale();
  const [typeError, setTypeError] = useState("");
  const selectedName = typeof value === "string" ? value : value?.fileName || value?.name || "";
  const shownError = typeError || error;
  return (
    <label data-field-error={error ? "true" : undefined} className={`block cursor-pointer rounded-2xl border border-dashed bg-gray-50 px-4 py-4 transition hover:border-green-300 hover:bg-green-50 ${error ? "border-red-300" : "border-gray-300"}`}>
      <input
        type="file"
        accept={imageOnly ? "image/*" : "image/*,.pdf"}
        className="sr-only"
        aria-invalid={shownError ? "true" : undefined}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (imageOnly && !isImageFile(file)) {
            event.target.value = "";
            setTypeError(t("urride.operatorFix.imageOnly"));
            return;
          }
          setTypeError("");
          onChange(file);
        }}
      />
      <span className="flex min-w-0 items-center gap-3">
        <span className="h-10 w-10 shrink-0 rounded-full bg-white text-gray-700 flex items-center justify-center">
          <FiCamera size={18} />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-gray-900">{translateUi(label)}</span>
          {!selectedName && received ? (
            <span className="mt-0.5 flex items-center gap-1 text-xs font-bold text-green-700">
              <FiCheckCircle size={13} className="shrink-0" />
              <span className="truncate">{t("urrideDocsOnFile.received")} · {t("urrideDocsOnFile.onFileHint")}</span>
            </span>
          ) : (
            <span className="block truncate text-xs text-gray-500">{selectedName || t("urride.fleetEdit.uploadPhoto")}</span>
          )}
        </span>
      </span>
      {shownError ? <span className="mt-3 block text-xs font-bold leading-5 text-red-600" role="alert">{translateUi(shownError)}</span> : null}
    </label>
  );
}

function ReviewRow({ label, value }) {
  useUiLocale();
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-gray-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-sm text-gray-500">{translateUi(label)}</span>
      <span className="break-words text-sm font-semibold text-gray-900 sm:text-right">{value}</span>
    </div>
  );
}
