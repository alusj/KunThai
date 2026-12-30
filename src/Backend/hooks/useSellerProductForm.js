import { useEffect, useMemo, useState } from "react";
import { inlineErrorMessage, shortErrorToast } from "../services/friendlyErrorService";
import { beginListingUpload } from "../services/marketplace/listingUploadActivity";

import {
  INITIAL_PRODUCT_FORM,
  fetchProductFormOptions,
  startProductCover,
  startProductPhoto,
  startProductVideo,
  submitSellerProduct,
  updateSellerProductListing,
} from "../services/marketplace/sellerProductService";
import { useEarlyUploads } from "./useEarlyUploads";
import { haptics, sounds } from "../services/feedbackService";
import { showToast } from "../services/toastService";
import {
  MINIMUM_VISIBILITY_CREDITS,
  normalizeVisibilityCreditSpend,
} from "../services/visibilityCreditService";
import { regionSelectionIds } from "../services/regions/regionModel";
import { checkPromotionTargeting, normalizeCountrySelection, promotionTargetingMessage } from "../services/regions/promotionTargeting";
import { uiText } from "../../i18n/index.js";
import {
  clearProductDraft,
  productDraftHasContent,
  readProductDraft,
  restoreDraftMedia,
  writeProductDraft,
} from "../services/marketplace/productDraftService";
import { productHasLivePromotion } from "../services/marketplace/productPromotionState";

function buildProductForm(product, options) {
  if (!product) {
    return {
      ...INITIAL_PRODUCT_FORM,
      basics: {
        ...INITIAL_PRODUCT_FORM.basics,
        category: options.categories[0] || "",
      },
      details: {
        ...INITIAL_PRODUCT_FORM.details,
        ...(options.vendorDefaults || {}),
      },
      pricing: {
        ...INITIAL_PRODUCT_FORM.pricing,
        allowNegotiation: Boolean(options.vendorQuotationEnabled),
      },
      delivery: {
        ...INITIAL_PRODUCT_FORM.delivery,
        deliveryAvailable: options.deliveryAvailable,
        pickupAvailable: options.pickupAvailable,
        location: options.defaultLocation,
      },
    };
  }

  return {
    basics: {
      name: product.name || "",
      category: product.category || options.categories[0] || "",
      description: product.description || "",
      condition: product.condition || "new",
      brand: product.brand || "",
      model: product.model || "",
    },
    details: {
      ...INITIAL_PRODUCT_FORM.details,
      ...(product.details || {}),
      tierPricing: product.tierPricing || product.details?.tierPricing || [],
      sellingUnit: product.details?.sellingUnit || options.vendorDefaults?.sellingUnit || "",
      minimumOrderQuantity: String(product.details?.minimumOrderQuantity || options.vendorDefaults?.minimumOrderQuantity || ""),
      leadTimeDays: String(product.details?.leadTimeDays ?? options.vendorDefaults?.leadTimeDays ?? ""),
    },
    media: {
      coverImageFile: null,
      coverImageName: product.mainImageUrl ? "Current cover image" : "",
      coverImageUrl: product.mainImageUrl || "",
      extraImageFiles: [],
      extraImageUrls: product.imageUrls || [],
      videoFile: null,
      videoName: product.videoUrl ? "Current product video" : "",
      videoUrl: product.videoUrl || "",
    },
    pricing: {
      price: product.price === undefined ? "" : String(product.price),
      discountPrice: product.discountPrice ? String(product.discountPrice) : "",
      stock: product.stock === undefined ? "" : String(product.stock),
      sku: product.sku || "",
      lowStockAlert: product.lowStockAlert === undefined ? "3" : String(product.lowStockAlert),
      allowNegotiation: Boolean(product.allowNegotiation),
      // Only a boost that is still running preselects "Promote"; the stored
      // flag stays true after a boost ends.
      publishStatus: productHasLivePromotion(product) ? "promoted" : product.status || "active",
      promotionCreditPackage: product.promotionCreditPackage || "small",
      promotionCredits: String(product.promotionCredits || MINIMUM_VISIBILITY_CREDITS),
      promotionAudience: product.promotionAudience || "countrywide",
      promotionRegionMode: "country",
      promotionRegions: [],
      promotionCountries: [],
    },
    delivery: {
      deliveryAvailable: product.deliveryAvailable ?? options.deliveryAvailable,
      pickupAvailable: product.pickupAvailable ?? options.pickupAvailable,
      deliveryTime: product.deliveryTime || "",
      location: product.location || options.defaultLocation,
    },
  };
}

