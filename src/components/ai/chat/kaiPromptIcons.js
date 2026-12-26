import {
  Activity,
  BarChart3,
  BedDouble,
  Car,
  CircleHelp,
  Clapperboard,
  ClipboardList,
  Eye,
  Languages,
  LifeBuoy,
  Lightbulb,
  Megaphone,
  MessageSquare,
  Package,
  PenLine,
  Route,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Star,
  Truck,
  UtensilsCrossed,
  Wrench,
} from "lucide-react";

// KAI's opening list: one small icon per suggestion, by what it does.
const BY_PROMPT_KEY = {
  explore1: PenLine,
  explore2: Clapperboard,
  explore3: Lightbulb,
  buyer1: Smartphone,
  buyer2: UtensilsCrossed,
  buyer3: ShoppingBag,
  buyer4: BedDouble,
  seller1: BarChart3,
  seller2: Eye,
  seller3: Star,
  seller4: Package,
  passenger1: Car,
  passenger2: Truck,
  passenger3: LifeBuoy,
  operator1: MessageSquare,
  operator2: LifeBuoy,
  operator3: Languages,
  company1: BarChart3,
  company2: Wrench,
  company3: Route,
  admin1: Activity,
  admin2: LifeBuoy,
  admin3: Megaphone,
  global1: Sparkles,
  global2: ShoppingBag,
  global3: Car,
};

/**
 * Prompt text -> icon, for the current language. `screen` holds the
 * suggestions that come from the screen under the chat ({ order, quote, fill,
 * reply, help, post }: their text in this language), and { parcel }, UrRide's
 * "Help me send a parcel".
 */
export function promptIconMap(t, screen = {}) {
  const map = new Map(Object.entries(BY_PROMPT_KEY).map(([key, Icon]) => [t(`ai.chat.prompts.${key}`), Icon]));
  const fromScreen = [
    [screen.order, ShoppingBag],
    [screen.quote, Wrench],
    [screen.fill, ClipboardList],
    [screen.reply, MessageSquare],
    [screen.help, CircleHelp],
    [screen.post, PenLine],
    [screen.parcel, Package],
  ];
  fromScreen.forEach(([text, Icon]) => {
    if (text) map.set(text, Icon);
  });
  return map;
}

export const DEFAULT_PROMPT_ICON = Sparkles;
