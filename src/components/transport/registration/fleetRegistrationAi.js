import { constrainCountryPhoneInput } from "../../../data/globalCountryProfiles";
import { formatDocumentRequirementLabel } from "../../../data/globalDocumentRequirements";
import { t } from "../../../i18n";

// KAI on the UrRide driver / vehicle registration.
//
// KAI is told every field of the registration (all steps) with its current
// value and may fill text, number, choice and yes/no answers. Each vehicle
// photo and document is a question of its own in KAI's guided filling: the
// person picks the photo or file in the chat and KAI inserts it. KAI's own
// words never fill them. Values go through the drawer's own setters.
//
// The registration is six screens; KAI fills one at a time and moves on with
// the drawer's own step check. Before leaving the safety screen the drawer
// asks the person to confirm their answers: KAI asks the same in the chat.

const STEP_NAMES = ["Your details", "Service type", "Vehicle & pricing", "Vehicle checks", "Photos & documents", "Review"];

const AVAILABILITY = ["Full-time", "Part-time", "Scheduled", "Weekends only", "Night service"];
const FUEL_TYPES = ["Petrol", "Diesel", "Hybrid", "Electric", "Not applicable"];
const CAR_BODY_TYPES = ["Sedan", "SUV", "Hatchback", "Minivan", "Pickup", "Van"];
const DELIVERY_BODY_TYPES = ["Open cargo", "Covered cargo", "Delivery box", "Insulated box", "Passenger + cargo"];
const ANSWERS = ["Yes", "No", "Needs admin check"];

const OPERATOR_KEYS = new Set(["name", "phone", "city", "emergencyContact"]);
const SERVICE_KEYS = new Set(["category", "fleetType"]);
const SECTION_STEPS = { sectionOperator: 0, sectionService: 1, sectionFleet: 2, sectionSafety: 3, sectionDocuments: 4 };

function fleetFieldSection(key) {
  if (OPERATOR_KEYS.has(key)) return "sectionOperator";
  if (SERVICE_KEYS.has(key)) return "sectionService";
  if (key.startsWith("answer.")) return "sectionSafety";
  if (key.startsWith("photo.") || key.startsWith("document.")) return "sectionDocuments";
  return "sectionFleet";
}

// The drawer's error keys ("answer-seats", "fleet-front_view", "doc-licence")
// as the keys of the fields KAI asks about.
function errorFieldKey(errorKey, { imageRequirements, documents, uploadKey }) {
  if (errorKey.startsWith("answer-")) return `answer.${errorKey.slice("answer-".length)}`;
  const image = (imageRequirements || []).find((requirement) => uploadKey?.("fleet", requirement) === errorKey);
  if (image) return `photo.${image.key}`;
  const document = (documents || []).find((requirement) => uploadKey?.("doc", requirement) === errorKey);
  if (document) return `document.${document.key}`;
  return errorKey;
}

function enumOptions(values) {
  return values.map((value) => ({ value, label: t(`urride.fleetEdit.enum.${value}`) }));
}

