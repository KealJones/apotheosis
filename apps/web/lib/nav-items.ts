import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  CheckSquare,
  ClipboardList,
  Database,
  FileCheck,
  Folder,
  History,
  Home,
  Lightbulb,
  MessageSquare,
  Users,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  /** Omitted for the top, unlabeled group. */
  label?: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  { items: [{ href: "/", label: "Today", icon: Home }] },
  {
    label: "Work",
    items: [
      { href: "/commitments", label: "Commitments", icon: CheckSquare },
      { href: "/meetings", label: "Meetings", icon: Users },
      { href: "/copilot", label: "Copilot", icon: Lightbulb },
      { href: "/timeline", label: "Timeline", icon: History },
    ],
  },
  {
    label: "Records",
    items: [
      { href: "/standups", label: "Standups", icon: ClipboardList },
      { href: "/projects", label: "Projects", icon: Folder },
      { href: "/review", label: "Review", icon: FileCheck },
      { href: "/analytics", label: "Analytics", icon: BarChart3 },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/db", label: "Database", icon: Database },
      { href: "/chat", label: "Chat", icon: MessageSquare },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** A nav item is active on its own route and any route nested under it. */
export function isNavItemActive(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
