import ProductFormField from "./ProductFormField";
import ProductFormInput from "./ProductFormInput";
import { useI18n, t } from "../../../../../i18n";
import { Sparkles } from "lucide-react";

import AiAssistButton from "../../../../ai/AiAssistButton";
import { appendKeywordsToDescription, listingDraftFacts } from "../../../../../Backend/services/ai/sellerAiModels";
import { kaiTextStillUsed, recordKaiInsert } from "../../../../../Backend/services/ai/kaiLabel";

const CONDITION_KEYS = { new: "condNew", used: "condUsed", refurbished: "condRefurbished" };
const CONDITIONS = ["new", "used", "refurbished"];

export default function ProductBasicsStep({ productForm }) {
  useI18n();
  const { form, options, errors, updateSection } = productForm;

  // KAI fills these fields only when the seller chooses a suggestion;
  // nothing is saved or published until they finish the form themselves.
  // basics.kaiInserts remembers KAI's text (kept with the draft); the product
  // carries the KAI label if enough of it is still there when it is saved.
  function applyAiResult(value, meta = {}) {
    if (meta.task === "urmall.listing_title") {
      const name = String(value || "").slice(0, 120);
      updateSection("basics", { name, kaiInserts: recordKaiInsert(form.basics.kaiInserts, "name", name) });
    } else if (meta.kind === "category") {
      if (options.categories.includes(value)) updateSection("basics", { category: value });
    } else if (meta.kind === "keywords") {
      updateSection("basics", { description: appendKeywordsToDescription(form.basics.description, value, t("ai.seller.keywordsLabel")) });
    } else {
      const description = String(value || "");
      updateSection("basics", { description, kaiInserts: recordKaiInsert(form.basics.kaiInserts, "description", description) });
    }
  }
  const kaiLabelled = kaiTextStillUsed({ name: form.basics.name, description: form.basics.description }, form.basics.kaiInserts);

  function buildAiRequest() {
    const listing = listingDraftFacts(form);
    const categories = options.categories;
    return {
      surface: "urmall",
      screen: "seller product form",
      title: t("ai.seller.formTitle"),
      sourceLabel: t("urmall.biz.pform.shortDesc"),
      text: form.basics.description,
      hidePrompts: true,
      actions: [
        "urmall.listing_description",
        "urmall.listing_title",
        "urmall.listing_category",
        "urmall.listing_keywords",
        "urmall.listing_quality",
        "text.improve",
        "text.translate",
      ],
      buildInput: (task) => (task === "urmall.listing_category" ? { listing, categories } : { listing }),
      onInsert: applyAiResult,
    };
  }

  return (
    <div className="space-y-5">
      <ProductFormField label={t("urmall.biz.pform.productName")} error={errors.name}>
        <ProductFormInput
          value={form.basics.name}
          onChange={(event) => updateSection("basics", { name: event.target.value })}
          placeholder={t("urmall.biz.pform.productNamePlaceholder")}
        />
      </ProductFormField>

      <ProductFormField label={t("urmall.biz.cat.category")} error={errors.category}>
        <select
          value={form.basics.category}
          onChange={(event) => updateSection("basics", { category: event.target.value })}
          className="h-11 w-full rounded-lg border border-gray-300 px-3 text-sm font-medium outline-none focus:border-blue-500"
        >
          {options.categories.map((category) => (
            <option key={category} value={category}>{category}</option>
          ))}
        </select>
      </ProductFormField>

      <div className="-mb-3 flex justify-end">
        <AiAssistButton getRequest={buildAiRequest} label={t("ai.seller.writeWithAi")} />
      </div>
      {kaiLabelled ? (
        <p data-kai-will-label className="-mb-2 flex items-center justify-end gap-1.5 text-xs font-bold text-indigo-700">
          <Sparkles size={13} aria-hidden="true" />
          {t("kaiLabel.willShowListing")}
        </p>
      ) : null}
      <ProductFormField label={t("urmall.biz.pform.shortDesc")} error={errors.description}>
        <textarea
          value={form.basics.description}
          onChange={(event) => updateSection("basics", { description: event.target.value })}
          rows={4}
          placeholder={t("urmall.biz.pform.descPlaceholder")}
          className="w-full rounded-lg border border-gray-300 px-3 py-3 text-sm font-medium outline-none focus:border-blue-500"
        />
      </ProductFormField>

      <div>
        <ProductFormField label={t("urmall.biz.cat.specCondition")}>
          <select
            value={form.basics.condition}
            onChange={(event) => updateSection("basics", { condition: event.target.value })}
            className="h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium capitalize outline-none focus:border-blue-500"
          >
            {CONDITIONS.map((condition) => (
              <option key={condition} value={condition}>
                {t(`urmall.biz.pform.${CONDITION_KEYS[condition]}`)}
              </option>
            ))}
          </select>
        </ProductFormField>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <ProductFormField label={t("urmall.biz.pform.brandOptional")}>
          <ProductFormInput
            value={form.basics.brand}
            onChange={(event) => updateSection("basics", { brand: event.target.value })}
            placeholder={t("urmall.biz.pform.brandPlaceholder")}
          />
        </ProductFormField>
        <ProductFormField label={t("urmall.biz.pform.modelOptional")}>
          <ProductFormInput
            value={form.basics.model}
            onChange={(event) => updateSection("basics", { model: event.target.value })}
            placeholder={t("urmall.biz.pform.modelPlaceholder")}
          />
        </ProductFormField>
      </div>
    </div>
  );
}
