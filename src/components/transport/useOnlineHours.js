import { useSyncExternalStore } from "react";

import { keptOnlineHours, subscribeOnlineHours } from "../services/operatorOnlineHoursService";
import { hoursForVehicle } from "./onlineHoursModel";

// A vehicle's automatic hours as this phone knows them, or null.
export default function useOnlineHours(vehicle) {
  const list = useSyncExternalStore(subscribeOnlineHours, () => keptOnlineHours(), () => null);
  return hoursForVehicle(list, vehicle);
}
