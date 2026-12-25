// What the ... button on a buyer's request opens, and the request's photo in
// full. One of each per list, however many requests it shows.
import { createElement, useState } from "react";
import { CircleSlash, Copy, Image as ImageIcon, PackageX, Trash2 } from "lucide-react";

import { showToast } from "../../../Backend/services/toastService";
import { useI18n } from "../../../i18n";
import MediaGalleryViewer from "../../shared/MediaGalleryViewer";
import { PeopleSheet } from "../people/peopleUi";

const TITLE_ID = "seller-product-request-options";

function Option({ icon, label, hint = "", danger = false, onClick }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="kt-pressable flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-gray-50 rtl:text-right"
      >
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${danger ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-700"}`}>
          {createElement(icon, { size: 19, "aria-hidden": true })}
        </span>
        <span className="min-w-0">
          <span className={`block text-sm font-black ${danger ? "text-red-600" : "text-gray-950"}`}>{label}</span>
          {hint ? <span className="mt-0.5 block text-xs font-semibold leading-4 text-gray-500">{hint}</span> : null}
        </span>
      </button>
    </li>
  );
}

/** Around the list: children({ openMenu(item), openPhoto(item) }). */
export default function SellerProductRequestActions({ answer, remove, children }) {
  const { t } = useI18n();
  // The request stays while the sheet slides away, so its name doesn't blank.
  const [menuItem, setMenuItem] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [photoItem, setPhotoItem] = useState(null);

  function openMenu(item) {
    setMenuItem(item);
    setMenuOpen(true);
  }

  function choose(run) {
    setMenuOpen(false);
    run(menuItem);
  }

  async function copyNumber(item) {
    try {
      await navigator.clipboard.writeText(item.phone);
      showToast(t("productRequests.numberCopied"), "success");
    } catch {
      showToast(t("productRequests.toastFailed"), "danger");
    }
  }

  const has = menuItem?.answer === "have";
  return (
    <>
      {children({ openMenu, openPhoto: setPhotoItem })}
      <PeopleSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        labelledBy={TITLE_ID}
        eyebrow={menuItem?.category || ""}
        title={menuItem?.productName || ""}
      >
        <ul className="mt-3 space-y-0.5">
          {has ? null : (
            <Option icon={CircleSlash} label={t("productRequests.iDontHaveIt")} hint={t("productRequests.dontHaveHint")} onClick={() => choose((item) => answer(item, "dont_have"))} />
          )}
          {has && menuItem.phone ? (
            <Option icon={Copy} label={t("productRequests.copyNumber")} onClick={() => choose(copyNumber)} />
          ) : null}
          {menuItem?.photoUrl ? (
            <Option icon={ImageIcon} label={t("productRequests.viewPhoto")} onClick={() => choose(setPhotoItem)} />
          ) : null}
          {has ? (
            <Option icon={PackageX} label={t("productRequests.noLongerHave")} hint={t("productRequests.noLongerHint")} onClick={() => choose((item) => remove(item, { unavailable: true }))} />
          ) : null}
          <Option
            danger
            icon={Trash2}
            label={t("productRequests.removeCard")}
            hint={t(has ? "productRequests.removeAnsweredHint" : "productRequests.removeHint")}
            onClick={() => choose((item) => remove(item))}
          />
        </ul>
      </PeopleSheet>
      <MediaGalleryViewer
        activeIndex={photoItem ? 0 : -1}
        images={photoItem ? [{ url: photoItem.photoUrl, label: photoItem.productName }] : []}
        onClose={() => setPhotoItem(null)}
        backKey="seller-product-request-photo"
        labels={{ aria: photoItem?.productName || "", close: t("urride.fleetProfile.closeMedia") }}
      />
    </>
  );
}
