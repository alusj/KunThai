import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";

import FlagIcon from "../FlagIcon";
import { GLOBAL_COUNTRY_CODES } from "../../data/globalCountryCodes";
import { matchCountries } from "./countrySearch.js";
import { useI18n } from "../../i18n";

// The country for a phone number, on the sign-in and sign-up screens
// (Login.jsx): a sheet that rises from the bottom with a search, instead of a
// five-row dropdown of every country. Styled by AuthDoor.css (.kt-sheet).
const SHEET_MS = 340;

export default function CountrySheet({ open, country, onPick, onClose }) {
  const { t } = useI18n();
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const [query, setQuery] = useState("");
  const panelRef = useRef(null);
  const listRef = useRef(null);
  const returnFocusRef = useRef(null);
  const results = useMemo(() => matchCountries(GLOBAL_COUNTRY_CODES, query), [query]);

  // Rises in once drawn at its start; slides back down before it goes.
  useEffect(() => {
    if (open) {
      returnFocusRef.current = document.activeElement;
      setMounted(true);
      setQuery("");
      let second = 0;
      const first = window.requestAnimationFrame(() => {
        second = window.requestAnimationFrame(() => setShown(true));
      });
      return () => {
        window.cancelAnimationFrame(first);
        window.cancelAnimationFrame(second);
      };
    }
    setShown(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
      returnFocusRef.current?.focus?.();
    }, SHEET_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  // The chosen country is in view when the sheet opens.
  useEffect(() => {
    if (!shown) return;
    panelRef.current?.focus({ preventScroll: true });
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
  }, [shown]);

  if (!mounted) return null;

  return (
    <div
      className={`kt-sheet${shown ? " is-shown" : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="kt-sheet__scrim" onClick={onClose} aria-hidden="true" />
      <section
        ref={panelRef}
        className="kt-sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kt-country-sheet-title"
        tabIndex={-1}
      >
        <div className="kt-sheet__grip" aria-hidden="true" />
        <header className="kt-sheet__head">
          <h2 id="kt-country-sheet-title" className="kt-sheet__title">{t("authScreen.countryTitle")}</h2>
          <button type="button" className="kt-sheet__close" onClick={onClose} aria-label={t("common.close")}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <label className="kt-sheet__search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("authScreen.countrySearch")}
            aria-label={t("authScreen.countrySearch")}
            autoComplete="off"
            enterKeyHint="search"
          />
        </label>

        <div ref={listRef} className="kt-sheet__list" role="listbox" aria-label={t("authScreen.countryTitle")}>
          {results.length ? results.map((item) => {
            const selected = item.iso2 === country?.iso2;
            return (
              <button
                key={item.iso2}
                type="button"
                role="option"
                aria-selected={selected}
                className="kt-sheet__row"
                onClick={() => onPick(item)}
              >
                <FlagIcon code={item.iso2} className="kt-sheet__flag" />
                <span className="kt-sheet__name">{item.name}</span>
                <span className="kt-sheet__dial">{item.dialCode}</span>
                <span className="kt-sheet__check" aria-hidden="true">{selected ? <Check size={18} strokeWidth={2.5} /> : null}</span>
              </button>
            );
          }) : (
            <p className="kt-sheet__empty">{t("authScreen.countryNoMatch", { query: query.trim() })}</p>
          )}
        </div>
      </section>
    </div>
  );
}
