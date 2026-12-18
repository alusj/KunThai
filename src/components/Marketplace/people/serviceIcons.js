// One icon per service category (keys match public.service_categories).
import {
  BrickWall,
  Brush,
  Camera,
  Car,
  Droplets,
  Flame,
  GraduationCap,
  Hammer,
  Leaf,
  PaintRoller,
  Scissors,
  Smartphone,
  Snowflake,
  Sparkles,
  Truck,
  Wrench,
  Zap,
} from "lucide-react";

import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { t } from "../../../i18n/index.js";

const ICONS = {
  carpentry: Hammer,
  plumbing: Droplets,
  electrical: Zap,
  painting: PaintRoller,
  building: BrickWall,
  welding: Flame,
  auto_repair: Car,
  cooling: Snowflake,
  device_repair: Smartphone,
  cleaning: Sparkles,
  moving: Truck,
  tailoring: Scissors,
  hair_beauty: Brush,
  tutoring: GraduationCap,
  photography: Camera,
  gardening: Leaf,
  other_skill: Wrench,
};

export const SERVICE_CATEGORY_ORDER = Object.keys(ICONS);

export function serviceCategoryIcon(key) {
  return ICONS[key] || Wrench;
}

export function servicePriceLine(provider) {
  if (provider.pricingType === "quote" || provider.rate == null) return t("urmallPeople.pricing.quoteShort");
  const amount = formatCurrency(provider.rate, provider.currency || undefined);
  return provider.pricingType === "hourly" ? t("urmallPeople.pricing.hourlyValue", { amount }) : t("urmallPeople.pricing.fixedValue", { amount });
}

export function serviceDistance(km) {
  if (km == null || !Number.isFinite(km)) return "";
  return km < 1 ? t("urmallPeople.card.under1km") : t("urmallPeople.card.km", { km: Math.round(km) });
}
