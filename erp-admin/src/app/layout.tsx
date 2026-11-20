import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";

import { AuthProvider } from "@/contexts/AuthContext";
import { AccountAccessListener } from "@/features/auth/components/AccountAccessListener";
import { MSWProvider } from "@/components/MSWProvider";

import "./globals.css";

const poppins = Poppins({
  subsets: ["latin"],
  variable: "--font-poppins",
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Cocoa Salon ERP",
  description: "Sistema ERP",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      className={poppins.variable}
    >
      <body>
        <MSWProvider>
          <AuthProvider>
            <AccountAccessListener />
            {children}
          </AuthProvider>
        </MSWProvider>
      </body>
    </html>
  );
}
