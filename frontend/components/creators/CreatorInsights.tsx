"use client";

import { useEffect, useState } from "react";
import { TimeChart, type Point } from "@/components/charts";
import { Loading, Notice } from "@/components/ui";
import { api } from "@/lib/api";
import type { InfluencerProfile } from "@/lib/icp-agent";
import { formatDate } from "@/lib/utils";

interface CreatorPosts {
  simulated: boolean;
  posts: { url: string | null; text: string; postedAt: number; views: number | null; likes: number | null; flags: string[] }[];
}

/** The public view count of each recent post, against the target being considered. */
export function CreatorInsights({ creator, target }: { creator: InfluencerProfile; target?: number }) {
  const [data, setData] = useState<CreatorPosts | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    setData(null);
    setError(null);
    api<CreatorPosts>(`/api/influencers/posts?address=${creator.evmAddress}`, { signal: abort.signal }).then(setData, (e) => e.name !== "AbortError" && setError(e.message));
    return () => abort.abort();
  }, [creator.evmAddress]);

  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!data) return <Loading label="Loading posts" />;
  const posts = data.posts.filter((p) => p.views !== null);
  if (!posts.length) return <p className="py-6 text-ink-soft">No posts with public view counts yet.</p>;

  const points: Point[] = posts.map((p) => ({ label: formatDate(p.postedAt), value: p.views!, detail: p.text, warning: p.flags[0] }));
  const line = target && target > 0 ? target : creator.avgViews;
  const reached = posts.filter((p) => p.views! >= line).length;
  return (
    <div className="space-y-3">
      <h3>
        {reached} of the last {posts.length} posts reached {line.toLocaleString("en-US")} views
      </h3>
      {data.simulated && <p className="text-sm text-warn">Simulated posts. This is a demo creator on the local chain.</p>}
      <TimeChart name={`Views per post for ${creator.handle}`} points={points} reference={{ value: line, label: target ? "Your target" : "Typical" }} />
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-marine">Show as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto rounded border border-line">
          <table className="data num">
            <thead>
              <tr>
                <th>Posted</th>
                <th className="text-right">Views</th>
                <th className="text-right">Likes</th>
                <th>Warning signs</th>
              </tr>
            </thead>
            <tbody>
              {[...posts].reverse().map((p, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap">
                    {p.url ? (
                      <a className="link" href={p.url} target="_blank" rel="noopener noreferrer">
                        {formatDate(p.postedAt)}
                      </a>
                    ) : (
                      formatDate(p.postedAt)
                    )}
                  </td>
                  <td className="text-right">{p.views!.toLocaleString("en-US")}</td>
                  <td className="text-right">{p.likes?.toLocaleString("en-US") ?? "Not public"}</td>
                  <td>{p.flags[0] ?? "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
