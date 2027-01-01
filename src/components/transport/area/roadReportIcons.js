// The three things people report about a road, drawn once for the card, the
// messages and the map pins: a traffic light, a crash and a closed barrier.

const DRAWN = {
  traffic: '<rect x="7" y="2.5" width="10" height="19" rx="4"/><circle cx="12" cy="7.4" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="16.6" r="1.4"/>',
  accident: '<path d="m12 2.6 2.2 4.3 4.6-1.5-1.5 4.6 4.3 2.2-4.3 2.2 1.5 4.6-4.6-1.5-2.2 4.3-2.2-4.3-4.6 1.5 1.5-4.6-4.3-2.2 4.3-2.2-1.5-4.6 4.6 1.5z"/><path d="M12 9v3.6"/><path d="M12 15.3v.1"/>',
  closed: '<rect x="2.5" y="6" width="19" height="7.5" rx="1.5"/><path d="m7.2 13.5 4-7.5"/><path d="m13.2 13.5 4-7.5"/><path d="M6 13.5V20"/><path d="M18 13.5V20"/>',
  cone: '<path d="M4 21h16"/><path d="m6.5 21 4.1-15.4a1.5 1.5 0 0 1 2.8 0L17.5 21"/><path d="M9.3 10.5h5.4"/><path d="M7.9 15.8h8.2"/>',
};

export const ROAD_REPORT_COLORS = { traffic: "#c2410c", accident: "#b91c1c", closed: "#1e293b", cone: "#c2410c" };

export function roadReportIconSvg(kind, size = 20) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DRAWN[kind] || DRAWN.cone}</svg>`;
}

/** A map pin: filled once a second person has confirmed it. */
export function createRoadReportPin(report, label) {
  const pin = document.createElement("button");
  pin.type = "button";
  pin.className = "kt-road-pin";
  const face = document.createElement("span");
  face.innerHTML = roadReportIconSvg(report.kind, 21);
  pin.append(face);
  paintRoadReportPin(pin, report, label);
  return pin;
}

export function paintRoadReportPin(pin, report, label) {
  pin.style.setProperty("--report", ROAD_REPORT_COLORS[report.kind]);
  pin.dataset.confirmed = String(report.confirmed);
  pin.setAttribute("aria-label", label);
}
