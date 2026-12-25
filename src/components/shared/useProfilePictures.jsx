import { useEffect, useRef, useState } from "react";
import { Camera, LoaderCircle } from "lucide-react";

import { currentPhotoUrl, noteReplacedPhoto, resizedImageUrl } from "../../Backend/lib/imageProxy";
import { shortErrorToast } from "../../Backend/services/friendlyErrorService";
import { showToast } from "../../Backend/services/toastService";
import { t, useI18n } from "../../i18n/index.js";
import MediaGalleryViewer from "./MediaGalleryViewer";
import { isPicture, isPictureFile, shownPicture } from "./profilePicturesModel";

// The words for each picture: a shop or company has a logo, a driver a photo.
const WORDS = {
  photo: { name: "photo", change: "changePhoto", add: "addPhoto" },
  logo: { name: "logo", change: "changeLogo", add: "addLogo" },
  cover: { name: "cover", change: "changeCover", add: "addCover" },
};

// A profile's picture and cover, as on the Explore profile: anyone taps one to
// see it full screen, and its owner changes it from there. The new picture is
// on screen the moment it is picked and is saved at once; if that fails, the
// old one comes back.
//
//   subject    the shop, company or driver these pictures belong to
//   main       "logo" (shops, companies) or "photo" (drivers)
//   onSave     (field, file) => the new address; field is "main" or "cover".
//              Only pass it for the owner: without it the pictures can only
//              be looked at.
//   canChange  { main, cover }: which of them can be changed (both).
//
// Draw them with ProfileCover and ProfilePicture, and put `viewer` anywhere.
export default function useProfilePictures({
  subject = "",
  name = "",
  main = "logo",
  mainUrl = "",
  coverUrl = "",
  onSave = null,
  canChange = null,
  backKey = "kt-profile-pictures",
}) {
  useI18n();
  const [openField, setOpenField] = useState("");
  const [savingField, setSavingField] = useState("");
  const [picked, setPicked] = useState({});
  const inputRef = useRef(null);
  const pickFieldRef = useRef("main");
  const addressesRef = useRef([]);

  // The picked files' addresses live as long as the screen that shows them.
  useEffect(() => {
    const addresses = addressesRef.current;
    return () => addresses.forEach((address) => URL.revokeObjectURL(address));
  }, []);

  const saved = { main: mainUrl || "", cover: coverUrl || "" };
  const urls = {
    main: shownPicture(saved.main, picked.main, subject),
    cover: shownPicture(saved.cover, picked.cover, subject),
  };
  const words = { main: WORDS[main] || WORDS.logo, cover: WORDS.cover };
  const changeable = (field) => Boolean(onSave) && canChange?.[field] !== false;

  function choose(field) {
    if (savingField || !changeable(field)) return;
    pickFieldRef.current = field;
    inputRef.current?.click();
  }

  async function save(field, file) {
    if (!isPictureFile(file)) {
      showToast(t("profilePictures.notPicture"), "warning");
      return;
    }
    const before = picked[field];
    const old = saved[field];
    const url = URL.createObjectURL(file);
    addressesRef.current.push(url);
    const entry = { subject, was: old, saved: "", url };
    setPicked((current) => ({ ...current, [field]: entry }));
    setSavingField(field);
    try {
      const next = await onSave(field, file);
      noteReplacedPhoto(old, next);
      if (before?.saved) noteReplacedPhoto(before.saved, next);
      setPicked((current) => (current[field] === entry ? { ...current, [field]: { ...entry, saved: next || "" } } : current));
      showToast(field === "cover" ? t("profilePictures.coverSaved") : main === "photo" ? t("profilePictures.photoSaved") : t("profilePictures.logoSaved"), "success");
    } catch (error) {
      setPicked((current) => (current[field] === entry ? { ...current, [field]: before } : current));
      showToast(shortErrorToast(error, t("profilePictures.notSaved")), "danger");
    } finally {
      setSavingField("");
    }
  }

  function open(field) {
    if (isPicture(urls[field])) setOpenField(field);
    else choose(field);
  }

  const shown = openField && isPicture(urls[openField]) ? urls[openField] : "";
  const viewer = (
    <>
      {onSave ? (
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) save(pickFieldRef.current, file);
          }}
        />
      ) : null}
      <MediaGalleryViewer
        activeIndex={shown ? 0 : -1}
        images={shown ? [{
          url: currentPhotoUrl(shown),
          // The cover on the profile is the full picture, already loaded.
          previewUrl: openField === "cover" ? resizedImageUrl(shown, { width: 900 }) : "",
          label: name,
        }] : []}
        labels={{ aria: openField ? t(`profilePictures.${words[openField].name}`) : "" }}
        onClose={() => setOpenField("")}
        backKey={`${backKey}-${openField}`}
        context="viewer"
        action={!openField || !changeable(openField) ? null : savingField ? {
          icon: <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />,
          label: t("profilePictures.saving"),
        } : {
          icon: <Camera size={16} aria-hidden="true" />,
          label: t(`profilePictures.${words[openField].change}`),
          onClick: () => choose(openField),
        }}
      />
    </>
  );

  return {
    urls,
    savingField,
    // Tapping does something: there is a picture to see, or one to add.
    canOpen: (field) => isPicture(urls[field]) || changeable(field),
    // No picture yet, and this person can add one.
    canAdd: (field) => !isPicture(urls[field]) && changeable(field),
    label: (field) => t(`profilePictures.${isPicture(urls[field]) ? words[field].name : words[field].add}`),
    open,
    viewer,
  };
}
