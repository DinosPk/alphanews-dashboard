import { IdleNotice } from "@/components/polling";
import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "alphanews · Newsroom Dashboard",
  description: "Real-time & ιστορικά στατιστικά επισκεψιμότητας από το GA4",
  // Μη ευρετηριάσιμο — διαθέσιμο μόνο σε όποιον έχει το link.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0b1020",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="el">
      <body>{children}<IdleNotice /></body>
    </html>
  );
}
