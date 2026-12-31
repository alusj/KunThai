import { useI18n } from "../../../../i18n";
import { reactionInfo, topReactions } from "../../../../Backend/services/explore/reactions";
import "./reactions.css";

// The emojis others used most on a post, resting on the line above its
// buttons. A tap opens who reacted.
export default function TopReactions({ counts, mine = "", onOpen }) {
  const { t } = useI18n();
  const top = topReactions(counts, mine);
  if (!top.length) return null;
  return (
    <button
      type="button"
      className="kt-top-reactions kt-pressable"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      aria-label={`${t("reactions.seeWho")}: ${top.map((key) => t(reactionInfo(key).label)).join(", ")}`}
    >
      {top.map((key) => <i key={key} aria-hidden="true">{reactionInfo(key).emoji}</i>)}
    </button>
  );
}
