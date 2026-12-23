"use client";

import type { ReactNode } from "react";
import { Button, Loading, Panel } from "@/components/ui";
import { useWallet } from "./WalletProvider";

/** Shows its children to signed-in wallets, and an invitation to everyone else. */
export function RequireSignIn({ why, children }: { why: string; children: ReactNode }) {
  const { address, ready, openSignIn } = useWallet();
  if (!ready) return <Loading label="Checking your session" />;
  if (address) return <>{children}</>;
  return (
    <Panel className="flex flex-wrap items-center justify-between gap-4 p-6">
      <p className="max-w-xl">{why}</p>
      <Button look="primary" onClick={openSignIn}>
        Sign in
      </Button>
    </Panel>
  );
}
