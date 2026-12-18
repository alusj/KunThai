// Which of an operator's alerts (transport_operator_alerts) an operator
// dashboard lists. The dashboard and the UrRide tab badge both go by this, so
// the tab never counts an alert the operator cannot open, and so never clear.
//
// - The operator's own vehicle: every alert, as before.
// - A company vehicle, opened by the operator: that vehicle's alerts and the
//   ones tied to no vehicle (reviews, account notices), never another
//   vehicle's. It used to list none, while the tab counted them all: the
//   badge stayed up with nothing to open.
// - A company vehicle opened by its company (read-only view): none. They are
//   the operator's own.

// The dashboard options for the operator's own dashboard of `account`: the
// company vehicle's when they are working for a company (companyFleetId).
export function ownOperatorDashboardOptions(account) {
  return { fleetScoped: Boolean(account?.companyFleetId), ownAlerts: true };
}

// { load, orFilter }: whether to read the alerts at all, and the PostgREST
// `or` filter that narrows them to the dashboard's vehicle ("" for all).
export function operatorAlertQuery({ fleetScoped = false, ownAlerts = false, fleetId = "" } = {}) {
  if (!fleetScoped) return { load: true, orFilter: "" };
  if (!ownAlerts) return { load: false, orFilter: "" };
  return {
    load: true,
    orFilter: fleetId ? `fleet_id.eq.${fleetId},fleet_id.is.null` : "fleet_id.is.null",
  };
}
