import {
  Bell,
  BellRing,
  CalendarClock,
  CarFront,
  CircleCheck,
  CircleCheckBig,
  CircleX,
  Clock3,
  MapPin,
  Package,
  Pause,
  Play,
  Route,
  Star,
  Truck,
  UserMinus,
  UserPlus,
  UsersRound,
} from "lucide-react";

const GREEN = "bg-emerald-50 text-emerald-700";
const BLUE = "bg-blue-50 text-blue-700";
const AMBER = "bg-amber-50 text-amber-700";
const RED = "bg-red-50 text-red-700";

// The picture for what a notice is about (urrideNotices.js), the same on the
// passenger's, the operator's and the company's list.
const LOOKS = {
  accepted: { Icon: CircleCheck, tone: GREEN },
  arrived: { Icon: MapPin, tone: GREEN },
  cancelled: { Icon: CircleX, tone: RED },
  completed: { Icon: CircleCheckBig, tone: GREEN },
  delivery: { Icon: Package, tone: BLUE },
  hours: { Icon: Clock3, tone: BLUE },
  news: { Icon: BellRing, tone: GREEN },
  other: { Icon: Bell, tone: BLUE },
  paused: { Icon: Pause, tone: AMBER },
  reminder: { Icon: CalendarClock, tone: AMBER },
  rental: { Icon: CarFront, tone: BLUE },
  request: { Icon: UsersRound, tone: BLUE },
  review: { Icon: Star, tone: AMBER },
  started: { Icon: Play, tone: GREEN },
  team: { Icon: UserPlus, tone: BLUE },
  teamLeft: { Icon: UserMinus, tone: AMBER },
  trip: { Icon: Route, tone: BLUE },
  vehicle: { Icon: Truck, tone: BLUE },
};

export function noticeLook(kind) {
  return LOOKS[kind] || LOOKS.other;
}
