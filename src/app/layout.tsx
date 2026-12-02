import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Leads API",
  description: "REST API for collecting and managing real estate leads",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
