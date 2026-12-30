import { useCallback, useEffect, useRef, useState } from "react";
import { BadgeCheck } from "lucide-react";

import { checkNameChange, nameReasonReady } from "../../../../Backend/services/explore/nameChangeService";
import { holdNameProof } from "../../../../Backend/services/explore/nameChangeProof";
import { useI18n } from "../../../../i18n";
import CenteredModal from "../../../shared/CenteredModal";
import NameProofField from "./NameProofField";
import NameReasonField from "./NameReasonField";

// Verified accounts: a different name waits for an officer. The person is told
// why before saving, gives a reason, and may add proof.

// confirmName resolves to { reason, proof } when saving may go on (the name is instant,
// or the person sends it for approval with a reason), or null to keep the name.
export function useNameChangeGate(currentName) {
  const { t } = useI18n();
  const [question, setQuestion] = useState(null);
  const [reason, setReason] = useState("");
  const [proof, setProof] = useState([]);
  const answerRef = useRef(null);

  const answer = useCallback((value) => {
    answerRef.current?.(value);
    answerRef.current = null;
    setQuestion(null);
  }, []);
  useEffect(() => () => answerRef.current?.(null), []);

  const confirmName = useCallback(async (nextName, withPhoto) => {
    const name = String(nextName || "").trim();
    if (!name || name === String(currentName || "").trim()) return { reason: "", proof: [] };
    const check = await checkNameChange(name).catch(() => null);
    if (!check?.needsApproval) return { reason: "", proof: [] };
    return new Promise((resolve) => {
      answerRef.current = resolve;
      setReason("");
      setProof([]);
      setQuestion({ ...check, name, withPhoto });
    });
  }, [currentName]);

  function send() {
    holdNameProof(proof);
    answer({ reason: reason.trim(), proof });
  }

  const dialog = (
    <CenteredModal open={Boolean(question)} onClose={() => answer(null)} dismissOnBackdrop={false} maxWidth="max-w-sm" labelledBy="kt-name-change-title">
      {question ? (
        <div data-name-change={question.declined ? "declined" : "ask"}>
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-sky-50 text-sky-600"><BadgeCheck size={24} /></span>
          <h2 id="kt-name-change-title" className="mt-3 break-words text-lg font-black leading-6 text-slate-950">{question.declined ? t("nameChange.declined", { name: question.name }) : t("nameChange.title")}</h2>
          {question.declined ? null : <p className="mt-2 break-words text-sm font-semibold leading-5 text-slate-700">{t(`nameChange.${question.reason}`, { name: question.name })}</p>}
          <p className="mt-2 text-sm leading-5 text-slate-500">
            {question.declined ? t("nameChange.declinedBefore") : t("nameChange.why")}
          </p>
          {question.declined ? null : (
            <p className="mt-2 text-sm leading-5 text-slate-500">{t(question.withPhoto ? "nameChange.meanwhilePhoto" : "nameChange.meanwhile")}</p>
          )}
          {question.declined ? null : <NameReasonField value={reason} onChange={setReason} />}
          {question.declined ? null : <NameProofField files={proof} onChange={setProof} />}
          <div className="mt-5 space-y-2">
            {question.declined ? null : (
              <button type="button" disabled={!nameReasonReady(reason)} onClick={send} className="min-h-12 w-full rounded-2xl bg-slate-950 px-4 py-2 text-sm font-black text-white disabled:bg-slate-300">{t("nameChange.send")}</button>
            )}
            <button type="button" onClick={() => answer(null)} className="min-h-12 w-full rounded-2xl bg-slate-100 px-4 py-2 text-sm font-black text-slate-800">{t("nameChange.keep")}</button>
          </div>
        </div>
      ) : null}
    </CenteredModal>
  );
  return { confirmName, dialog };
}
