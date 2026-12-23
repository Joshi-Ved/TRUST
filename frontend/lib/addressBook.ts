"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@/components/web3/WalletProvider";
import { api } from "./api";

export interface SavedAddress {
  address: string; // EIP-55 checksummed
  label: string;
  note?: string;
  addedAt: number;
}

/** The signed-in wallet's own labels for addresses. `save` and `remove` throw with a message for the user. */
export function useAddressBook() {
  const { address } = useWallet();
  const [entries, setEntries] = useState<SavedAddress[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEntries([]);
    setError(null);
    if (!address) return;
    let current = true;
    api<SavedAddress[]>("/api/addresses").then((e) => current && setEntries(e), (e) => current && setError(e.message));
    return () => {
      current = false;
    };
  }, [address]);

  const save = useCallback(async (entry: Omit<SavedAddress, "addedAt">) => setEntries(await api("/api/addresses", { method: "POST", body: entry })), []);
  const remove = useCallback(async (a: string) => setEntries(await api(`/api/addresses?address=${encodeURIComponent(a)}`, { method: "DELETE" })), []);
  return { entries, error, save, remove };
}
