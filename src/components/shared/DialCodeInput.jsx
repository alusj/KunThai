import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import FlagIcon from "../FlagIcon";
import {
  GLOBAL_COUNTRY_PROFILES,
  constrainCountryPhoneInput,
  getActiveCountryProfile,
  getCountryFromInternationalPhone,
  getCountryPhonePlaceholder,
  getCountryProfile,
  normalizeCountryPhoneDigits,
} from "../../data/globalCountryProfiles";
import { uiText as translateUi } from "../../i18n/index.js";

// A phone number box with its country code picker inside it.
//
// The code ("+232") is real text at the start of the box, never a
// placeholder. Tapping it opens the list of countries; the chosen country's
// code replaces it, and the grey example and the allowed length follow that
// country ("00 000 000" for Sierra Leone, "0000 000000" for the UK). Only the
// number after the code is typed.
//
// Takes the same props as an <input>, so it replaces one without changing how
// the field looks: it reads the box's own font and spacing and places the
// code inside it.
//
// `value` and `onChange` use the full international number ("+232 76 123 456").
//
// `dialCountry`: the country the box starts on (a registration's country).
// Left empty it is the country the app is in. Either way a number already in
// the box keeps its own country, and the person can pick any other.
//
// `inputComponent`: a styled input to draw instead of a plain <input> (it must
// pass its ref on). `wrapperClassName`: classes for the outer box, for a field
// that is sized by its parent (a grid cell).

const GAP_PX = 8;

function nationalPart(text, country) {
  const dial = country?.dialCode || "";
  return dial && text.startsWith(dial) ? text.slice(dial.length).trimStart() : text;
}

