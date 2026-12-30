import { useEffect, useState } from "react";
import { Clock3, LoaderCircle } from "lucide-react";

import { cancelNameChange, fetchMyNameChange, nameReasonReady, sendNameChangeReason } from "../../../../Backend/services/explore/nameChangeService";
import { sendNameChangeProof } from "../../../../Backend/services/explore/nameChangeProof";
import { shortErrorToast } from "../../../../Backend/services/friendlyErrorService";
import { showToast } from "../../../../Backend/services/toastService";
import { useI18n } from "../../../../i18n";
import NameProofField from "./NameProofField";
import NameReasonField from "./NameReasonField";

// The name waiting for an officer (or just declined), above the profile form.
export default function NameChangeNotice({ version = "" }) {
  const { t } = useI18n();
  const [change, setChange] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [proof, setProof] = useState([]);

  useEffect(() => {
    let alive = true;
    fetchMyNameChange().then((value) => { if (alive) setChange(value); }).catch(() => {});
    return () => { alive = false; };
  }, [version]);

  if (!change) return null;
  const pending = change.status === "pending";

  // Sent from an older app version, or the connection dropped after saving.
  const needsReason = pending && !change.userReason;
  // `proofCount` is missing until the server knows about proof.
  const proofCount = Number(change.proofCount || 0);
  const canAddProof = pending && change.proofCount === 0;

  async function sendReason() {
    setBusy(true);
    try {
      await sendNameChangeReason(reason);
      setChange((current) => ({ ...current, userReason: reason.trim() }));
    } catch (error) {
      showToast(shortErrorToast(error, t("nameChange.reasonFailed")), "danger");
    } finally {
      setBusy(false);
    }
  }

  async function sendProof() {
    setBusy(true);
    try {
      const proofSent = await sendNameChangeProof(proof);
      setProof([]);
      setChange((current) => ({ ...current, proofCount: proofSent }));
    } catch (error) {
      showToast(shortErrorToast(error, t("nameChange.proofFailed")), "danger");
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await cancelNameChange();
      setChange(null);
    } catch (error) {
      showToast(shortErrorToast(error, t("nameChange.cancelFailed")), "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="status" data-name-notice={change.status} className={`flex items-start gap-3 rounded-2xl p-3 sm:col-span-2 ${pending ? "bg-sky-50 text-sky-900" : "bg-amber-50 text-amber-900"}`}>
      <Clock3 size={18} className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-black leading-5">
          {pending ? t(change.withPhoto ? "nameChange.waitingPhoto" : "nameChange.waiting", { name: change.newName }) : t("nameChange.declined", { name: change.newName })}
        </p>
        <p className="mt-0.5 break-words text-xs font-semibold leading-5 opacity-80">{pending ? t("nameChange.meanwhile") : change.note}</p>
        {needsReason ? (
          <>
            <NameReasonField value={reason} onChange={setReason} />
            <button type="button" onClick={sendReason} disabled={busy || !nameReasonReady(reason)} className="mt-2 min-h-11 w-full rounded-2xl bg-slate-950 px-4 text-sm font-black text-white disabled:bg-slate-300">{t("nameChange.reasonSend")}</button>
          </>
        ) : null}
        {proofCount ? <p className="mt-0.5 text-xs font-semibold leading-5 opacity-80">{t("nameChange.proofSent", { count: proofCount })}</p> : null}
        {canAddProof ? (
          <>
            <NameProofField files={proof} onChange={setProof} />
            {proof.length ? <button type="button" onClick={sendProof} disabled={busy} className="mt-2 min-h-11 w-full rounded-2xl bg-slate-950 px-4 text-sm font-black text-white disabled:bg-slate-300">{t("nameChange.proofSend")}</button> : null}
          </>
        ) : null}
        {pending ? (
          <button type="button" onClick={cancel} disabled={busy} className="mt-1 inline-flex min-h-9 items-center gap-1.5 text-xs font-black underline disabled:opacity-60">
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : null}{t("nameChange.cancel")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
