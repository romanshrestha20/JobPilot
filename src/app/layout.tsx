import type { Metadata } from "next";
import { THEME_INIT_SCRIPT } from "@/components/navigation/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "JobPilot",
  description: "AI-powered job search assistant",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the inline script may set data-theme before React hydrates.
    <html lang="en" suppressHydrationWarning className="h-full antialiased">
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
