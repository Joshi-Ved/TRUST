import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "@fontsource-variable/archivo/wdth.css";
import { Navbar } from "@/components/layout/Navbar";
import { WalletProvider } from "@/components/web3/WalletProvider";
import "@/styles/globals.css";

export const metadata: Metadata = {
  title: { default: "TRUST: pay creators when the views are real", template: "%s | TRUST" },
  description: "Escrow for sponsored posts. The money is locked first and released when the post's public view count reaches the agreed target.",
};
export const viewport: Viewport = { themeColor: "#10131a" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The security policy in proxy.ts uses a new nonce for every request, so pages cannot be built ahead of time.
  await connection();
  return (
    <html lang="en">
      <body>
        <WalletProvider>
          <Navbar />
          <main id="main" className="mx-auto max-w-6xl space-y-10 px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
            {children}
          </main>
        </WalletProvider>
      </body>
    </html>
  );
}