export function buildFleetRegistrationAiContext({
  step,
  form,
  answers,
  questions,
  categoryOptions,
  fleetTypeOptions,
  documents,
  imageRequirements = [],
  getUpload = () => null,
  uploadKey = null,
  documentsOnFile = {},
  fieldErrors,
  stepError,
  update,
  updateCategory,
  updateAnswer,
  markUpload,
  wizard = null,
}) {
  const delivery = form.category === "Delivery" || form.category === "Both";
  const fields = [
    { key: "name", label: "Full name", type: "text", required: true, maxLength: 80, value: form.name },
    { key: "phone", label: "Phone number", type: "phone", required: true, value: form.phone },
    { key: "city", label: "City / town", type: "text", required: true, maxLength: 80, value: form.city },
    { key: "emergencyContact", label: "Emergency contact phone", type: "phone", required: true, value: form.emergencyContact },
    { key: "category", label: "Service category", type: "select", required: true, options: categoryOptions || [], value: form.category },
    { key: "fleetType", label: "Vehicle type", type: "select", required: true, options: fleetTypeOptions || [], value: form.fleetType },
    { key: "fleetName", label: "Vehicle / service name", type: "text", maxLength: 80, value: form.fleetName },
    { key: "plateNumber", label: "Plate number", type: "text", maxLength: 20, value: form.plateNumber },
    { key: "make", label: "Make", type: "text", maxLength: 40, value: form.make },
    { key: "model", label: "Model", type: "text", maxLength: 40, value: form.model },
    { key: "year", label: "Year", type: "number", min: 1950, max: new Date().getFullYear() + 1, value: form.year },
    { key: "color", label: "Colour", type: "text", maxLength: 30, value: form.color },
    { key: "operatingArea", label: "Operating area", type: "text", maxLength: 120, value: form.operatingArea },
    { key: "homeBaseLocation", label: "Home base", type: "text", maxLength: 120, value: form.homeBaseLocation },
    { key: "baseFare", label: `Starting price (${form.currency || "local currency"})`, type: "number", min: 0, value: form.baseFare },
    { key: "pricePerKm", label: `Price per km (${form.currency || "local currency"})`, type: "number", min: 0, value: form.pricePerKm },
    { key: "pricePerHour", label: `Price per hour (${form.currency || "local currency"})`, type: "number", min: 0, value: form.pricePerHour },
    { key: "priceHint", label: "Price note for passengers", type: "text", maxLength: 120, value: form.priceHint },
    { key: "availability", label: "Availability", type: "select", options: enumOptions(AVAILABILITY), value: form.availability },
  ];
  if (form.fleetType === "Car") {
    fields.push(
      { key: "fuelType", label: "Fuel type", type: "select", options: enumOptions(FUEL_TYPES), value: form.fuelType },
      { key: "carBodyType", label: "Car body type", type: "select", options: enumOptions(CAR_BODY_TYPES), value: form.carBodyType },
    );
  }
  if (delivery) fields.push({ key: "maxLoad", label: "Maximum load", type: "text", maxLength: 40, value: form.maxLoad });
  if (delivery && form.fleetType === "Tricycle") {
    fields.push({ key: "deliveryBodyType", label: "Delivery body", type: "select", options: enumOptions(DELIVERY_BODY_TYPES), value: form.deliveryBodyType });
  }
  (questions || []).forEach((question) => {
    fields.push(question.type === "number"
      ? { key: `answer.${question.key}`, label: t(question.labelKey), type: "number", min: 0, value: answers[question.key] || "" }
      : { key: `answer.${question.key}`, label: t(question.labelKey), type: "select", options: ANSWERS, value: answers[question.key] || "Yes" });
  });
  const canAttach = typeof markUpload === "function" && typeof uploadKey === "function";
  const uploadedName = (prefix, requirement) => {
    const upload = getUpload(prefix, requirement);
    return typeof upload === "string" ? upload : upload?.fileName || upload?.name || "";
  };
  (imageRequirements || []).forEach((requirement) => {
    fields.push({
      key: `photo.${requirement.key}`,
      label: formatDocumentRequirementLabel(requirement),
      type: "image",
      attach: canAttach,
      required: requirement.required !== false,
      // KAI checks it shows this side of the vehicle (and its plate).
      check: { compare: { plate: "plateNumber" } },
      value: uploadedName("fleet", requirement),
    });
  });
  (documents || []).slice(0, 12).forEach((requirement) => {
    fields.push({
      key: `document.${requirement.key}`,
      label: formatDocumentRequirementLabel(requirement) || "Document",
      type: "file",
      attach: canAttach,
      // The operator selfie is shown to passengers: a photo, never a PDF.
      imageOnly: requirement.publicMediaRole === "operator_photo",
      // KAI reads it: an ID or licence is compared with the operator's name,
      // vehicle papers with the plate.
      check: { compare: { name: "name", plate: "plateNumber" } },
      value: uploadedName("doc", requirement) || (documentsOnFile?.[requirement.key] ? t("urrideDocsOnFile.received") : ""),
    });
  });

  // Each field names its registration screen (for KAI's guided filling).
  fields.forEach((field) => {
    const section = fleetFieldSection(field.key);
    field.section = section;
    field.sectionLabel = t(`urride.fleetEdit.${section}`);
    field.step = SECTION_STEPS[section];
  });

  const errors = Object.values(fieldErrors || {}).filter(Boolean);

  return {
    id: "urride-fleet-registration",
    title: "UrRide driver & vehicle registration",
    describe: () => [
      `The person is registering as an UrRide driver/operator. Current step: ${STEP_NAMES[step] || `step ${step + 1}`}.`,
      `Country: ${form.country || "not set"}; prices are in ${form.currency || "the local currency"}.`,
      stepError ? `Message shown: ${stepError}.` : "",
      errors.length ? `Problems shown on the form: ${errors.slice(0, 6).join("; ")}.` : "",
      "Vehicle photos and documents are added by the person on the Photos & documents step (or picked in KAI's guided questions).",
    ].filter(Boolean).join(" "),
    form: {
      fields: () => fields,
      ...(wizard
        ? {
            wizard: {
              step: () => step,
              count: () => STEP_NAMES.length,
              advance: () => {
                if (!wizard.checkStep()) return false;
                // Leaving the safety answers needs the person's confirmation.
                if (step === 3) return "confirm";
                wizard.nextStep();
                return true;
              },
              busy: () => Boolean(wizard.checking?.()),
              confirmText: () => wizard.safetyText(),
              confirmLabel: () => wizard.safetyLabel(),
              confirm: () => wizard.confirmSafety(),
              errors: () => Object.entries(fieldErrors || {})
                .filter(([, message]) => message)
                .map(([key, message]) => ({ key: errorFieldKey(key, { imageRequirements, documents, uploadKey }), message })),
            },
          }
        : {}),
      apply: (values) => {
        // Category first: it can change which vehicle types are available.
        if (values.category) updateCategory(values.category);
        Object.entries(values).forEach(([key, value]) => {
          if (key === "category") return;
          // A photo or document the person picked in KAI's questions.
          if (key.startsWith("photo.") || key.startsWith("document.")) {
            if (!canAttach || !value?.name) return;
            const [prefix, list] = key.startsWith("photo.") ? ["fleet", imageRequirements] : ["doc", documents];
            const requirement = (list || []).find((item) => item.key === key.slice(key.indexOf(".") + 1));
            if (requirement) markUpload(uploadKey(prefix, requirement), value);
            return;
          }
          if (key.startsWith("answer.")) {
            updateAnswer(key.slice("answer.".length), value);
            return;
          }
          if (key === "phone" || key === "emergencyContact") {
            update(key, constrainCountryPhoneInput(value, form.countryCode || form.country, { international: true }));
            return;
          }
          if (key === "plateNumber") {
            update(key, String(value).toUpperCase());
            return;
          }
          update(key, value);
        });
      },
    },
  };
}
