import { useEffect, useRef, useState } from "react";

import { onlyNameEdited, unchangedFields } from "../../../../Backend/services/explore/nameChangeService";
import { SPACE_IDENTITY_TYPE, getProfileIdentity, updateExploreProfile, updateExploreSpace } from "../../../../Backend/services/exploreService";
import { shouldReplaceEditedProfile } from "../../../../Backend/services/explore/profilePostsModel";
import { copyProfileLink, profileShareTarget } from "./profileLinks";
import ShareProfileSheet from "../../../shared/share/ShareProfileSheet";
import { useNameChangeGate } from "./useNameChangeGate";
import { notifyNameSentForApproval, notifyProfileSaveError, notifyProfileUploadProblems } from "./profileSaveFeedback";
import { haptics } from "../../../../Backend/services/feedbackService";
import { showToast } from "../../../../Backend/services/toastService";
import { useI18n } from "../../../../i18n";
import ProfileEditForm from "./ProfileEditForm";
import ProfileHeaderCard from "./ProfileHeaderCard";
import { useProfilePhotoPreview } from "./useProfilePhotoPreview";
import { useEarlyUploads } from "../../../../Backend/hooks/useEarlyUploads";
import { startProfileImage } from "../../../../Backend/services/explore/mediaService";
import MyRegionCard from "../../../shared/regions/MyRegionCard";

export default function ProfileEditScreen({
  authProfile = null,
  currentUserId = "",
  onProfileUpdate,
  // A save that went through (its toast shown) leaves the edit screen.
  onSaved,
  profile,
}) {
  const { t } = useI18n();
  const [values, setValues] = useState(profile || {});
  const dirtyRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const displayedValues = useProfilePhotoPreview(values);
  // Sent as soon as they are picked, so Save has little left to wait for.
  useEarlyUploads([
    [values.avatarUrl, (file) => startProfileImage(file, "profile")],
    [values.coverUrl, (file) => startProfileImage(file, "profile-cover")],
  ]);
  const shareTarget = profileShareTarget(displayedValues);
  const fileInputRef = useRef(null);
  const coverInputRef = useRef(null);
  const profileIdentity = getProfileIdentity(values);
  const isSpace = profileIdentity.type === SPACE_IDENTITY_TYPE;
  const { confirmName, dialog: nameDialog } = useNameChangeGate(profile?.displayName);

  // The parent rebuilds `profile` on unrelated refreshes. Keep the person's
  // unsaved edits unless it is a different profile or a newer saved version.
  useEffect(() => {
    if (!dirtyRef.current) {
      setValues((current) => (shouldReplaceEditedProfile(current, profile) ? profile || {} : current));
    }
  }, [profile]);

  function updateField(field, value) {
    dirtyRef.current = true;
    setValues((current) => ({ ...current, [field]: value }));
    setFeedback("");
  }

  async function saveProfile() {
    let next = values;
    try {
      setSaving(true);
      const nameAnswer = isSpace ? { reason: "", proof: [] } : await confirmName(values.displayName, values.avatarUrl !== profile?.avatarUrl);
      if (!nameAnswer) {
        // The current name stays; any other edit is still saved.
        const kept = { ...values, displayName: profile?.displayName || "" };
        setValues(kept);
        if (onlyNameEdited(values, profile)) return;
        next = kept;
      }
      const updated = isSpace
        ? await updateExploreSpace(values.spaceId || profileIdentity.id, values)
        : await updateExploreProfile({
          ...authProfile,
          ...next,
          userId: currentUserId || values.userId || authProfile?.userId || "",
          unchanged: unchangedFields(next, profile),
          nameReason: nameAnswer?.reason || "",
          nameProof: nameAnswer?.proof || [],
        });
      dirtyRef.current = false;
      setValues(updated);
      onProfileUpdate?.(updated);
      const uploadProblem = notifyProfileUploadProblems(updated, { t }) || notifyNameSentForApproval(updated, { t });
      setFeedback(uploadProblem || (isSpace ? t("profile.spaceUpdated") : t("profile.profileUpdated")));
      haptics.light("explore");
      if (!uploadProblem) {
        showToast(isSpace ? "Space has been updated" : t("profile.profileUpdated"), "success");
        // Saved: on to the Profile dashboard, not left on the form.
        onSaved?.(updated);
      }
    } catch (error) {
      setFeedback(notifyProfileSaveError(error, { isSpace, t }));
    } finally {
      setSaving(false);
    }
  }

  // Share opens the same link + QR code sheet as UrMall and UrRide profiles.
  function handleShare() {
    if (!shareTarget.profileId) {
      showToast(t("exploreProfileFix.profileNotShared"), "danger");
      return;
    }
    setShareOpen(true);
  }

  async function handleCopyLink() {
    try {
      await copyProfileLink(values);
      showToast(t("exploreProfileFix.linkCopied"), "success");
    } catch {
      showToast(t("exploreProfileFix.linkNotCopied"), "danger");
    }
  }

  return (
    <div className="w-full space-y-4 px-4 py-4 sm:px-6 lg:px-8">
      {nameDialog}
      <ProfileHeaderCard
        editable
        editing
        coverInputRef={coverInputRef}
        feedback={feedback}
        fileInputRef={fileInputRef}
        followed={false}
        onAvatarChange={(file) => updateField("avatarUrl", file)}
        onCoverChange={(file) => updateField("coverUrl", file)}
        onCoverPreset={(preset) => updateField("coverUrl", `preset:${preset}`)}
        onEdit={saveProfile}
        onShare={handleShare}
        onCopyLink={handleCopyLink}
        saving={saving}
        stats={{
          feed: values?.stats?.feed || 0,
          swip: values?.stats?.swip || 0,
          followers: values?.stats?.followers || 0,
          following: values?.stats?.following || 0,
        }}
        values={displayedValues}
      />

      <ProfileEditForm values={values} onChange={updateField} />
      <ShareProfileSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        kind={shareTarget.kind}
        profileId={shareTarget.profileId}
        name={shareTarget.name}
        subtitle={shareTarget.subtitle}
        avatarUrl={shareTarget.avatarUrl}
      />

      {isSpace ? null : <MyRegionCard />}

      <div className="sticky bottom-0 z-10 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <button
          type="button"
          onClick={saveProfile}
          disabled={saving}
          className="h-12 w-full rounded-2xl bg-slate-950 text-sm font-black text-white shadow-sm disabled:bg-slate-300"
        >
          {saving ? t("profile.savingProfile") : t("profile.saveProfile")}
        </button>
      </div>
    </div>
  );
}
