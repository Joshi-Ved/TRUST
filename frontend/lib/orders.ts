"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@/components/web3/WalletProvider";
import { api } from "./api";
import type { Order } from "./icp-agent";
import type { OrderAction } from "./orderActions";

const POLL_MS = 5000;

/** The signed-in wallet's orders, refreshed while the tab is visible so both sides see each other's steps. */
export function useOrders() {
  const { address } = useWallet();
  const [state, setState] = useState<{ for: string | null; orders: Order[]; error: string | null }>({ for: null, orders: [], error: null });

  const reload = useCallback(async () => {
    if (!address) return;
    try {
      const orders = await api<Order[]>("/api/orders");
      setState({ for: address, orders, error: null });
    } catch (e: any) {
      setState((s) => ({ for: address, orders: s.for === address ? s.orders : [], error: e.message }));
    }
  }, [address]);

  useEffect(() => {
    reload();
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const act = useCallback(
    async (orderId: string, action: OrderAction | { action: "sync" }) => {
      await api(`/api/orders/${orderId}`, { method: "PATCH", body: action });
      await reload();
    },
    [reload]
  );

  // Orders of a wallet that has since signed out must not show for the next one.
  const mine = state.for === address;
  return { orders: mine ? state.orders : [], loaded: !address || mine, error: mine ? state.error : null, reload, act };
}
