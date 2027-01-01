import { useEffect, useRef } from "react";

import { takeUnsentReply, UNSENT_REPLY_EVENT } from "../services/unsentReply";

// Puts a reply that could not be sent from its notification back into this
// chat's message box: when the chat opens, or at once when it is open already.
// Words already in the box stay in front of it. setBox: the box's state setter.
export default function useUnsentReply(route, setBox) {
  const boxRef = useRef(setBox);
  useEffect(() => {
    boxRef.current = setBox;
  });
  useEffect(() => {
    if (!route) return undefined;
    const put = () => {
      const words = takeUnsentReply(route);
      if (words) boxRef.current((current) => (current.trim() ? `${current}\n${words}` : words));
    };
    put();
    window.addEventListener(UNSENT_REPLY_EVENT, put);
    return () => window.removeEventListener(UNSENT_REPLY_EVENT, put);
  }, [route]);
}
