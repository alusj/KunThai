import { useEffect, useMemo, useState } from "react";
import { getPreciseCurrentPosition } from "../utils/precisePosition";
import { inlineErrorMessage } from "../services/friendlyErrorService";
import { useRegistrationRecoveryNotice, useRegistrationTask } from "./useRegistrationTask";
import { REGISTRATION_KINDS } from "../services/registration/registrationTaskCore";
import { startRegistrationTask } from "../services/registration/registrationTaskRunner";
import { t } from "../../i18n";

import {
  BUSINESS_CATEGORIES,
  INITIAL_REGISTRATION,
  MAX_BUSINESS_LOCATIONS,
  URMALL_BUSINESS_KINDS,
  calculateReadinessScore,
  readRegisteredBusiness,
  readUsedBusinessKinds,
  startBusinessBanner,
  startBusinessDocument,
  startBusinessLogo,
  submitSellerRegistration,
  updateRegisteredBusinessProfile,
} from "../services/marketplace/sellerRegistrationService";
import { getOnboardingProfile } from "../services/onboardingService";
import usePhoneInUse from "./usePhoneInUse";
import { useEarlyUploads } from "./useEarlyUploads";
import { isPhoneInUseError } from "../services/phoneOwnershipService";
import {
  getActiveCountryProfile,
  storeCountryContext,
  validateInternationalPhone,
} from "../../data/globalCountryProfiles";
import { scrollToFirstBlockingFieldSoon } from "../../components/shared/formValidationNavigation";
import { normalizeGeocodeAddress } from "../utils/geoAddress";
import {
  supportsMarketplaceFulfillment,
  usesMarketplaceCategories,
} from "../services/marketplace/marketplaceBusinessKinds";

const DRAFT_KEY = "marketplace-seller-registration-draft";

const BRANCH_LABEL_SUGGESTIONS = [
  "Second branch",
  "Third branch",
  "Fourth branch",
  "Fifth branch",
  "Sixth branch",
  "Seventh branch",
  "Eighth branch",
  "Ninth branch",
  "Tenth branch",
];

function cloneBranches(branches) {
  return (Array.isArray(branches) ? branches : []).map((branch) => ({
    ...branch,
    coordinates: branch?.coordinates ? { ...branch.coordinates } : null,
  }));
}

function cloneInitialRegistration() {
  const countryProfile = getActiveCountryProfile();
  return {
    identity: { ...INITIAL_REGISTRATION.identity, categories: [...INITIAL_REGISTRATION.identity.categories] },
    location: {
      ...INITIAL_REGISTRATION.location,
      branches: [],
      country: countryProfile.name,
      countryIso: countryProfile.iso2,
      currency: countryProfile.currency.code,
    },
    operations: { ...INITIAL_REGISTRATION.operations },
    trustPayout: { ...INITIAL_REGISTRATION.trustPayout },
  };
}

function sanitizeDraftForm(form) {
  return {
    identity: {
      ...form.identity,
      categories: Array.isArray(form.identity.categories) ? form.identity.categories : [],
      logoFile: null,
      logoName: "",
      bannerFile: null,
      bannerName: "",
    },
    location: { ...form.location, branches: cloneBranches(form.location.branches) },
    operations: { ...form.operations },
    trustPayout: {
      ...form.trustPayout,
      idDocumentFile: null,
      idDocumentName: "",
      businessDocumentFile: null,
      businessDocumentName: "",
    },
  };
}

// Kept at submit time so a save cut short (reload, app closed) can be
// restored. Files cannot be stored; the form asks for them again.
function writeDraft(step, form, maxStep = step) {
  const payload = {
    step,
    maxStep,
    form: sanitizeDraftForm(form),
    savedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // Storage full or blocked: the save itself still runs.
  }
  return payload;
}

export function hasSavedSellerDraft() {
  return Boolean(readDraft());
}

export function clearSavedSellerDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
}

function countPickedFiles(form) {
  if (typeof Blob === "undefined") return 0;
  return [...Object.values(form.identity || {}), ...Object.values(form.trustPayout || {})]
    .filter((value) => value instanceof Blob).length;
}

function readDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    if (!draft?.form) return null;
    const initial = cloneInitialRegistration();

    return {
      step: Math.min(Math.max(Number(draft.step || 0), 0), 4),
      maxStep: Math.min(Math.max(Number(draft.maxStep || 0), 0), 4),
      savedAt: draft.savedAt || "",
      form: {
        identity: { ...initial.identity, ...draft.form.identity, categories: Array.isArray(draft.form.identity?.categories) ? draft.form.identity.categories : [] },
        location: { ...initial.location, ...draft.form.location, branches: cloneBranches(draft.form.location?.branches) },
        operations: { ...initial.operations, ...draft.form.operations },
        trustPayout: { ...initial.trustPayout, ...draft.form.trustPayout },
      },
    };
  } catch {
    return null;
  }
}

function formFromRegisteredBusiness(business) {
  const initial = cloneInitialRegistration();
  if (!business) return initial;

  return {
    identity: {
      ...initial.identity,
      ...(business.identity || {}),
      categories: Array.isArray(business.identity?.categories) ? business.identity.categories : [],
      logoFile: null,
      bannerFile: null,
    },
    location: {
      ...initial.location,
      ...(business.location || {}),
      branches: cloneBranches(business.location?.branches),
    },
    operations: {
      ...initial.operations,
      ...(business.operations || {}),
    },
    trustPayout: {
      ...initial.trustPayout,
      ...(business.trustPayout || {}),
      idDocumentFile: null,
      businessDocumentFile: null,
    },
  };
}

