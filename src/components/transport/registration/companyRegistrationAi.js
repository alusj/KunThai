import { constrainCountryPhoneInput, getActiveCountryProfile, GLOBAL_COUNTRY_PROFILES } from "../../../data/globalCountryProfiles";
import { t } from "../../../i18n";

// KAI on the UrRide transport-company registration.
//
// KAI may fill the company details, location text, operating areas and each
// fleet's details and prices. Documents, fleet photos and the map pin are
// never filled from KAI's own words: in KAI's guided questions the person
// picks the file or photo, or drops the pin, and KAI inserts that. A fleet's
// service category and vehicle type rebuild that fleet's safety checklist, so
// the person picks those in the form. Values go through the screen's own
// setters.
//
// The registration is four screens (company, location, fleets, review); KAI
// fills one at a time and moves on with the screen's own Next.

const COMPANY_TYPES = ["Transport company", "Delivery company", "Taxi union", "Bike riders group", "Community fleet", "Other organization"];
const MAX_FLEETS = 6;
const FLEET_TEXT_FIELDS = [
  ["fleetName", "Fleet name", 80],
  ["plateNumber", "Plate number", 20],
  ["make", "Make", 40],
  ["model", "Model", 40],
  ["color", "Colour", 30],
  ["operatingArea", "Operating area", 120],
  ["homeBase", "Home base", 120],
  ["priceHint", "Price note", 120],
];
const FLEET_NUMBER_FIELDS = [
  ["year", "Year"],
  ["baseFare", "Starting price"],
  ["pricePerKm", "Price per km"],
  ["pricePerHour", "Price per hour"],
];

const COMPANY_KEYS = new Set(["companyName", "companyType", "registrationNumber", "taxId", "ownerName", "phone", "email"]);
const SECTION_STEPS = { company: 0, location: 1 };
const FLEETS_STEP = 2;
const STEP_COUNT = 4;

function matchCountry(text) {
  const wanted = String(text || "").trim().toLowerCase();
  const country = GLOBAL_COUNTRY_PROFILES.find((profile) => (
    profile.name.toLowerCase() === wanted || String(profile.iso2 || "").toLowerCase() === wanted
  ));
  return country ? { ok: true, value: country.name, display: country.name } : { ok: false, reason: "Not a country KunThai supports." };
}

