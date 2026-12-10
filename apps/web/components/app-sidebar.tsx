"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { AppMark } from "@/components/app-mark";
import { ModelProviderToggle } from "@/components/model-provider-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import { NAV_GROUPS, isNavItemActive } from "@/lib/nav-items";

export function AppSidebar({ provider }: { provider: "local" | "claude" }) {
  const pathname = usePathname();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="h-14 justify-center border-b border-sidebar-border">
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-md px-1.5 outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:px-1"
        >
          <AppMark />
          <span className="truncate text-sm font-semibold tracking-tight text-sidebar-accent-foreground group-data-[collapsible=icon]:hidden">
            Apotheosis
          </span>
        </Link>
      </SidebarHeader>
      <SidebarContent className="py-1">
        {NAV_GROUPS.map((group, i) => (
          <SidebarGroup key={group.label ?? i} className="py-1">
            {group.label && <SidebarGroupLabel className="h-7">{group.label}</SidebarGroupLabel>}
            <SidebarGroupContent>
              <SidebarMenu className="gap-px">
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={isNavItemActive(item.href, pathname)}
                      tooltip={item.label}
                      render={<Link href={item.href} />}
                      className="data-active:[&_svg]:text-brand"
                    >
                      <item.icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border p-3">
        <ModelProviderToggle initial={provider} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
