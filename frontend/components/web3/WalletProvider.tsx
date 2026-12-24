"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, SIGNED_OUT_EVENT } from "@/lib/api";
import { type AnySigner, IS_LOCAL_CHAIN, browserProvider, connectWallet, errMessage, getEthereum, getUsdcBalance, readySigner, requestTestFunds, restoreWallet } from "@/lib/chain";
import { SignInDialog } from "./SignInDialog";

/** Test accounts exist only in development on the local chain. */
export const TEST_ACCOUNTS_AVAILABLE = process.env.NODE_ENV !== "production" && IS_LOCAL_CHAIN;
const TEST_KEY = "trust.testAccount";

interface WalletCtx {
  /** The signed-in wallet, as the server knows it. Null when signed out. */
  address: string | null;
  /** False until the page knows whether there is a session. */
  ready: boolean;
  usdcBalance: bigint | null;
  ethBalance: bigint | null;
  isTestAccount: boolean;
  openSignIn: () => void;
  signIn: (testAccount?: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** A signer for the signed-in wallet, on the right network. Throws with a message for the user. */
  getSigner: () => Promise<AnySigner>;
  refreshBalance: () => Promise<void>;
  addTestFunds: () => Promise<void>;
}

const Ctx = createContext<WalletCtx | null>(null);

/** The signed-in wallet and what it can do. Only inside WalletProvider. */
export function useWallet() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet must be used inside WalletProvider");
  return c;
}

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

async function testSigner(id: string): Promise<AnySigner> {
  // The import sits inside this exact check so that a production build leaves the keys out.
  if (process.env.NODE_ENV !== "production") {
    if (TEST_ACCOUNTS_AVAILABLE) return (await import("@/lib/devAccounts")).devSigner(id);
  }
  throw new Error("Test accounts are only available on the local chain.");
}

const remembered = {
  get: () => (TEST_ACCOUNTS_AVAILABLE ? localStorage.getItem(TEST_KEY) : null),
  set: (id: string | undefined) => (id ? localStorage.setItem(TEST_KEY, id) : localStorage.removeItem(TEST_KEY)),
};

/** Holds the session, the balances and the sign-in dialog for the whole app. */
export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [isTestAccount, setIsTestAccount] = useState(false);
  const [balances, setBalances] = useState<{ usdc: bigint | null; eth: bigint | null }>({ usdc: null, eth: null });
  const current = useRef<string | null>(null);
  current.current = address;

  const clear = useCallback(() => {
    remembered.set(undefined);
    setIsTestAccount(false);
    setAddress(null);
    setBalances({ usdc: null, eth: null });
  }, []);

  // The session cookie decides who is signed in. A wallet being connected is never enough by itself.
  useEffect(() => {
    api<{ address: string | null }>("/api/auth/session")
      .then(({ address: a }) => {
        setAddress(a);
        setIsTestAccount(!!a && !!remembered.get());
      })
      .catch(() => {})
      .finally(() => setReady(true));
    window.addEventListener(SIGNED_OUT_EVENT, clear);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, clear);
  }, [clear]);

  const signOut = useCallback(async () => {
    await api("/api/auth/session", { method: "DELETE" });
    clear();
  }, [clear]);

  // Picking another account in the wallet ends the session, so actions never run as the previous person.
  useEffect(() => {
    let eth: any;
    try {
      eth = getEthereum();
    } catch {
      return;
    }
    const changed = async (accounts: string[]) => {
      if (!current.current || remembered.get() || same(accounts?.[0], current.current)) return;
      await signOut().catch(() => {});
      if (accounts?.length) {
        setReason("You switched accounts in your wallet. Sign in again to continue with the new one.");
        setDialogOpen(true);
      }
    };
    eth?.on?.("accountsChanged", changed);
    return () => eth?.removeListener?.("accountsChanged", changed);
  }, [ready, signOut]);

  const signIn = useCallback(async (testAccount?: string) => {
    const signer = testAccount ? await testSigner(testAccount) : await connectWallet();
    const { message } = await api<{ message: string }>("/api/auth/nonce", { method: "POST", body: { address: await signer.getAddress() } });
    const signature = await signer.signMessage(message);
    const session = await api<{ address: string }>("/api/auth/session", { method: "POST", body: { signature } });
    remembered.set(testAccount);
    setIsTestAccount(!!testAccount);
    setAddress(session.address);
    setReason(null);
    setDialogOpen(false);
  }, []);

  const getSigner = useCallback(async () => {
    const me = current.current;
    if (!me) {
      setDialogOpen(true);
      throw new Error("Sign in first.");
    }
    const id = remembered.get();
    const signer = id ? await testSigner(id) : (await restoreWallet()) ?? (await connectWallet());
    if (!same(await signer.getAddress(), me)) throw new Error("Your wallet is on a different account from the one you signed in with. Switch back, or sign in again.");
    return readySigner(signer);
  }, []);

  const refreshBalance = useCallback(async () => {
    if (!address) return;
    const [usdc, eth] = await Promise.all([getUsdcBalance(address).catch(() => null), browserProvider().getBalance(address).catch(() => null)]);
    if (same(current.current, address)) setBalances({ usdc, eth });
  }, [address]);

  useEffect(() => {
    refreshBalance();
  }, [refreshBalance]);

  const addTestFunds = useCallback(async () => {
    try {
      await requestTestFunds(await getSigner());
    } catch (e) {
      throw new Error(errMessage(e));
    }
    await refreshBalance();
  }, [getSigner, refreshBalance]);

  const openSignIn = useCallback(() => setDialogOpen(true), []);

  const value = useMemo(
    () => ({ address, ready, usdcBalance: balances.usdc, ethBalance: balances.eth, isTestAccount, openSignIn, signIn, signOut, getSigner, refreshBalance, addTestFunds }),
    [address, ready, balances, isTestAccount, openSignIn, signIn, signOut, getSigner, refreshBalance, addTestFunds]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <SignInDialog
        open={dialogOpen}
        reason={reason}
        onClose={() => {
          setDialogOpen(false);
          setReason(null);
        }}
      />
    </Ctx.Provider>
  );
}
