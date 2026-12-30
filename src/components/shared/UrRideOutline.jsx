import { Truck } from "lucide-react";

import PremiumHeader from "./PremiumHeader";

// UrRide's outline: for a finger slide to it before it was opened, and while
// it refreshes on return. Not at the app's start, where UrRide still waits
// for its real screen.
export default function UrRideOutline() {
  const block = "kt-startup-shimmer";
  return (
    <>
      <PremiumHeader
        accent="emerald"
        centerIcon={Truck}
        title="UrRide"
        left={<div className={`kt-premium-icon-button kt-premium-icon-button-square rounded-2xl border-slate-200 bg-slate-200/70 ${block}`} />}
        right={[0, 1].map((item) => (
          <div key={item} className={`kt-premium-icon-button kt-premium-icon-button-square rounded-2xl border-slate-200 bg-slate-200/70 ${block}`} />
        ))}
      />
      <div className="grid grid-cols-2 gap-3 px-3 pt-5 sm:gap-5">
        {[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className={`h-32 rounded-[24px] ${block}`} />)}
      </div>
      <div className="space-y-3 px-3 pt-6">
        <div className={`h-5 w-40 rounded-full ${block}`} />
        <div className={`h-28 w-full rounded-[24px] ${block}`} />
        <div className={`h-28 w-full rounded-[24px] ${block}`} />
      </div>
    </>
  );
}
