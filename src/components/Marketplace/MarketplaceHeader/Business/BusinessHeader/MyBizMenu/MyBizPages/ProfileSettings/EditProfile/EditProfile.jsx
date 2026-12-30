import { Camera, Mail, Phone, Save, Store, Upload, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

import {
  readRegisteredBusiness,
  startBusinessBanner,
  startBusinessLogo,
  updateRegisteredBusinessProfile,
} from "../../../../../../../../../Backend/services/marketplace/sellerRegistrationService";
import { useI18n, t } from "../../../../../../../../../i18n";
import SellerMenuPageHeader from "../../SellerMenuPageHeader";
import { resizedImageUrl } from "../../../../../../../../../Backend/lib/imageProxy";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../../../../../i18n/index.js";
import { inlineErrorMessage } from "../../../../../../../../../Backend/services/friendlyErrorService";
import { verificationStatusLabel } from "../../../../../../../../../Backend/services/marketplace/verificationStatusLabel";
import { validateContactFields, whatsappToSave } from "../../settingsContact";
import { useEarlyUploads } from "../../../../../../../../../Backend/hooks/useEarlyUploads";
import { usePickedPhoto } from "../../../../../../../../../Backend/hooks/usePickedPhoto";
import usePhoneInUse from "../../../../../../../../../Backend/hooks/usePhoneInUse";
import Photo from "../../../../../../../../shared/Photo";

const inputClass =
  "mt-2 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-950 outline-none transition focus:border-gray-950 focus:ring-4 focus:ring-gray-950/10";
const labelClass = "text-xs font-black uppercase tracking-[0.16em] text-gray-500";

function ProfileField({ label, children }) {
  useUiLocale();
  return (
    <label className="block">
      <span className={labelClass}>{translateUi(label)}</span>
      {children}
    </label>
  );
}

function buildForm(business) {
  return {
    businessName: business?.identity?.businessName || "",
    description: business?.identity?.description || "",
    phone: business?.location?.phone || "",
    whatsappEnabled: Boolean(business?.location?.whatsappEnabled),
    whatsapp: business?.location?.whatsapp || "",
    email: business?.location?.email || "",
    website: business?.location?.website || "",
    logoFile: null,
    bannerFile: null,
  };
}

export default function EditProfile({ onBack }) {
  useI18n();
  const [business, setBusiness] = useState(null);
  const [form, setForm] = useState(buildForm(null));
  // The business's saved number is not re-checked; a changed one is.
  const phoneOwnership = usePhoneInUse(form.phone, business?.location?.countryIso || business?.location?.country, { initialPhone: business?.location?.phone || "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const pickedLogo = usePickedPhoto(form.logoFile);
  const pickedBanner = usePickedPhoto(form.bannerFile);
  // Sent as soon as they are picked, so Save has little left to wait for.
  useEarlyUploads([[form.logoFile, startBusinessLogo], [form.bannerFile, startBusinessBanner]]);
  const logoSrc = pickedLogo || resizedImageUrl(business?.identity?.logoUrl || "", { width: 288, quality: 70 });
  const bannerSrc = pickedBanner || resizedImageUrl(business?.identity?.bannerUrl || "", { width: 900, quality: 70 });

  useEffect(() => {
    let mounted = true;

    readRegisteredBusiness()
      .then((nextBusiness) => {
        if (!mounted) return;
        setBusiness(nextBusiness);
        setForm(buildForm(nextBusiness));
      })
      .catch((nextError) => {
        if (mounted) setError(inlineErrorMessage(nextError, t("urmall.seller.loadProfileFailed")));
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  function updateField(field, value) {
    setStatus("");
    setError("");
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function saveProfile(event) {
    event.preventDefault();

    if (phoneOwnership.blockingMessage) {
      setError(phoneOwnership.blockingMessage);
      return;
    }

    if (!form.businessName.trim()) {
      setError(t("urmall.biz.profile.nameRequired"));
      return;
    }

    if (!form.phone.trim()) {
      setError(t("urmall.biz.profile.phoneEmailRequired"));
      return;
    }

    // Email is optional; when given it must look like one.
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError(t("auth.errInvalidEmail"));
      return;
    }

    // Numbers are checked against the business's saved country (edited in
    // Store settings); WhatsApp must be a number or a wa.me link.
    const businessCountry = business?.location?.country || business?.location?.countryIso;
    const contactError = validateContactFields({
      country: businessCountry,
      phone: form.phone,
      whatsapp: form.whatsapp,
      editsCountry: false,
    });
    if (contactError) {
      setError(contactError);
      return;
    }

    setSaving(true);
    setError("");
    setStatus("");
    try {
      const updated = await updateRegisteredBusinessProfile({
        identity: {
          businessName: form.businessName,
          description: form.description,
          logoFile: form.logoFile,
          bannerFile: form.bannerFile,
        },
        location: {
          phone: form.phone,
          whatsappEnabled: form.whatsappEnabled,
          whatsapp: whatsappToSave(form.whatsapp, businessCountry),
          email: form.email,
          website: form.website,
        },
      });
      setBusiness(updated);
      setForm(buildForm(updated));
      setStatus(t("urmall.biz.profile.updated"));
    } catch (nextError) {
      setError(inlineErrorMessage(nextError, t("urmall.biz.profile.updateFailed")));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <SellerMenuPageHeader title={t("urmall.biz.profile.editTitle")} eyebrow={t("urmall.biz.profile.sellerProfile")} onBack={onBack} />
      <div className="w-full px-4 py-5 sm:px-6 lg:px-8">
        {loading ? (
        <div className="rounded-2xl border border-gray-200 bg-white p-5 text-sm font-bold text-gray-500">
          {t("urmall.biz.profile.loading")}
        </div>
      ) : (
        <form onSubmit={saveProfile} className="space-y-5">
          <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
            <div className="relative h-28 bg-gradient-to-br from-gray-900 via-gray-800 to-emerald-900 sm:h-40">
              {bannerSrc ? <Photo src={bannerSrc} alt="" className="h-full w-full object-cover" /> : null}
            </div>

            <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[220px_1fr]">
              <div className="relative z-10 -mt-16 sm:-mt-20">
                <div className="flex h-28 w-28 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-gray-100 text-2xl font-black text-gray-700 shadow-md sm:h-36 sm:w-36">
                  {logoSrc ? (
                    <Photo src={logoSrc} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Store size={32} />
                  )}
                </div>
                <p className="mt-3 text-sm font-black text-gray-950">
                  {business?.identity?.businessName || t("urmall.biz.profile.sellerProfileFallback")}
                </p>
                <p className="text-xs font-semibold text-gray-500">
                  {t("urmall.biz.profile.verificationSuffix", { status: verificationStatusLabel(business?.verificationStatus) })}
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <ProfileField label={t("urmall.biz.profile.logo")}>
                  <label className="mt-2 flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-4 text-center transition hover:border-gray-950">
                    <Camera size={20} className="text-gray-700" />
                    <span className="mt-2 text-sm font-black text-gray-950">
                      {form.logoFile?.name || t("urmall.biz.profile.uploadLogo")}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(event) => updateField("logoFile", event.target.files?.[0] || null)}
                    />
                  </label>
                </ProfileField>

                <ProfileField label={t("urmall.biz.profile.banner")}>
                  <label className="mt-2 flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-4 text-center transition hover:border-gray-950">
                    <Upload size={20} className="text-gray-700" />
                    <span className="mt-2 text-sm font-black text-gray-950">
                      {form.bannerFile?.name || t("urmall.biz.profile.uploadBanner")}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(event) => updateField("bannerFile", event.target.files?.[0] || null)}
                    />
                  </label>
                </ProfileField>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
            <div className="mb-5 flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gray-950 text-white">
                <UserRound size={19} />
              </span>
              <div>
                <h2 className="text-lg font-black text-gray-950">{t("urmall.biz.profile.publicSellerDetails")}</h2>
                <p className="text-sm font-semibold text-gray-500">
                  {t("urmall.biz.profile.publicSellerHint")}
                </p>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <ProfileField label={t("urmall.biz.profile.businessName")}>
                <input
                  className={inputClass}
                  value={form.businessName}
                  onChange={(event) => updateField("businessName", event.target.value)}
                />
              </ProfileField>

              <ProfileField label={t("urmall.seller.email")}>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-4 top-1/2 mt-1 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    className={`${inputClass} pl-11`}
                    type="email"
                    value={form.email}
                    onChange={(event) => updateField("email", event.target.value)}
                  />
                </div>
              </ProfileField>

              <ProfileField label={t("urmall.detail.phoneNumber")}>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-4 top-1/2 mt-1 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    className={`${inputClass} pl-11`}
                    value={form.phone}
                    onChange={(event) => updateField("phone", event.target.value)}
                  />
                </div>
                {phoneOwnership.taken ? <p role="alert" className="mt-1 text-xs font-bold text-red-600">{phoneOwnership.message}</p> : null}
              </ProfileField>

              <ProfileField label={t("urmall.biz.settings.website")}>
                <input
                  className={inputClass}
                  value={form.website}
                  placeholder="https://"
                  onChange={(event) => updateField("website", event.target.value)}
                />
              </ProfileField>

              <ProfileField label={t("urmall.seller.whatsapp")}>
                <input
                  className={inputClass}
                  value={form.whatsapp}
                  onChange={(event) => updateField("whatsapp", event.target.value)}
                />
              </ProfileField>

              <label className="mt-7 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
                <span>
                  <span className="block text-sm font-black text-gray-950">{t("urmall.biz.profile.enableWhatsapp")}</span>
                  <span className="text-xs font-semibold text-gray-500">{t("urmall.biz.profile.enableWhatsappHint")}</span>
                </span>
                <input
                  type="checkbox"
                  checked={form.whatsappEnabled}
                  onChange={(event) => updateField("whatsappEnabled", event.target.checked)}
                  className="h-5 w-5 accent-gray-950"
                />
              </label>

              <div className="md:col-span-2">
                <ProfileField label={t("urmall.biz.profile.sellerDescription")}>
                  <textarea
                    className={`${inputClass} min-h-32 resize-y`}
                    value={form.description}
                    onChange={(event) => updateField("description", event.target.value)}
                  />
                </ProfileField>
              </div>
            </div>
          </section>

          {error ? (
            <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-700">
              {translateUi(error)}
            </p>
          ) : null}
          {status ? (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">
              {translateUi(status)}
            </p>
          ) : null}

          <div className="sticky bottom-3 z-10 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gray-950 px-5 py-3 text-sm font-black text-white shadow-lg shadow-gray-950/15 transition hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
            >
              <Save size={18} />
              {saving ? t("urmall.biz.saving") : t("urmall.biz.profile.saveProfile")}
            </button>
          </div>
        </form>
        )}
      </div>
    </>
  );
}
