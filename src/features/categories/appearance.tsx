import {
  Baby,
  BookOpen,
  Briefcase,
  Car,
  CircleEllipsis,
  CirclePlus,
  Coffee,
  Droplet,
  Dumbbell,
  Film,
  Flame,
  Fuel,
  Gift,
  GraduationCap,
  Heart,
  House,
  Landmark,
  Laptop,
  PawPrint,
  Percent,
  Plane,
  Receipt,
  Shirt,
  ShoppingBag,
  ShoppingBasket,
  Smartphone,
  Stethoscope,
  Store,
  Tag,
  TrendingUp,
  User,
  Users,
  Utensils,
  Wifi,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";

/** Icons for categories, stored by name. The first names match the starter categories. */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  briefcase: Briefcase,
  store: Store,
  "graduation-cap": GraduationCap,
  laptop: Laptop,
  home: House,
  "trending-up": TrendingUp,
  percent: Percent,
  "plus-circle": CirclePlus,
  utensils: Utensils,
  "shopping-basket": ShoppingBasket,
  fuel: Fuel,
  car: Car,
  "shopping-bag": ShoppingBag,
  zap: Zap,
  flame: Flame,
  droplet: Droplet,
  wifi: Wifi,
  smartphone: Smartphone,
  "book-open": BookOpen,
  stethoscope: Stethoscope,
  wrench: Wrench,
  film: Film,
  plane: Plane,
  users: Users,
  user: User,
  landmark: Landmark,
  gift: Gift,
  heart: Heart,
  coffee: Coffee,
  baby: Baby,
  dumbbell: Dumbbell,
  shirt: Shirt,
  "paw-print": PawPrint,
  receipt: Receipt,
  tag: Tag,
  "circle-ellipsis": CircleEllipsis,
};

export function categoryIcon(icon: string | null | undefined): LucideIcon {
  return (icon && CATEGORY_ICONS[icon]) || Tag;
}

/**
 * Vivid avatar colours for categories without a colour of their own. White icons
 * read on each, in light and dark mode. Picked from the name, so a category keeps
 * its colour everywhere and across devices.
 */
export const AVATAR_COLORS = ["#4f5bd5", "#22a06b", "#f2683c", "#e2445c", "#0ea5e9", "#a855f7", "#d97706", "#14b8a6", "#ec4899", "#64748b"] as const;

export function colorFor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

export function categoryColor(c: { name: string; color?: string | null }): string {
  return c.color || colorFor(c.name);
}
