import { useI18n, t } from "../../i18n";

const TONES = {
  green: "border-green-500 bg-green-50 text-green-700",
  blue: "border-blue-500 bg-blue-50 text-blue-700",
};

// Column counts for a full row of steps (Tailwind needs the whole class name).
const WIDE_COLUMNS = { 4: "sm:grid-cols-4", 5: "sm:grid-cols-5", 6: "sm:grid-cols-3" };

/**
 * The stages of a registration (UrRide operator and company, UrMall business):
 * where you are, what is still locked, and any stage already reached is one
 * tap away.
 *
 * steps: [{ labelKey, icon }]. `sidebar` stacks the stages in the side column
 * of a wide screen.
 */
export default function RegistrationSteps({ steps, step, maxStepReached = step, onSelect, tone = "green", sidebar = false }) {
  useI18n();
  return (
    <ol className={`grid grid-cols-2 gap-2 rounded-3xl border border-gray-100 bg-white p-2 shadow-sm ${WIDE_COLUMNS[steps.length] || "sm:grid-cols-3"} ${sidebar ? "lg:grid-cols-1" : ""}`}>
      {steps.map((item, index) => {
        const Icon = item.icon;
        const locked = index > maxStepReached;
        const label = t(item.labelKey);
        return (
          <li key={item.labelKey} className="min-w-0 last:odd:col-span-2 sm:last:odd:col-span-1">
            <button
              type="button"
              onClick={() => onSelect?.(index)}
              disabled={locked}
              aria-current={step === index ? "step" : undefined}
              title={locked ? t("urride.fleetReg.lockedTitle") : label}
              className={`min-h-12 w-full rounded-2xl border px-2 py-2 text-xs font-black transition sm:px-3 sm:py-3 ${sidebar ? "lg:text-left" : ""} ${
                step === index
                  ? TONES[tone]
                  : locked
                    ? "border-gray-100 bg-gray-50 text-gray-300"
                    : "border-gray-100 bg-white text-gray-500 hover:bg-gray-50"
              }`}
            >
              <span className={`flex min-w-0 items-center justify-center gap-2 ${sidebar ? "lg:justify-start" : ""}`}>
                <Icon size={16} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
