import { useEffect } from "react";

import { useBrowserBack } from "../../../Backend/hooks/useBrowserBack";

// One step in the history for each open menu screen, kept while another screen
// covers it. The history then always matches what is open: Back closes the
// screen on top, a conversation under a profile keeps its own step, and no
// dead steps are left when screens close. goBackRef: the arrow of the top one.
export default function MenuBackSteps({ stack, onBack, goBackRef }) {
  return stack.map((screen, index) => (
    <ScreenStep key={`${screen}-${index}`} screen={screen} onTop={index === stack.length - 1} onBack={onBack} goBackRef={goBackRef} />
  ));
}

function ScreenStep({ screen, onTop, onBack, goBackRef }) {
  const goBack = useBrowserBack(true, onBack, `explore-${screen}`, { transient: true });
  useEffect(() => {
    if (!onTop) return undefined;
    goBackRef.current = goBack;
    return () => {
      if (goBackRef.current === goBack) goBackRef.current = null;
    };
  }, [goBack, goBackRef, onTop]);
  return null;
}
