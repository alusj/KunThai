// Which one of UrRide's screens is on, and which one Back leads to.
// Transport.jsx draws one screen at a time; the order here is the order of its
// `if` blocks (transportScreens.test.js compares the two).
//
// `state` holds what Transport.jsx decides by: the flags of the open screens,
// already false or empty when that screen may not show.

export function transportScreenKey(state = {}) {
  if (state.rentalId) return `rental:${state.rentalId}`;
  if (state.areaPreview && !(state.registration && state.registrationType)) return "area-preview";
  if (state.inviteDocuments) return "invite-documents";
  if (state.registration) return state.registrationType ? `registration:${state.registrationType}` : "registration";
  if (state.companyOperatorDashboard) return "company-operator";
  if (state.companyWorkspace) return "company";
  if (state.fleetEdit) return "fleet-edit";
  if (state.operatorDashboard) return "operator";
  if (state.companyId) return `company-profile:${state.companyId}`;
  if (state.fleetId) return `fleet:${state.fleetId}`;
  if (state.trips) return "trips";
  if (state.savedOperators) return "saved";
  if (state.fleetList) return `fleets:${state.fleetList}`;
  // The outline that becomes the dashboard as soon as the account is known:
  // one and the same screen to the person.
  if (state.opening) return state.opening === "company" ? "company" : "operator";
  return "home";
}

/** The screen that comes back when the one shown by `state` is left. */
export function screenBehind(state = {}) {
  return transportScreenKey({ ...state, ...withoutTop(state) });
}

function withoutTop(state) {
  if (state.rentalId) return { rentalId: "", companyId: state.rentalReturnCompanyId || state.companyId };
  if (state.areaPreview && !(state.registration && state.registrationType)) return { areaPreview: false };
  if (state.inviteDocuments) return { inviteDocuments: false };
  if (state.registration) {
    if (state.registrationType && state.registrationSource === "transport-chooser") return { registrationType: "" };
    return {
      registration: false,
      operatorDashboard: state.operatorDashboard || state.registrationSource === "operator-dashboard",
      companyWorkspace: state.companyWorkspace || state.registrationSource === "company-workspace",
    };
  }
  if (state.companyOperatorDashboard) return { companyOperatorDashboard: false, companyWorkspace: true };
  if (state.companyWorkspace) return { companyWorkspace: false };
  if (state.fleetEdit) return { fleetEdit: false, operatorDashboard: true };
  if (state.operatorDashboard) return { operatorDashboard: false };
  if (state.companyId) return { companyId: "", rentalId: state.companyReturnRentalId };
  if (state.fleetId) return { fleetId: "", companyId: state.fleetReturnCompanyId };
  if (state.trips) return { trips: false };
  if (state.savedOperators) return { savedOperators: false };
  if (state.fleetList) return { fleetList: "" };
  return { opening: "" };
}
