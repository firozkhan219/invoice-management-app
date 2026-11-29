import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  // Each page sets its own title ("Dashboard", "Invoices" ...); the offline app window shows it in the title bar.
  title: { default: "Invoice Management", template: "%s" },
  description: "Secure invoice management for Indian businesses and exporters."
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