function searchKey(value) {
  return String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const DialCodeInput = forwardRef(function DialCodeInput(
  { dialCountry = "", value = "", onChange, wrapperClassName = "", inputComponent: InputTag = "input", placeholder: _placeholder, disabled = false, readOnly = false, ...rest },
  forwardedRef,
) {
  const wrapperRef = useRef(null);
  const inputRef = useRef(null);
  const prefixRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // The country picked by hand. Needed while the box is empty (an empty value
  // names no country) and for codes several countries share (+1, +7, +44).
  const [pickedIso, setPickedIso] = useState("");

  const text = String(value || "");
  const starting = (dialCountry && getCountryProfile(dialCountry)) || getActiveCountryProfile();
  const preferred = (pickedIso && getCountryProfile(pickedIso)) || starting;
  const country = getCountryFromInternationalPhone(text, preferred) || preferred;
  const dialCode = country.dialCode;
  const locked = disabled || readOnly;

  function setRefs(node) {
    inputRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }

  // The code is laid over the start of the box, in the box's own font, and the
  // typing area is moved to begin right after it.
  useLayoutEffect(() => {
    const input = inputRef.current;
    const prefix = prefixRef.current;
    if (!input || !prefix) return undefined;

    function place() {
      input.style.paddingLeft = "";
      const styles = window.getComputedStyle(input);
      const basePadding = parseFloat(styles.paddingLeft) || 0;
      const borderLeft = parseFloat(styles.borderLeftWidth) || 0;
      const borderTop = parseFloat(styles.borderTopWidth) || 0;
      prefix.style.fontFamily = styles.fontFamily;
      prefix.style.fontSize = styles.fontSize;
      prefix.style.fontWeight = styles.fontWeight;
      prefix.style.letterSpacing = styles.letterSpacing;
      prefix.style.color = styles.color;
      prefix.style.left = `${input.offsetLeft + borderLeft + basePadding}px`;
      prefix.style.top = `${input.offsetTop + borderTop}px`;
      prefix.style.height = `${input.clientHeight}px`;
      input.style.paddingLeft = `${basePadding + prefix.offsetWidth + GAP_PX}px`;
    }

    place();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(place);
    observer.observe(input);
    return () => observer.disconnect();
  }, [dialCode, country.iso2]);

  // A tap anywhere else closes the list.
  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (!wrapperRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
    };
  }, [open]);

  const matches = useMemo(() => {
    const wanted = searchKey(query).trim();
    if (!wanted) return GLOBAL_COUNTRY_PROFILES;
    const digits = wanted.replace(/\D/g, "");
    return GLOBAL_COUNTRY_PROFILES.filter((profile) =>
      searchKey(profile.name).includes(wanted)
      || profile.iso2.toLowerCase() === wanted
      || (digits && profile.dialCode.replace(/\D/g, "").startsWith(digits)));
  }, [query]);

  function emit(next) {
    onChange?.({ target: { value: next }, currentTarget: { value: next } });
  }

  function handleChange(event) {
    const typed = String(event.target.value || "");
    // A full number pasted with its own "+" code moves the box to that country.
    const pastedCountry = typed.trim().startsWith("+") ? getCountryFromInternationalPhone(typed, country) : null;
    if (pastedCountry && pastedCountry.iso2 !== country.iso2) setPickedIso(pastedCountry.iso2);
    emit(constrainCountryPhoneInput(typed, pastedCountry || country, { international: true }));
  }

  function pick(profile) {
    setOpen(false);
    setQuery("");
    setPickedIso(profile.iso2);
    // The digits already typed are kept and read under the new country.
    const digits = normalizeCountryPhoneDigits(text, country);
    if (digits) emit(constrainCountryPhoneInput(digits, profile, { international: true }));
    inputRef.current?.focus();
  }

  return (
    <span ref={wrapperRef} dir="ltr" className={`relative block ${wrapperClassName}`}>
      {/* Not a <button>: inside a <label> a button would be the label's own
          control, and a tap on the field's title would open the list. */}
      <span
        ref={prefixRef}
        role="button"
        tabIndex={locked ? -1 : 0}
        aria-disabled={locked ? "true" : undefined}
        onClick={(event) => {
          // Inside a <label>: the tap must not also land on the number box.
          event.preventDefault();
          event.stopPropagation();
          if (!locked) setOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (locked || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          setOpen((current) => !current);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${country.name} ${dialCode}`}
        className={`absolute z-[1] flex select-none items-center gap-1 whitespace-nowrap ${locked ? "opacity-70" : "cursor-pointer"}`}
      >
        <FlagIcon code={country.iso2} className="h-3.5 w-5 shrink-0 rounded-[3px]" />
        <span>{dialCode}</span>
        {locked ? null : (
          <svg className={`h-3.5 w-3.5 shrink-0 opacity-60 transition-transform ${open ? "rotate-180" : ""}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
          </svg>
        )}
      </span>
      <InputTag
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        {...rest}
        disabled={disabled}
        readOnly={readOnly}
        ref={setRefs}
        value={nationalPart(text, country)}
        onChange={handleChange}
        placeholder={getCountryPhonePlaceholder(country, { includeDialCode: false })}
        aria-description={`${country.name} ${dialCode}`}
      />
      {open ? (
        <span
          role="listbox"
          className="absolute left-0 right-0 z-40 mt-2 block max-h-64 min-w-[15rem] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 text-left shadow-xl"
          onClick={(event) => event.preventDefault()}
        >
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            placeholder={translateUi("Search")}
            aria-label={translateUi("Search")}
            autoComplete="off"
            className="sticky top-0 z-[1] mb-1 block h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-900 outline-none focus:border-sky-400"
          />
          {matches.map((profile) => (
            <button
              key={profile.iso2}
              type="button"
              role="option"
              aria-selected={profile.iso2 === country.iso2}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                pick(profile);
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition ${
                profile.iso2 === country.iso2 ? "bg-blue-50 font-semibold text-blue-700" : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              <FlagIcon code={profile.iso2} className="h-5 w-7 shrink-0 rounded-[4px]" />
              <span className="min-w-0 flex-1 truncate font-medium">{profile.name}</span>
              <span className="text-xs font-semibold text-slate-400">{profile.dialCode}</span>
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
});

export default DialCodeInput;