// confirmPublish (optional): asked after the checks pass and before a new
// product is saved (the UrMall caution card); a false answer keeps the form open.
export function useSellerProductForm({ onComplete, mode = "create", product = null, uploadTitle = "", confirmPublish = null } = {}) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(INITIAL_PRODUCT_FORM);
  const [options, setOptions] = useState({ categories: [], defaultLocation: "", businessKind: "retail", vendorDefaults: null, vendorQuotationEnabled: false });
  const [errors, setErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [warnings, setWarnings] = useState({});
  const [draftRestored, setDraftRestored] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let active = true;
    fetchProductFormOptions().then((nextOptions) => {
      if (!active) return;
      setOptions(nextOptions);
      const baseForm = buildProductForm(product, nextOptions);

      // Create flow: if a saved draft exists (app killed / network dropped
      // mid-listing), bring the seller back to their typed details.
      if (mode !== "edit" && !product) {
        const draft = readProductDraft();
        if (productDraftHasContent(draft)) {
          setForm({
            ...baseForm,
            basics: { ...baseForm.basics, ...(draft.basics || {}) },
            details: { ...baseForm.details, ...(draft.details || {}) },
            pricing: { ...baseForm.pricing, ...(draft.pricing || {}) },
            delivery: { ...baseForm.delivery, ...(draft.delivery || {}) },
            // Picked files cannot survive a reload: only uploaded (URL) media
            // is restored, so the form asks for the cover/video again.
            media: restoreDraftMedia(baseForm.media, draft.mediaMeta),
          });
          setStep(Math.min(Math.max(Number(draft.step || 0), 0), 5));
          setDraftRestored(true);
        } else {
          setForm(baseForm);
        }
      } else {
        setForm(baseForm);
      }
      setHydrated(true);
    });

    return () => {
      active = false;
    };
  }, [product, mode]);

  // The photos and video go up while the seller fills in the rest, so
  // Publish has little left to wait for.
  const { coverImageFile, extraImageFiles, videoFile, videoTrimStart, videoTrimEnd } = form.media;
  useEarlyUploads([
    [coverImageFile, startProductCover],
    ...(extraImageFiles || []).map((file) => [file, startProductPhoto]),
    [videoFile, (file) => startProductVideo(file, videoTrimStart, videoTrimEnd), `${videoTrimStart ?? ""}-${videoTrimEnd ?? ""}`],
  ]);

  // Auto-save the create-flow draft as the seller fills it in.
  useEffect(() => {
    if (!hydrated || mode === "edit" || product) return;
    writeProductDraft(form, step);
  }, [form, step, hydrated, mode, product]);

  const preview = useMemo(
    () => ({
      name: form.basics.name || "Product name",
      category: form.basics.category || "Category",
      description: form.basics.description || "Product description preview.",
      price: form.pricing.price || "0",
      details: form.details,
      coverName: form.media.coverImageName || (form.media.coverImageUrl ? "Current cover image" : ""),
      status: form.pricing.publishStatus,
    }),
    [form],
  );

  function updateSection(section, patch) {
    setForm((current) => ({
      ...current,
      [section]: {
        ...current[section],
        ...patch,
      },
    }));
  }

  function validateStep(nextStep = step) {
    const nextErrors = {};

    if (nextStep === 0) {
      if (!form.basics.name.trim()) nextErrors.name = "Product name is required.";
      if (!form.basics.category) nextErrors.category = "Choose a product category.";
      if (!form.basics.description.trim()) nextErrors.description = "Description is required.";
    }

    if (nextStep === 1 && options.businessKind === "vendor") {
      if (!String(form.details.sellingUnit || "").trim()) nextErrors.sellingUnit = "Choose how this product is sold.";
      const minimumOrderQuantity = Number(form.details.minimumOrderQuantity);
      const leadTimeDays = Number(form.details.leadTimeDays);
      if (!Number.isFinite(minimumOrderQuantity) || minimumOrderQuantity < 1) nextErrors.minimumOrderQuantity = "Minimum order quantity must be at least 1.";
      if (!Number.isFinite(leadTimeDays) || leadTimeDays < 0) nextErrors.leadTimeDays = "Lead time cannot be negative.";
    }

    if (nextStep === 2 && !form.media.coverImageFile && !form.media.coverImageUrl) {
      nextErrors.coverImage = "Cover image is required.";
    }

    if (nextStep === 3) {
      if (!form.pricing.price || Number(form.pricing.price) <= 0) nextErrors.price = "Enter a valid price.";
      if (form.pricing.discountPrice && Number(form.pricing.discountPrice) >= Number(form.pricing.price)) {
        nextErrors.discountPrice = "Discount price must be lower than price.";
      }
      if (form.pricing.stock === "" || Number(form.pricing.stock) < 0) nextErrors.stock = "Enter stock quantity.";
      if (
        options.businessKind === "vendor"
        && Number(form.pricing.stock) < Number(form.details.minimumOrderQuantity || 1)
      ) {
        nextErrors.stock = "Stock must cover at least one minimum vendor order.";
      }
      if (form.pricing.publishStatus === "promoted") {
        const promotionCredits = normalizeVisibilityCreditSpend(form.pricing.promotionCredits, MINIMUM_VISIBILITY_CREDITS);
        if (promotionCredits < MINIMUM_VISIBILITY_CREDITS) {
          nextErrors.promotionCredits = `Choose at least ${MINIMUM_VISIBILITY_CREDITS} Visibility Credits.`;
        }
        if (form.pricing.promotionRegionMode === "regions" && !regionSelectionIds(form.pricing.promotionRegions).length) {
          nextErrors.promotionRegions = "Choose at least one state or district, or show it in the whole country.";
        } else {
          const targeting = checkPromotionTargeting({
            credits: promotionCredits,
            areas: form.pricing.promotionRegionMode === "regions" ? regionSelectionIds(form.pricing.promotionRegions).length : 0,
            countries: form.pricing.promotionRegionMode === "countries" ? Math.max(1, normalizeCountrySelection(form.pricing.promotionCountries).length) : 1,
          });
          if (!targeting.ok) nextErrors.promotionRegions = promotionTargetingMessage(targeting, uiText);
        }
      }
    }

    if (nextStep === 4 && !form.delivery.deliveryAvailable && !form.delivery.pickupAvailable) {
      nextErrors.fulfillment = "Enable delivery, pickup, or both.";
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  function next() {
    if (validateStep(step)) setStep((current) => Math.min(current + 1, 4));
  }

  function back() {
    setStep((current) => Math.max(current - 1, 0));
  }

  async function submit() {
    if (!validateStep(0) || !validateStep(1) || !validateStep(2) || !validateStep(3) || !validateStep(4)) return;
    if (mode !== "edit" && confirmPublish && !(await confirmPublish())) return;
    setErrors((current) => ({ ...current, submit: "" }));
    setWarnings({});
    setSaveStatus("prepare");
    setSubmitting(true);
    // Reports the adding steps outside this screen too, so "Hide progress"
    // can close the form while the product finishes (listingUploadActivity).
    const tracker = beginListingUpload(uploadTitle);
    const reportStage = (stage) => {
      setSaveStatus(stage);
      tracker.stage(stage);
    };
    try {
      const savedProduct =
        mode === "edit"
          ? await updateSellerProductListing(product, form, reportStage)
          : await submitSellerProduct(form, reportStage);
      if (savedProduct.videoWarning) {
        setWarnings({ video: savedProduct.videoWarning });
      }
      // The listing saved but the Sponsored boost could not start. Surface the
      // exact, traceable reason as a persistent toast so it survives the form
      // closing and the seller knows the product is saved but not promoted.
      if (savedProduct.promotionWarning) {
        showToast(shortErrorToast(savedProduct.promotionWarning, "Saved but not boosted"), "danger", {
          title: "Boost didn't start",
          duration: 9000,
        });
      }
      setSaveStatus("");
      clearProductDraft();
      setDraftRestored(false);
      showToast(product ? "Product updated." : "Product has been added", "success");
      haptics.success("marketplace");
      sounds.success("marketplace");
      // Hidden: the seller has moved on, so the form's "back to the store"
      // step is skipped and the pill says it was added.
      const hidden = tracker.isHidden();
      tracker.done();
      if (!hidden) onComplete?.(savedProduct);
    } catch (error) {
      tracker.fail(inlineErrorMessage(error, ""));
      setErrors((current) => ({
        ...current,
        submit: inlineErrorMessage(error, "Unable to save product. Please try again."),
      }));
      setSaveStatus("");
    } finally {
      setSubmitting(false);
    }
  }

  function discardDraft() {
    clearProductDraft();
    setDraftRestored(false);
    setStep(0);
    setForm(buildProductForm(null, options));
  }

  return {
    step,
    form,
    options,
    errors,
    warnings,
    preview,
    submitting,
    saveStatus,
    draftRestored,
    updateSection,
    next,
    back,
    submit,
    discardDraft,
  };
}
