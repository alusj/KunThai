import { useCallback, useEffect, useRef, useState } from "react";

import ListingCautionDialog from "./ListingCautionDialog";

// Lets a save handler wait for the seller's answer:
//   const [confirmListing, listingCaution] = useListingCautionGate();
//   if (!(await confirmListing("meal"))) return;
//   ...render {listingCaution} anywhere in the screen.
// Asking again while the card is open returns the same answer, and leaving
// the screen counts as "go back".
export function useListingCautionGate() {
  const [card, setCard] = useState({ open: false, kind: "product" });
  const pending = useRef(null);

  const confirmListing = useCallback((kind) => {
    if (pending.current) return pending.current.promise;
    let resolve;
    const promise = new Promise((done) => {
      resolve = done;
    });
    pending.current = { promise, resolve };
    setCard({ open: true, kind });
    return promise;
  }, []);

  const finish = useCallback((answer) => {
    const current = pending.current;
    pending.current = null;
    setCard((state) => ({ ...state, open: false }));
    current?.resolve(answer);
  }, []);

  const cancel = useCallback(() => finish(false), [finish]);
  const accept = useCallback(() => finish(true), [finish]);

  useEffect(() => () => pending.current?.resolve(false), []);

  const dialog = <ListingCautionDialog open={card.open} kind={card.kind} onCancel={cancel} onConfirm={accept} />;
  return [confirmListing, dialog];
}
