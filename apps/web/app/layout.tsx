import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

import { AppMark } from "@/components/app-mark";
import { AppSidebar } from "@/components/app-sidebar";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { modelProvider } from "@/lib/data";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Apotheosis",
  description: "Personal activity-capture dashboard",
};

// Dark by default: this is a data-dense personal tool, not a marketing site.
// The `dark` class is applied unconditionally rather than following
// prefers-color-scheme, per the design brief.
/** Reads model_provider at request time, so a production build doesn't bake in the build-time value. */
async function LiveSidebar() {
  await connection();
  return <AppSidebar provider={modelProvider()} />;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <TooltipProvider>
          <SidebarProvider>
            <Suspense fallback={<AppSidebar provider="local" />}>
              <LiveSidebar />
            </Suspense>
            {/* min-w-0 lets wide content (tables, long titles) scroll inside the page instead of widening it. */}
            <SidebarInset className="min-w-0">
              <div className="flex h-12 items-center gap-2 border-b px-3 md:hidden">
                <SidebarTrigger />
                <Separator orientation="vertical" className="h-4" />
                <AppMark className="size-5" />
                <span className="text-sm font-semibold tracking-tight">Apotheosis</span>
              </div>
              {children}
            </SidebarInset>
          </SidebarProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