export function buildCompanyRegistrationAiContext({
  step,
  form,
  fleets,
  areaText,
  fieldErrors,
  status,
  updateForm,
  updateFleet,
  setAreaText,
  companyDocuments = [],
  fleetImages = () => [],
  fleetDocuments = () => [],
  markCompanyDocument,
  markFleetDocument,
  acceptLocation,
  wizard = null,
}) {
  const currency = form.currency || "local currency";
  const canAttachFiles = typeof markCompanyDocument === "function" && typeof markFleetDocument === "function";
  const fileName = (upload) => (typeof upload === "string" ? upload : upload?.fileName || upload?.name || "");
  const fields = [
    { key: "companyName", label: "Company name", type: "text", required: true, maxLength: 100, value: form.companyName },
    {
      key: "companyType",
      label: "Company type",
      type: "select",
      options: COMPANY_TYPES.map((value) => ({ value, label: t(`urride.companyReg.type.${value}`) })),
      value: form.companyType,
    },
    { key: "registrationNumber", label: "Business registration number", type: "text", maxLength: 60, value: form.registrationNumber },
    { key: "taxId", label: "Tax ID", type: "text", maxLength: 60, value: form.taxId },
    { key: "ownerName", label: "Owner / manager name", type: "text", maxLength: 80, value: form.ownerName },
    { key: "phone", label: "Company phone", type: "phone", required: true, value: form.phone },
    { key: "email", label: "Company email", type: "email", value: form.email },
    { key: "country", label: "Country (full country name)", type: "text", required: true, normalize: matchCountry, value: form.country },
    { key: "city", label: "City / town", type: "text", required: true, maxLength: 80, value: form.city },
    { key: "address", label: "Street address", type: "text", maxLength: 200, value: form.address },
    {
      key: "pin",
      label: "Exact map location (use Locate me or Drop a pin)",
      type: "pin",
      attach: typeof acceptLocation === "function",
      value: form.coordinates ? form.address || "✓" : "",
    },
    { key: "operatingAreas", label: "Operating areas (comma separated)", type: "text", maxLength: 300, value: areaText },
    { key: "supportPolicy", label: "Support / customer care policy", type: "textarea", maxLength: 600, value: form.supportPolicy },
    ...companyDocuments.map((document, index) => ({
      key: `companyDoc.${index}`,
      label: document.label,
      type: "file",
      attach: canAttachFiles,
      // KAI reads it: an ID is compared with the owner, papers with the company.
      check: { compare: { name: "ownerName", business: "companyName" } },
      value: fileName(form.documents?.[document.key]),
    })),
  ];

  (fleets || []).slice(0, MAX_FLEETS).forEach((fleet, index) => {
    const prefix = `fleet${index + 1}`;
    const name = fleet.fleetName || `Fleet ${index + 1}`;
    fields.push(
      { key: `${prefix}.serviceCategory`, label: `${name} — service category (choose in the form)`, type: "text", fillable: false, value: fleet.serviceCategory },
      { key: `${prefix}.fleetType`, label: `${name} — vehicle type (choose in the form)`, type: "text", fillable: false, value: fleet.fleetType },
    );
    FLEET_TEXT_FIELDS.forEach(([field, label, maxLength]) => {
      fields.push({ key: `${prefix}.${field}`, label: `${name} — ${label}`, type: "text", maxLength, value: fleet[field] });
    });
    FLEET_NUMBER_FIELDS.forEach(([field, label]) => {
      const priced = field !== "year";
      fields.push({
        key: `${prefix}.${field}`,
        label: `${name} — ${label}${priced ? ` (${currency})` : ""}`,
        type: "number",
        min: field === "year" ? 1950 : 0,
        ...(field === "year" ? { max: new Date().getFullYear() + 1 } : {}),
        value: fleet[field],
      });
    });
    fleetImages(fleet).forEach((image, imageIndex) => {
      fields.push({
        key: `${prefix}.photo${imageIndex}`,
        label: `${name} — ${image.label}`,
        type: "image",
        attach: canAttachFiles,
        required: true,
        check: { slot: image.label, compare: { plate: `${prefix}.plateNumber` } },
        value: fileName(fleet.documents?.[image.key]),
      });
    });
    fleetDocuments(fleet).forEach((document, documentIndex) => {
      fields.push({
        key: `${prefix}.doc${documentIndex}`,
        label: `${name} — ${document.label}`,
        type: "file",
        attach: canAttachFiles,
        // The fleet's driver may not be the owner: papers are checked by plate.
        check: { slot: document.label, compare: { plate: `${prefix}.plateNumber` } },
        value: fileName(fleet.documents?.[document.key]),
      });
    });
  });

  // Each field names its registration step (for KAI's guided filling); every
  // fleet is its own section, named after the fleet.
  fields.forEach((field) => {
    const fleetMatch = field.key.match(/^(fleet\d+)\./);
    if (fleetMatch) {
      const fleet = fleets?.[Number(fleetMatch[1].slice(5)) - 1];
      field.section = fleetMatch[1];
      field.sectionLabel = `${t("urride.companyReg.stepFleets")}: ${fleet?.fleetName || fleetMatch[1].replace("fleet", "#")}`;
      field.step = FLEETS_STEP;
    } else {
      // Company documents are asked for on the company screen.
      field.section = COMPANY_KEYS.has(field.key) || field.key.startsWith("companyDoc.") ? "company" : "location";
      field.sectionLabel = t(field.section === "company" ? "urride.companyReg.stepCompany" : "urride.companyReg.stepLocation");
      field.step = SECTION_STEPS[field.section];
    }
  });

  // The screen's error keys ("companyName", "<fleet id>-plateNumber",
  // "<fleet id>-Fleet image - Front view") as the fields KAI asks about.
  const errorFieldKey = (errorKey) => {
    const index = (fleets || []).slice(0, MAX_FLEETS).findIndex((fleet) => errorKey.startsWith(`${fleet.localId}-`));
    if (index < 0) return errorKey;
    const fleet = fleets[index];
    const rest = errorKey.slice(String(fleet.localId).length + 1);
    const imageIndex = fleetImages(fleet).findIndex((image) => image.key === rest);
    return imageIndex >= 0 ? `fleet${index + 1}.photo${imageIndex}` : `fleet${index + 1}.${rest}`;
  };

  const errors = Object.values(fieldErrors || {}).filter(Boolean);

  return {
    id: "urride-company-registration",
    title: "UrRide transport company registration",
    describe: () => [
      `The person is registering a transport company on UrRide (step ${Number(step || 0) + 1}), with ${fleets?.length || 0} fleet(s) so far.`,
      `Country: ${form.country || "not set"}; prices are in ${currency}.`,
      status ? `Message shown: ${status}.` : "",
      errors.length ? `Problems shown on the form: ${errors.slice(0, 6).join("; ")}.` : "",
      "Each fleet's service category and vehicle type, documents, photos and the map pin are set by the person in the form.",
    ].filter(Boolean).join(" "),
    form: {
      fields: () => fields,
      ...(wizard
        ? {
            wizard: {
              step: () => step,
              count: () => STEP_COUNT,
              advance: () => {
                const problems = wizard.checkStep() || {};
                wizard.nextStep();
                return !Object.keys(problems).length;
              },
              errors: () => Object.entries(fieldErrors || {})
                .filter(([, message]) => message)
                .map(([key, message]) => ({ key: errorFieldKey(key), message })),
              busy: () => Boolean(wizard.checking?.()),
            },
          }
        : {}),
      apply: (values) => {
        const fleetPatches = {};
        // Country first: it resets currency and the fleets' allowed options.
        if (values.country) updateForm("country", values.country);
        const country = getActiveCountryProfile(values.country || form.country);
        Object.entries(values).forEach(([key, value]) => {
          if (key === "country") return;
          // The base's map pin, with the address typed in the same screen.
          if (key === "pin") {
            if (typeof acceptLocation !== "function" || !Number.isFinite(value?.latitude) || !Number.isFinite(value?.longitude)) return;
            acceptLocation({
              address: values.address || form.address || value.address,
              city: values.city || form.city || value.city,
              country: values.country || value.country || form.country,
              lat: value.latitude,
              lng: value.longitude,
            });
            return;
          }
          if (key.startsWith("companyDoc.")) {
            const document = companyDocuments[Number(key.slice("companyDoc.".length))];
            if (document && value?.name && canAttachFiles) markCompanyDocument(document.key, value);
            return;
          }
          const fleetMatch = key.match(/^fleet(\d+)\.(.+)$/);
          if (fleetMatch) {
            const fleet = fleets?.[Number(fleetMatch[1]) - 1];
            if (!fleet) return;
            // A fleet photo or document the person picked in KAI's questions.
            const fileMatch = fleetMatch[2].match(/^(photo|doc)(\d+)$/);
            if (fileMatch) {
              const list = fileMatch[1] === "photo" ? fleetImages(fleet) : fleetDocuments(fleet);
              const entry = list[Number(fileMatch[2])];
              if (entry && value?.name && canAttachFiles) markFleetDocument(fleet.localId, entry.key, value);
              return;
            }
            fleetPatches[fleet.localId] = {
              ...(fleetPatches[fleet.localId] || {}),
              [fleetMatch[2]]: fleetMatch[2] === "plateNumber" ? String(value).toUpperCase() : value,
            };
            return;
          }
          if (key === "operatingAreas") {
            setAreaText(value);
            return;
          }
          if (key === "phone") {
            updateForm("phone", constrainCountryPhoneInput(value, country, { international: true }));
            return;
          }
          updateForm(key, value);
        });
        Object.entries(fleetPatches).forEach(([localId, patch]) => updateFleet(localId, patch));
      },
    },
  };
}
