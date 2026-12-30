import { useI18n } from "../../../../i18n";
import { reactionInfo, topReactions } from "../../../../Backend/services/explore/reactions";
import "./reactions.css";

// The emojis people used most on a post, resting on the line above its
// buttons. Nothing for a post with only plain likes.
export default function TopReactions({ counts }) {
  const { t } = useI18n();
  const top = topReactions(counts);
  if (!top.length) return null;
  return (
    <span className="kt-top-reactions" role="img" aria-label={top.map((key) => t(reactionInfo(key).label)).join(", ")}>
      {top.map((key) => <i key={key} aria-hidden="true">{reactionInfo(key).emoji}</i>)}
    </span>
  );
}
