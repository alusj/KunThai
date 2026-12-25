import CategorySelector from "./CategorySelector";
import RegistrationField from "./RegistrationField";
import RegistrationInput from "./RegistrationInput";
import { Building2 } from "lucide-react";
import { resizedImageUrl } from "../../../../../Backend/lib/imageProxy";
import { usePickedPhoto } from "../../../../../Backend/hooks/usePickedPhoto";
import { useI18n, t } from "../../../../../i18n";
import {
  supportsMarketplaceFulfillment,
  usesMarketplaceCategories,
} from "../../../../../Backend/services/marketplace/marketplaceBusinessKinds";
import { uiText as translateUi } from "../../../../../i18n/index.js";
import Photo from "../../../../shared/Photo";

// Name and description examples follow the business kind; the retired hotel
// kind now lives under Real Estate.
const EXAMPLE_KINDS = { retail: "retail", vendor: "vendor", restaurant: "restaurant", property_agent: "property_agent", hotel: "property_agent" };
const urmallExampleKind = (businessKind) => EXAMPLE_KINDS[businessKind] || "retail";

export default function BusinessIdentityStep({ registration }) {
  useI18n();
  const {
    form,
    errors,
    categories,
    updateSection,
    toggleCategory,
    updateOtherCategory,
    addOtherCategory,
    businessKinds,
  } = registration;
  // The picture just picked, else the one already saved (editing a business).
  const pickedLogo = usePickedPhoto(form.identity.logoFile);
  const pickedBanner = usePickedPhoto(form.identity.bannerFile);
  const logoSrc = pickedLogo || resizedImageUrl(form.identity.logoUrl || "", { width: 256, quality: 70 });
  const bannerSrc = pickedBanner || resizedImageUrl(form.identity.bannerUrl || "", { width: 900, quality: 70 });

  return (
    <div className="space-y-5">
      <RegistrationField label={t("urmall.biz.reg.primaryType")} error={errors.businessKind}>
        <div className="relative">
          <Building2 className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" size={19} />
          <select
            value={form.identity.businessKind}
            onChange={(event) => {
              const businessKind = event.target.value;
              updateSection("identity", {
                businessKind,
                categories: usesMarketplaceCategories(businessKind) ? form.identity.categories : [],
                otherCategory: "",
              });
              if (!supportsMarketplaceFulfillment(businessKind)) {
                updateSection("operations", { deliveryEnabled: false, pickupEnabled: false });
              }
              if (businessKind === "vendor" && form.location.mainLabel === "Main store") {
                updateSection("location", { mainLabel: "Main warehouse" });
              } else if (businessKind !== "vendor" && form.location.mainLabel === "Main warehouse") {
                updateSection("location", { mainLabel: "Main store" });
              }
            }}
            className="h-14 w-full appearance-none rounded-2xl border border-gray-300 bg-white pl-12 pr-4 text-sm font-black text-gray-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10"
          >
            {businessKinds.map((kind) => <option key={kind.id} value={kind.id}>{translateUi(kind.label)}</option>)}
          </select>
        </div>
        <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">
          {translateUi(businessKinds.find((kind) => kind.id === form.identity.businessKind)?.description)}
        </p>
      </RegistrationField>

      <RegistrationField label={t("urmall.biz.reg.businessName")} error={errors.businessName}>
        <RegistrationInput
          value={form.identity.businessName}
          onChange={(event) => updateSection("identity", { businessName: event.target.value })}
          placeholder={t(`registrationExamples.urmall.businessName.${urmallExampleKind(form.identity.businessKind)}`)}
          autoComplete="organization"
        />
      </RegistrationField>

      {usesMarketplaceCategories(form.identity.businessKind) ? (
        <CategorySelector
          categories={categories}
          selected={form.identity.categories}
          otherValue={form.identity.otherCategory}
          error={errors.categories}
          otherError={errors.otherCategory}
          onToggle={toggleCategory}
          onOtherChange={updateOtherCategory}
          onOtherAdd={addOtherCategory}
        />
      ) : null}

      <RegistrationField label={t("urmall.biz.reg.shortDescription")} error={errors.description}>
        <textarea
          value={form.identity.description}
          onChange={(event) => updateSection("identity", { description: event.target.value })}
          placeholder={t(`registrationExamples.urmall.description.${urmallExampleKind(form.identity.businessKind)}`)}
          rows={4}
          className="w-full rounded-lg border border-gray-300 px-3 py-3 text-sm font-medium outline-none transition focus:border-blue-500"
        />
      </RegistrationField>

      <div className="grid gap-4 sm:grid-cols-2">
        <RegistrationField label={t("urmall.biz.reg.logoUpload")}>
          {logoSrc ? <Photo src={logoSrc} alt="" className="mb-2 h-20 w-20 rounded-xl border border-gray-200 object-cover" /> : null}
          <RegistrationInput
            type="file"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0] || null;
              updateSection("identity", { logoFile: file, logoName: file?.name || "" });
            }}
          />
        </RegistrationField>
        <RegistrationField label={t("urmall.biz.reg.bannerOptional")}>
          {bannerSrc ? <Photo src={bannerSrc} alt="" className="mb-2 h-20 w-full rounded-xl border border-gray-200 object-cover" /> : null}
          <RegistrationInput
            type="file"
            accept="image/*"
            onChange={(event) => {
              const file = event.target.files?.[0] || null;
              updateSection("identity", { bannerFile: file, bannerName: file?.name || "" });
            }}
          />
        </RegistrationField>
      </div>
    </div>
  );
}