function formatCoordinates(latitude, longitude) {
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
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

async function reverseGeocode(latitude, longitude) {
  const fallback = {
    address: formatCoordinates(latitude, longitude),
    city: "",
    country: "",
  };

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`,
      { headers: { Accept: "application/json" } },
    );

    if (!response.ok) return fallback;

    const data = await response.json();
    // Reverse geocoding produces DISPLAY TEXT ONLY — the passed-in coordinates
    // remain authoritative. Build a clean, community-first, de-duplicated
    // address instead of the provider's raw display_name.
    const normalized = normalizeGeocodeAddress(data?.address || {}, { latitude, longitude, displayName: data?.display_name });
    return {
      address: normalized.formattedAddress || fallback.address,
      city: normalized.city,
      country: normalized.country,
    };
  } catch {
    return fallback;
  }
}

export function useSellerRegistration({ mode = "create", onComplete } = {}) {
  const editing = mode === "edit";
  // A new business is saved by a background task: leaving this screen never
  // cancels it, and reopening shows it (or, after a failure elsewhere, the
  // entered details and picked files) instead of a fresh form.
  const backgroundTask = useRegistrationTask(REGISTRATION_KINDS.URMALL, {
    enabled: !editing,
    onSettled: handleBackgroundSettled,
  });
  const adopted = backgroundTask.adopted;
  const draft = editing || adopted?.restore ? null : readDraft();
  const [step, setStep] = useState(adopted?.restore?.step ?? draft?.step ?? 0);
  // The furthest step opened: every step up to it stays one tap away.
  const [furthestStep, setFurthestStep] = useState(adopted?.restore?.maxStep ?? draft?.maxStep ?? 0);
  const maxStepReached = Math.max(furthestStep, step);
  const [form, setForm] = useState(adopted?.restore?.form ?? draft?.form ?? cloneInitialRegistration());
  const [errors, setErrors] = useState(() => (
    adopted?.status === "failed"
      ? {
          submit: t("registrationSaving.failedInline", {
            reason: inlineErrorMessage(adopted.error, "Unable to submit business. Please try again."),
          }),
        }
      : {}
  ));
  const [locationStatus, setLocationStatus] = useState("");
  const [locationPromptOpen, setLocationPromptOpen] = useState(false);
  const [locationCandidate, setLocationCandidate] = useState(null);
  // Which address the next picked location applies to: "main" or a branch index.
  const [locationTarget, setLocationTarget] = useState("main");
  const [locating, setLocating] = useState(false);
  const [savingEdits, setSavingEdits] = useState(false);
  const submitting = editing ? savingEdits : backgroundTask.running;
  const [loadingExisting, setLoadingExisting] = useState(editing);
  const [draftStatus, setDraftStatus] = useState(draft?.savedAt ? `Draft saved ${new Date(draft.savedAt).toLocaleString()}` : "");
  const [usedBusinessKinds, setUsedBusinessKinds] = useState([]);

  // The logo, cover and documents go up while the rest is filled in, so
  // Submit has little left to wait for.
  useEarlyUploads([
    [form.identity.logoFile, startBusinessLogo],
    [form.identity.bannerFile, startBusinessBanner],
    ...Object.values(form.trustPayout).map((value) => [value, startBusinessDocument]),
  ]);

  const readinessScore = useMemo(() => calculateReadinessScore(form), [form]);
  // Business phone: the person's own number is fine; another account's is not.
  // When editing, the business's saved number is not re-checked.
  const [savedPhone, setSavedPhone] = useState("");
  const phoneOwnership = usePhoneInUse(form.location.phone, form.location.countryIso || form.location.country, { initialPhone: savedPhone });

  // Opened from "Review" after a save was cut short (reload, app closed):
  // say why the details came back and that the files are needed again.
  useRegistrationRecoveryNotice(REGISTRATION_KINDS.URMALL, {
    enabled: !editing,
    onNotice: () => setErrors((current) => ({ ...current, submit: t("registrationSaving.interruptedInline") })),
  });

  // A save the database refused because the phone is another account's also
  // marks the phone field, not only the message under the buttons.
  function saveErrors(error, fallback) {
    const message = inlineErrorMessage(error, fallback);
    return isPhoneInUseError(error) ? { phone: message, submit: message } : { submit: message };
  }

  function handleBackgroundSettled(task) {
    if (task.status === "succeeded") {
      onComplete?.(task.result);
      return;
    }
    setErrors((current) => ({ ...current, ...saveErrors(task.error, "Unable to submit business. Please try again.") }));
  }

  // Each business type can be registered only once per account. When creating
  // a new business, kinds the seller already runs are removed from the list;
  // while editing, the business keeps its own kind available.
  const businessKinds = useMemo(() => {
    const usedKindNames = new Set(usedBusinessKinds.map((row) => row.kind));
    return URMALL_BUSINESS_KINDS.filter(
      (kind) => kind.id === form.identity.businessKind || !usedKindNames.has(kind.id),
    );
  }, [form.identity.businessKind, usedBusinessKinds]);

  useEffect(() => {
    let alive = true;

    readUsedBusinessKinds()
      .then((rows) => {
        if (alive) setUsedBusinessKinds(rows);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (editing || !usedBusinessKinds.length) return;

    const usedKindNames = new Set(usedBusinessKinds.map((row) => row.kind));
    if (!usedKindNames.has(form.identity.businessKind)) return;

    const nextKind = URMALL_BUSINESS_KINDS.find((kind) => !usedKindNames.has(kind.id));
    if (!nextKind) return;

    setForm((current) => ({
      ...current,
      identity: {
        ...current.identity,
        businessKind: nextKind.id,
        categories: [],
        otherCategory: "",
      },
    }));
  // Only the loaded set of used kinds should drive the default correction.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, usedBusinessKinds]);

  useEffect(() => {
    if (editing) return undefined;

    let alive = true;

    getOnboardingProfile()
      .then((profile) => {
        if (!alive) return;
        const accountName = getAccountDisplayName(profile);
        const accountPhone = getAccountPhone(profile);
        const countryProfile = getActiveCountryProfile(profile?.country || profile?.countryCode);

        setForm((current) => {
          return {
            ...current,
            identity: {
              ...current.identity,
              businessName: current.identity.businessName.trim() ? current.identity.businessName : accountName,
            },
            location: {
              ...current.location,
              country: current.location.country || profile?.country || countryProfile.name,
              city: current.location.city || profile?.city || "",
              phone: current.location.phone || accountPhone,
              email: current.location.email || profile?.email || "",
            },
          };
        });
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [editing]);

  useEffect(() => {
    if (!editing) return undefined;

    let alive = true;
    setLoadingExisting(true);

    Promise.all([
      readRegisteredBusiness(),
      getOnboardingProfile().catch(() => null),
    ])
      .then(([business, profile]) => {
        if (!alive) return;
        const nextForm = formFromRegisteredBusiness(business);
        const accountPhone = getAccountPhone(profile);
        setSavedPhone(nextForm.location.phone || "");
        setForm({
          ...nextForm,
          location: {
            ...nextForm.location,
            phone: nextForm.location.phone || accountPhone,
          },
        });
        setStep(0);
        setDraftStatus("");
      })
      .catch((error) => {
        if (alive) {
          setErrors((current) => ({
            ...current,
            submit: inlineErrorMessage(error, "Unable to load your business profile for editing."),
          }));
        }
      })
      .finally(() => {
        if (alive) setLoadingExisting(false);
      });

    return () => {
      alive = false;
    };
  }, [editing]);

  function updateSection(section, patch) {
    let nextPatch = patch;
    if (section === "location" && patch?.country) {
      const countryProfile = getActiveCountryProfile(patch.country);
      storeCountryContext(countryProfile.iso2);
      nextPatch = {
        ...patch,
        country: countryProfile.name,
        countryIso: countryProfile.iso2,
        currency: countryProfile.currency.code,
      };
    }
    if (
      section === "location" &&
      Object.prototype.hasOwnProperty.call(patch || {}, "address") &&
      !Object.prototype.hasOwnProperty.call(patch || {}, "coordinates")
    ) {
      nextPatch = {
        ...nextPatch,
        coordinates: null,
      };
    }
    setDraftStatus("");
    setForm((current) => ({
      ...current,
      [section]: {
        ...current[section],
        ...nextPatch,
      },
    }));
  }

  function toggleCategory(category) {
    const selected = form.identity.categories;
    const exists = selected.includes(category);

    if (!exists && selected.length >= 5) {
      setErrors((current) => ({
        ...current,
        categories: "Choose up to 5 categories only.",
      }));
      return;
    }

    setErrors((current) => ({ ...current, categories: "" }));
    updateSection("identity", {
      categories: exists
        ? selected.filter((item) => item !== category)
        : [...selected, category],
    });
  }

  function updateOtherCategory(value) {
    updateSection("identity", { otherCategory: value });
  }

  function addOtherCategory() {
    const customCategory = form.identity.otherCategory.trim();

    if (!customCategory) {
      setErrors((current) => ({
        ...current,
        otherCategory: "Enter the category we missed.",
      }));
      return;
    }

    if (form.identity.categories.includes(customCategory)) {
      setErrors((current) => ({
        ...current,
        otherCategory: "This category is already selected.",
      }));
      return;
    }

    if (form.identity.categories.length >= 5) {
      setErrors((current) => ({
        ...current,
        otherCategory: "Remove one category before adding another.",
      }));
      return;
    }

    updateSection("identity", {
      categories: [...form.identity.categories, customCategory],
      otherCategory: "",
    });
    setErrors((current) => ({ ...current, otherCategory: "", categories: "" }));
  }

  function validateStep(nextStep = step, { focus = false } = {}) {
    const nextErrors = {};

    if (nextStep === 0) {
      if (!form.identity.businessKind) nextErrors.businessKind = "Choose the primary business type.";
      if (!form.identity.businessName.trim()) nextErrors.businessName = "Business name is required.";
      if (usesMarketplaceCategories(form.identity.businessKind) && form.identity.categories.length === 0) nextErrors.categories = "Choose at least one category.";
      if (!form.identity.description.trim()) nextErrors.description = "Short description is required.";
    }

    if (nextStep === 1) {
      if (!form.location.country.trim()) nextErrors.country = "Country is required.";
      if (!form.location.city.trim()) nextErrors.city = "City is required.";
      const phoneValidation = validateInternationalPhone(form.location.phone, form.location.country);
      if (!phoneValidation.valid) nextErrors.phone = phoneValidation.message;
      else if (phoneOwnership.blockingMessage) nextErrors.phone = phoneOwnership.blockingMessage;
      // Business email and website are optional; only check an email that was typed.
      const businessEmail = form.location.email.trim();
      if (businessEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail)) nextErrors.email = "Enter a valid email address.";
    }

    if (nextStep === 2) {
      if (supportsMarketplaceFulfillment(form.identity.businessKind) && !form.operations.deliveryEnabled && !form.operations.pickupEnabled) {
        nextErrors.fulfillment = "Enable delivery, pickup, or both.";
      }
      if (form.identity.businessKind === "vendor") {
        const minimumOrderQuantity = Number(form.operations.defaultMinOrderQuantity);
        const leadTimeDays = Number(form.operations.leadTimeDays);
        if (!form.operations.vendorType) nextErrors.vendorType = "Choose the vendor type.";
        if (!form.operations.salesModel) nextErrors.salesModel = "Choose how this vendor sells.";
        if (!String(form.operations.defaultSellingUnit || "").trim()) nextErrors.defaultSellingUnit = "Enter the default selling unit.";
        if (!Number.isFinite(minimumOrderQuantity) || minimumOrderQuantity < 1) nextErrors.defaultMinOrderQuantity = "Minimum order quantity must be at least 1.";
        if (!Number.isFinite(leadTimeDays) || leadTimeDays < 0) nextErrors.leadTimeDays = "Lead time cannot be negative.";
      }
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length && focus) {
      scrollToFirstBlockingFieldSoon();
    }
    return Object.keys(nextErrors).length === 0;
  }

  function next() {
    if (validateStep(step, { focus: true })) setStep((current) => Math.min(current + 1, 4));
  }

  function back() {
    setFurthestStep(maxStepReached);
    setStep((current) => Math.max(current - 1, 0));
  }

  function goToStep(nextStep) {
    setDraftStatus("");
    setFurthestStep(maxStepReached);
    setStep(nextStep);
  }

  function saveDraft() {
    const payload = writeDraft(step, form, maxStepReached);
    setDraftStatus(`Draft saved ${new Date(payload.savedAt).toLocaleString()}`);
    setErrors((current) => ({ ...current, submit: "" }));
    return payload;
  }

  function updateBranch(index, patch) {
    const nextPatch =
      Object.prototype.hasOwnProperty.call(patch || {}, "address") &&
      !Object.prototype.hasOwnProperty.call(patch || {}, "coordinates")
        ? { ...patch, coordinates: null }
        : patch;
    setDraftStatus("");
    setForm((current) => ({
      ...current,
      location: {
        ...current.location,
        branches: (current.location.branches || []).map((branch, branchIndex) =>
          branchIndex === index ? { ...branch, ...nextPatch } : branch,
        ),
      },
    }));
  }

  function addBranch() {
    const branches = form.location.branches || [];
    if (branches.length >= MAX_BUSINESS_LOCATIONS - 1) {
      setLocationStatus(`You can add up to ${MAX_BUSINESS_LOCATIONS} store addresses.`);
      return;
    }

    setDraftStatus("");
    setForm((current) => ({
      ...current,
      location: {
        ...current.location,
        branches: [
          ...(current.location.branches || []),
          {
            label: BRANCH_LABEL_SUGGESTIONS[(current.location.branches || []).length] || "Branch",
            address: "",
            city: "",
            country: "",
            coordinates: null,
          },
        ],
      },
    }));
  }

  function removeBranch(index) {
    setDraftStatus("");
    if (locationTarget === index) setLocationTarget("main");
    setForm((current) => ({
      ...current,
      location: {
        ...current.location,
        branches: (current.location.branches || []).filter((_, branchIndex) => branchIndex !== index),
      },
    }));
  }

  function applyPickedLocation({ address, city, country, coordinates }, statusAddress) {
    if (locationTarget === "main") {
      updateSection("location", {
        address,
        city: city || form.location.city,
        country: country || form.location.country,
        coordinates,
      });
    } else {
      updateBranch(locationTarget, {
        address,
        city: city || form.location.city,
        country: country || form.location.country,
        coordinates,
      });
    }
    setLocationStatus(`Location added: ${statusAddress}`);
    setLocationPromptOpen(false);
    setLocationCandidate(null);
  }

  function locateBusiness(target = "main") {
    setLocationTarget(typeof target === "number" ? target : "main");
    setLocationPromptOpen(true);
    setLocationCandidate(null);
    setLocationStatus("");
  }

  function targetLocation(target) {
    setLocationTarget(typeof target === "number" ? target : "main");
  }

  function closeLocationPrompt() {
    setLocationPromptOpen(false);
    setLocationCandidate(null);
    setLocating(false);
  }

  function detectBusinessLocation() {
    if (!navigator.geolocation) {
      setLocationStatus("Location is not supported on this device.");
      return;
    }

    setLocating(true);
    setLocationStatus("Locating your business...");
    // Best fix within a few seconds, saved with its exact coordinates.
    getPreciseCurrentPosition().then(
      async (position) => {
        const coordinates = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        const resolved = await reverseGeocode(coordinates.latitude, coordinates.longitude);

        setLocationCandidate({
          ...resolved,
          coordinates: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          },
        });
        setLocationStatus(`Your current location is ${resolved.address}.`);
        setLocating(false);
      },
      () => {
        setLocationStatus("Location permission denied. You can enter address manually.");
        setLocating(false);
      },
    );
  }

  function acceptDetectedLocation() {
    if (!locationCandidate) return;

    applyPickedLocation(
      {
        address: locationCandidate.address,
        city: locationCandidate.city,
        country: locationCandidate.country,
        coordinates: locationCandidate.coordinates,
      },
      locationCandidate.address,
    );
  }

  function acceptAreaViewLocation(location) {
    const latitude = Number(location?.lat ?? location?.latitude);
    const longitude = Number(location?.lng ?? location?.longitude);
    const address = String(location?.address || location?.fullAddress || location?.label || location?.name || "").trim();
    const hasCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude);

    if (!address && !hasCoordinates) {
      setLocationStatus("Choose a valid Area View location before adding it.");
      return;
    }

    const resolvedAddress = address || formatCoordinates(latitude, longitude);
    applyPickedLocation(
      {
        address: resolvedAddress,
        city: location?.city || "",
        country: location?.country || "",
        coordinates: hasCoordinates
          ? { latitude, longitude }
          : (locationTarget === "main" ? form.location.coordinates : form.location.branches?.[locationTarget]?.coordinates) || null,
      },
      resolvedAddress,
    );
  }

  function enterLocationManually() {
    setLocationStatus("Enter the business address manually.");
    setLocationPromptOpen(false);
    setLocationCandidate(null);
  }

  function skipTrustPayout() {
    updateSection("trustPayout", {
      idDocumentName: "",
      businessDocumentName: "",
      connectKunThaiMoney: false,
      bankName: "",
      accountNumber: "",
      accountName: "",
      skipped: true,
    });
    setStep(4);
  }

  // Edit-mode save: persists the whole (shared) form without leaving the
  // editor, so the seller can edit any step's section and save in place. It
  // returns which step, if any, failed validation so the accordion can open it.
  async function saveEdits() {
    for (const stepIndex of [0, 1, 2, 3]) {
      if (!validateStep(stepIndex)) {
        setStep(stepIndex);
        scrollToFirstBlockingFieldSoon();
        return { ok: false, failedStep: stepIndex };
      }
    }

    setErrors((current) => ({ ...current, submit: "" }));
    setSavingEdits(true);
    try {
      const business = await updateRegisteredBusinessProfile(form);
      setForm(formFromRegisteredBusiness(business));
      setSavedPhone(business?.location?.phone || "");
      setDraftStatus(`Saved ${new Date().toLocaleTimeString()}`);
      return { ok: true };
    } catch (error) {
      setErrors((current) => ({ ...current, ...saveErrors(error, "Unable to save changes. Please try again.") }));
      return { ok: false };
    } finally {
      setSavingEdits(false);
    }
  }

  async function submit() {
    for (const stepIndex of [0, 1, 2, 3]) {
      if (!validateStep(stepIndex)) {
        setStep(stepIndex);
        scrollToFirstBlockingFieldSoon();
        return;
      }
    }

    setErrors((current) => ({ ...current, submit: "" }));

    if (editing) {
      setSavingEdits(true);
      try {
        const business = await updateRegisteredBusinessProfile(form);
        onComplete?.(business);
      } catch (error) {
        setErrors((current) => ({ ...current, ...saveErrors(error, "Unable to submit business. Please try again.") }));
      } finally {
        setSavingEdits(false);
      }
      return;
    }

    // The save runs outside this screen; a second tap while it runs joins it.
    const submittedForm = form;
    const submittedStep = step;
    writeDraft(submittedStep, submittedForm, maxStepReached);
    startRegistrationTask(REGISTRATION_KINDS.URMALL, {
      restore: { form: submittedForm, step: submittedStep, maxStep: maxStepReached },
      matchHint: submittedForm.identity.businessName,
      expectedUploads: countPickedFiles(submittedForm),
      run: async (report) => {
        const business = await submitSellerRegistration(submittedForm, { onProgress: report });
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {
          // Nothing to clean up.
        }
        return business;
      },
    });
  }

  return {
    categories: BUSINESS_CATEGORIES,
    businessKinds,
    step,
    maxStepReached,
    form,
    errors,
    readinessScore,
    phoneOwnership,
    locationStatus,
    locationPromptOpen,
    locationCandidate,
    locationTarget,
    locating,
    loadingExisting,
    mode,
    submitting,
    saveProgress: backgroundTask.progress,
    maxBusinessLocations: MAX_BUSINESS_LOCATIONS,
    updateSection,
    toggleCategory,
    updateOtherCategory,
    addOtherCategory,
    addBranch,
    updateBranch,
    removeBranch,
    targetLocation,
    locateBusiness,
    closeLocationPrompt,
    detectBusinessLocation,
    acceptDetectedLocation,
    acceptAreaViewLocation,
    enterLocationManually,
    skipTrustPayout,
    saveDraft,
    next,
    back,
    goToStep,
    submit,
    saveEdits,
    draftStatus,
  };
}
