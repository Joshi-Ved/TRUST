"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { InfluencerProfile } from "./icp-agent";

/** The public creator directory. */
export function useInfluencers() {
  const [influencers, setInfluencers] = useState<InfluencerProfile[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setInfluencers(await api("/api/influencers"));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  return { influencers, loaded, error, reload };
}

/** 0-100. Measured by the analytics service when it has run, otherwise estimated from manipulation signals. */
export const authenticity = (inf: InfluencerProfile) => Math.max(0, Math.round(inf.verified?.authenticityScore ?? 100 - inf.botScorePct * 8));
