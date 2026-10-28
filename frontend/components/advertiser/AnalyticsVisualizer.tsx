"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Activity,
  Radio,
  Zap,
  Play,
  Pause,
  ShieldAlert,
  ShieldCheck,
  Cpu,
  Database,
  Terminal,
  TrendingUp,
  BarChart2,
  Flame,
  Globe,
  Layers,
  Sparkles,
  RefreshCw,
  Folder,
  FileText,
  CheckCircle2,
  ArrowRight,
} from "lucide-react";

interface ReachDataPoint {
  month: string;
  views: number;
  expected: number;
}

interface StreamPacket {
  id: string;
  time: string;
  velocity: number; // views / impressions per min
  entropy: number;  // Shannon vocabulary entropy (bits)
  botRatio: number; // percentage
  isAnomaly: boolean;
  edgeNode: string;
}

interface AuditLogEvent {
  id: string;
  time: string;
  type: "ingest" | "entropy" | "shield" | "canister";
  message: string;
  severity: "normal" | "warning" | "alert" | "success";
}

interface AnalyticsVisualizerProps {
  handle: string;
  authenticityScore: number;
  botRiskPercent: number;
  romiMultiplier: number;
  reachData?: ReachDataPoint[];
}

const DEFAULT_REACH_DATA: ReachDataPoint[] = [
  { month: "May", views: 48000, expected: 45000 },
  { month: "Jun", views: 52000, expected: 50000 },
  { month: "Jul", views: 61000, expected: 55000 },
  { month: "Aug", views: 58000, expected: 58000 },
  { month: "Sep", views: 72000, expected: 64000 },
  { month: "Oct", views: 68500, expected: 65000 },
];

const EDGE_NODES = [
  "US-East (Virginia)",
  "EU-Central (Frankfurt)",
  "AP-South (Mumbai)",
  "AP-East (Tokyo)",
  "US-West (Oregon)",
];

const PLACEHOLDER_PACKET: StreamPacket = {
  id: "pkt_placeholder",
  time: "--:--:--",
  velocity: 0,
  entropy: 0,
  botRatio: 0,
  isAnomaly: false,
  edgeNode: EDGE_NODES[0],
};

export function AnalyticsVisualizer({
  handle,
  authenticityScore,
  botRiskPercent,
  romiMultiplier,
  reachData = DEFAULT_REACH_DATA,
}: AnalyticsVisualizerProps) {
  // Mode: "stream" (Continuous Big Data Telemetry) | "historical" (Monthly Bar Benchmark) | "warehouse" (Hadoop & Hive)
  const [viewMode, setViewMode] = useState<"stream" | "historical" | "warehouse">("stream");
  const [isStreaming, setIsStreaming] = useState<boolean>(true);
  const [streamSpeed, setStreamSpeed] = useState<number>(1500); // ms per packet
  const [isSpikeActive, setIsSpikeActive] = useState<boolean>(false);
  const [tickCount, setTickCount] = useState<number>(0);

  // Big Data: Apache Hive, Sqoop, and HDFS State
  const [hiveQuery, setHiveQuery] = useState<string>(
    "SELECT handle, platform, views, bot_ratio FROM social_engagements WHERE bot_ratio > 0.5 ORDER BY views DESC"
  );
  const [isHiveRunning, setIsHiveRunning] = useState<boolean>(false);
  const [hiveResult, setHiveResult] = useState<any>(null);
  const [hiveError, setHiveError] = useState<string | null>(null);
  const [sqoopStatus, setSqoopStatus] = useState<any>(null);
  const [isSqoopRunning, setIsSqoopRunning] = useState<boolean>(false);
  const [activeWarehouseSubTab, setActiveWarehouseSubTab] = useState<"hive" | "sqoop" | "hdfs">("hive");
  const [hdfsNodes, setHdfsNodes] = useState<any[]>([]);

  const runHiveQuery = async (queryToRun?: string) => {
    const q = queryToRun || hiveQuery;
    setIsHiveRunning(true);
    setHiveError(null);
    try {
      const res = await fetch("/api/bigdata/hive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "HiveQL execution failed");
      setHiveResult(data);
    } catch (err: any) {
      setHiveError(err.message);
    } finally {
      setIsHiveRunning(false);
    }
  };

  const triggerSqoop = async (action: "import" | "export", table: string) => {
    setIsSqoopRunning(true);
    try {
      const res = await fetch("/api/bigdata/sqoop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, table, numMappers: 4 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sqoop operation failed");
      setSqoopStatus(data);
      fetchHDFS();
    } catch (err: any) {
      setSqoopStatus({ status: "FAILED", error: err.message });
    } finally {
      setIsSqoopRunning(false);
    }
  };

  const fetchHDFS = async () => {
    try {
      const res = await fetch("/api/bigdata/hdfs?path=/user/trust/warehouse");
      const data = await res.json();
      if (data.nodes) setHdfsNodes(data.nodes);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (viewMode === "warehouse" && !hiveResult) {
      runHiveQuery();
      fetchHDFS();
    }
  }, [viewMode]);

  // Generate initial rolling buffer of stream packets
  const initialStream = useMemo(() => {
    const list: StreamPacket[] = [];
    const now = Date.now();
    for (let i = 20; i >= 0; i--) {
      const t = new Date(now - i * 1500);
      const timeStr = t.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const baseVel = 3200 + Math.sin(i * 0.5) * 600 + Math.floor(Math.random() * 300);
      list.push({
        id: `pkt_${i}`,
        time: timeStr,
        velocity: baseVel,
        entropy: parseFloat((3.75 + Math.random() * 0.25).toFixed(2)),
        botRatio: Math.max(1, Math.min(15, botRiskPercent + (Math.random() * 2 - 1))),
        isAnomaly: false,
        edgeNode: EDGE_NODES[i % EDGE_NODES.length],
      });
    }
    return list;
  }, [botRiskPercent]);

  // Random/time-based seed data would differ between server and client renders, so start from a fixed
  // placeholder and fill the real buffer after mount.
  const [streamData, setStreamData] = useState<StreamPacket[]>([PLACEHOLDER_PACKET]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEvent[]>([
    {
      id: "log_init_1",
      time: "--:--:--",
      type: "canister",
      message: "Canister threshold ECDSA state root synced. Epoch #104.",
      severity: "success",
    },
    {
      id: "log_init_2",
      time: "--:--:--",
      type: "entropy",
      message: `Audience vocabulary Shannon entropy: 3.88 bits (Healthy Organic Spectrum).`,
      severity: "normal",
    },
  ]);

  useEffect(() => {
    setStreamData(initialStream);
    const t = new Date().toLocaleTimeString("en-US", { hour12: false });
    setAuditLogs((logs) => logs.map((l) => (l.time === "--:--:--" ? { ...l, time: t } : l)));
  }, [initialStream]);

  // Continuous Telemetry Ingestion Timer
  useEffect(() => {
    if (!isStreaming) return;

    const timer = setInterval(() => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const nodeId = EDGE_NODES[Math.floor(Math.random() * EDGE_NODES.length)];

      let newPacket: StreamPacket;
      let newLog: AuditLogEvent | null = null;

      if (isSpikeActive) {
        // High anomaly synthetic burst
        const spikeVel = Math.floor(14000 + Math.random() * 4500);
        newPacket = {
          id: `pkt_${Date.now()}`,
          time: timeStr,
          velocity: spikeVel,
          entropy: 1.18, // Severe repetitive vocabulary drop
          botRatio: 78.4,
          isAnomaly: true,
          edgeNode: nodeId,
        };

        newLog = {
          id: `log_${Date.now()}`,
          time: timeStr,
          type: "shield",
          message: `[ANOMALY TRIGGERED] ${nodeId}: Sudden velocity divergence (+740%). Low entropy (1.18 bits). Payout locked.`,
          severity: "alert",
        };
      } else {
        // Organic stream
        setTickCount((prev) => prev + 1);
        const cycle = Math.sin(Date.now() / 3000) * 800;
        const vel = Math.floor(3400 + cycle + (Math.random() * 400 - 200));
        const ent = parseFloat((3.8 + Math.random() * 0.22 - 0.1).toFixed(2));
        const botPct = Math.max(1, Math.min(20, parseFloat((botRiskPercent + (Math.random() * 3 - 1.5)).toFixed(1))));

        newPacket = {
          id: `pkt_${Date.now()}`,
          time: timeStr,
          velocity: vel,
          entropy: ent,
          botRatio: botPct,
          isAnomaly: false,
          edgeNode: nodeId,
        };

        // Randomly emit informational packet audit log
        if (Math.random() < 0.45) {
          const logTypes: ("ingest" | "entropy" | "canister")[] = ["ingest", "entropy", "canister"];
          const selectedType = logTypes[Math.floor(Math.random() * logTypes.length)];
          let msg = "";
          if (selectedType === "ingest") {
            msg = `Ingested chunk ${Math.floor(Math.random() * 9000 + 1000)} from ${nodeId}. Delivered impressions: +${Math.floor(vel / 24)}.`;
          } else if (selectedType === "entropy") {
            msg = `Shannon vocabulary test: ${ent} bits/token. Comment cluster verified organic.`;
          } else {
            msg = `State hash verified on ICP Canister. Nonce #${Math.floor(Math.random() * 80 + 100)}.`;
          }

          newLog = {
            id: `log_${Date.now()}`,
            time: timeStr,
            type: selectedType,
            message: msg,
            severity: "normal",
          };
        }
      }

      setStreamData((prev) => [...prev.slice(1), newPacket]);
      if (newLog) {
        setAuditLogs((prev) => [newLog!, ...prev.slice(0, 7)]);
      }
    }, streamSpeed);

    return () => clearInterval(timer);
  }, [isStreaming, streamSpeed, isSpikeActive, botRiskPercent]);

  // Derived Big Data Telemetry metrics
  const latestPacket = streamData[streamData.length - 1] ?? streamData[0];
  const maxVel = Math.max(...streamData.map((p) => p.velocity), 5000);
  const minVel = Math.min(...streamData.map((p) => p.velocity), 2000);
  const hasRecentAnomaly = streamData.some((p) => p.isAnomaly);

  // SVG Waveform Path Construction
  const svgWidth = 650;
  const svgHeight = 130;
  const paddingX = 20;
  const paddingY = 15;

  const points = streamData.map((d, i) => {
    const x = paddingX + (i / (streamData.length - 1)) * (svgWidth - paddingX * 2);
    const normalizedY = (d.velocity - minVel) / Math.max(maxVel - minVel, 1000);
    const y = svgHeight - paddingY - normalizedY * (svgHeight - paddingY * 2);
    return { x, y, isAnomaly: d.isAnomaly };
  });

  const pathD = points.reduce((acc, p, i) => {
    return i === 0 ? `M ${p.x} ${p.y}` : `${acc} L ${p.x} ${p.y}`;
  }, "");

  const areaD = `${pathD} L ${points[points.length - 1]?.x ?? svgWidth} ${svgHeight} L ${points[0]?.x ?? 0} ${svgHeight} Z`;

  return (
    <div className="glass-panel p-6 rounded-2xl border border-white/10 space-y-6 relative overflow-hidden">
      {/* Background cyber grid effect */}
      <div className="absolute inset-0 bg-[radial-gradient(#06b6d4_1px,transparent_1px)] [background-size:24px_24px] opacity-[0.03] pointer-events-none" />

      {/* Top Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono  text-cyan-400  flex items-center gap-1.5 font-bold">
              <Activity className="h-3.5 w-3.5 " />
              Reach monitor · simulated demo data
            </span>
            <span className="relative flex h-2 w-2">
              <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${isStreaming ? (hasRecentAnomaly ? "bg-rose-400" : "bg-emerald-400") : "bg-gray-400"} opacity-75`} />
              <span className={`relative inline-flex rounded-full h-2 w-2 ${isStreaming ? (hasRecentAnomaly ? "bg-rose-500" : "bg-emerald-500") : "bg-gray-500"}`} />
            </span>
          </div>

          <h3 className="text-base font-bold text-white flex items-center gap-2 mt-1">
            Reach and bot activity
            <span className="text-xs font-mono px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 font-normal">
              {handle}
            </span>
          </h3>
        </div>

        {/* View Mode & Stream Controls */}
        <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs">
          {/* Stream / Historical Tab */}
          <div className="flex items-center rounded-lg bg-white/[0.04] p-1 border border-white/10">
            <button
              onClick={() => setViewMode("stream")}
              className={`px-3 py-1 rounded text-xs transition-all flex items-center gap-1.5 ${
                viewMode === "stream"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <Radio className="h-3 w-3" />
              Stream
            </button>
            <button
              onClick={() => setViewMode("historical")}
              className={`px-3 py-1 rounded text-xs transition-all flex items-center gap-1.5 ${
                viewMode === "historical"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <BarChart2 className="h-3 w-3" />
              Monthly Benchmarks
            </button>
            <button
              onClick={() => setViewMode("warehouse")}
              className={`px-3 py-1 rounded text-xs transition-all flex items-center gap-1.5 ${
                viewMode === "warehouse"
                  ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <Database className="h-3 w-3" />
              Hadoop & Hive
            </button>
          </div>

          {/* Stream Play/Pause */}
          {viewMode === "stream" && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setIsStreaming(!isStreaming)}
                title={isStreaming ? "Pause Stream" : "Resume Stream"}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs transition-all ${
                  isStreaming
                    ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20"
                    : "bg-amber-500/10 border-amber-500/30 text-amber-300 hover:bg-amber-500/20"
                }`}
              >
                {isStreaming ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                {isStreaming ? "Pause" : "Resume"}
              </button>

              {/* Stress Test Bot Spike Toggle */}
              <button
                onClick={() => setIsSpikeActive(!isSpikeActive)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all ${
                  isSpikeActive
                    ? "bg-rose-500/20 border-rose-400 text-rose-200 shadow-[0_0_15px_rgba(244,63,94,0.3)] "
                    : "bg-white/[0.04] border-white/10 text-gray-300 hover:border-rose-500/40 hover:text-rose-300"
                }`}
                title="Inject synthetic bot attack traffic to evaluate the anomaly detection engine"
              >
                <Zap className="h-3 w-3 text-amber-400" />
                {isSpikeActive ? "Disarm Bot Spike" : "Simulate Bot Attack"}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Visualizer Area */}
      {viewMode === "stream" ? (
        <div className="space-y-4">
          {/* Active Alert Banner when Anomaly Detected */}
          {hasRecentAnomaly && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-mono flex items-center justify-between gap-3 ">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
                <span>
                  <strong>ANOMALY RADAR TRIGGERED:</strong> Abnormal velocity &amp; low vocabulary entropy detected. Smart escrow payouts automatically quarantined.
                </span>
              </div>
              <button
                onClick={() => setIsSpikeActive(false)}
                className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/40 text-rose-200 border border-rose-500/40 text-xs shrink-0"
              >
                Reset Radar
              </button>
            </div>
          )}

          {/* Continuous Real-Time SVG Waveform Stream */}
          <div className="p-4 rounded-xl bg-black/40 border border-white/10 relative overflow-hidden">
            <div className="flex items-center justify-between text-xs font-mono text-gray-400 mb-2">
              <div className="flex items-center gap-2">
                <span className="text-cyan-300 font-semibold">Real-Time Ingestion Velocity:</span>
                <span className="text-white font-bold">{latestPacket.velocity.toLocaleString()} impressions/min</span>
                <span className="text-gray-400">·</span>
                <span className="text-gray-400">Node: {latestPacket.edgeNode}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-emerald-300">Entropy: {latestPacket.entropy} bits</span>
                <span className="text-gray-400">|</span>
                <span className={latestPacket.botRatio > 40 ? "text-rose-400 font-bold" : "text-cyan-300"}>
                  Bot Ratio: {latestPacket.botRatio.toFixed(1)}%
                </span>
              </div>
            </div>

            <div className="w-full h-36 flex items-center justify-center">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full h-full overflow-visible"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient id="streamGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={hasRecentAnomaly ? "#f43f5e" : "#06b6d4"} stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#080b12" stopOpacity="0.0" />
                  </linearGradient>
                  <linearGradient id="lineGradient" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#06b6d4" />
                    <stop offset="85%" stopColor={hasRecentAnomaly ? "#f43f5e" : "#10b981"} />
                    <stop offset="100%" stopColor={hasRecentAnomaly ? "#fb7185" : "#34d399"} />
                  </linearGradient>
                </defs>

                {/* Grid guidelines */}
                <line x1={paddingX} y1={paddingY} x2={svgWidth - paddingX} y2={paddingY} stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                <line x1={paddingX} y1={svgHeight / 2} x2={svgWidth - paddingX} y2={svgHeight / 2} stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                <line x1={paddingX} y1={svgHeight - paddingY} x2={svgWidth - paddingX} y2={svgHeight - paddingY} stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />

                {/* Filled Area */}
                <path d={areaD} fill="url(#streamGradient)" />

                {/* Smooth Polyline */}
                <path
                  d={pathD}
                  fill="none"
                  stroke={hasRecentAnomaly ? "#f43f5e" : "url(#lineGradient)"}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* Glowing Latest Point Cursor */}
                {points.length > 0 && (
                  <g transform={`translate(${points[points.length - 1].x}, ${points[points.length - 1].y})`}>
                    <circle r="7" className="animate-ping" fill={hasRecentAnomaly ? "#f43f5e" : "#34d399"} opacity="0.6" />
                    <circle r="4" fill={hasRecentAnomaly ? "#f43f5e" : "#10b981"} />
                  </g>
                )}
              </svg>
            </div>

            {/* Timestamps footer */}
            <div className="flex justify-between items-center text-xs font-mono text-gray-400 pt-1">
              <span>{streamData[0]?.time || "--:--:--"}</span>
              <span className="text-cyan-400/80">Continuous Sliding Window (24 packets)</span>
              <span>{latestPacket.time}</span>
            </div>
          </div>

          {/* Live Ingestion Audit Log Feed */}
          <div className="p-3 bg-white/[0.02] rounded-xl border border-white/10 font-mono text-xs space-y-1.5">
            <div className="flex items-center justify-between text-xs   text-gray-400 border-b border-white/[0.06] pb-1.5">
              <span className="flex items-center gap-1.5 text-cyan-400">
                <Terminal className="h-3.5 w-3.5" />
                Events
              </span>
              <span className="text-gray-400">Simulated</span>
            </div>

            <div className="space-y-1 max-h-24 overflow-y-auto custom-scrollbar pr-1">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className={`text-xs leading-tight flex items-start gap-2 ${
                    log.severity === "alert"
                      ? "text-rose-300 font-bold"
                      : log.severity === "success"
                      ? "text-emerald-300"
                      : "text-gray-300"
                  }`}
                >
                  <span className="text-gray-400 shrink-0">[{log.time}]</span>
                  <span className="break-words">{log.message}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : viewMode === "historical" ? (
        /* Historical Reach Consistency Bar Chart */
        <div className="space-y-2">
          <div className="h-44 w-full flex items-end gap-3 pt-6 px-2">
            {reachData.map((item, idx) => {
              const maxViews = Math.max(...reachData.map((d) => Math.max(d.views, d.expected)));
              const deliveredHeight = (item.views / maxViews) * 100;
              const benchmarkHeight = (item.expected / maxViews) * 100;

              return (
                <div key={idx} className="flex-1 flex flex-col items-center gap-2 h-full justify-end group">
                  <div className="w-full flex items-end justify-center gap-1.5 h-full">
                    {/* Delivered bar */}
                    <div
                      style={{ height: `${deliveredHeight}%` }}
                      className="w-1/2 max-w-[28px] bg-gradient-to-t from-cyan-600 to-cyan-400 rounded-t group-hover:brightness-125 transition-all relative group-"
                    >
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity absolute -top-8 left-1/2 -translate-x-1/2 bg-[#0a0e17] border border-cyan-500/40 px-2 py-0.5 rounded text-xs font-mono text-cyan-300 pointer-events-none whitespace-nowrap z-10 shadow-xl">
                        {(item.views / 1000).toFixed(1)}k
                      </div>
                    </div>

                    {/* Benchmark bar */}
                    <div
                      style={{ height: `${benchmarkHeight}%` }}
                      className="w-1/2 max-w-[28px] bg-white/10 rounded-t border-t border-white/20 relative"
                    />
                  </div>
                  <span className="text-xs font-mono text-gray-400">{item.month}</span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-4 text-xs font-mono pt-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400 inline-block" />
              <span className="text-gray-300">Delivered Reach</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-white/20 inline-block" />
              <span className="text-gray-400">Benchmark Expectation</span>
            </div>
          </div>
        </div>
      ) : (
        /* Hadoop & Hive Data Warehouse Console */
        <div className="space-y-4 pt-1 font-mono">
          {/* Subtabs: HiveQL Query | Sqoop Pipelines | HDFS Explorer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveWarehouseSubTab("hive")}
                className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-all ${
                  activeWarehouseSubTab === "hive"
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-400 font-semibold"
                    : "bg-white/[0.02] text-gray-400 hover:text-white border border-white/10"
                }`}
              >
                <Terminal className="h-3.5 w-3.5 text-cyan-400" />
                HiveQL Query Engine
              </button>
              <button
                type="button"
                onClick={() => setActiveWarehouseSubTab("sqoop")}
                className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-all ${
                  activeWarehouseSubTab === "sqoop"
                    ? "bg-purple-500/20 text-purple-300 border border-purple-400 font-semibold shadow-[0_0_10px_rgba(168,85,247,0.2)]"
                    : "bg-white/[0.02] text-gray-400 hover:text-white border border-white/10"
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-purple-400" />
                Sqoop ETL Pipelines
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveWarehouseSubTab("hdfs");
                  fetchHDFS();
                }}
                className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-all ${
                  activeWarehouseSubTab === "hdfs"
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400 font-semibold"
                    : "bg-white/[0.02] text-gray-400 hover:text-white border border-white/10"
                }`}
              >
                <Folder className="h-3.5 w-3.5 text-emerald-400" />
                HDFS Data Lake
              </button>
            </div>

            <div className="text-xs text-gray-400 flex items-center gap-2">
              <span className="flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3 w-3" /> Metastore Online
              </span>
              <span>·</span>
              <span className="text-cyan-400">Warehouse: /user/trust/warehouse</span>
            </div>
          </div>

          {activeWarehouseSubTab === "hive" && (
            <div className="space-y-3">
              {/* Query Presets */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-gray-400  ">Presets:</span>
                {[
                  {
                    label: "Flag High-Risk Bot Spammers",
                    query: "SELECT handle, platform, views, bot_ratio FROM social_engagements WHERE bot_ratio > 0.5 ORDER BY views DESC",
                  },
                  {
                    label: "Creator Reach vs Likes Benchmark",
                    query: "SELECT handle, AVG(views), SUM(likes) FROM social_engagements GROUP BY handle ORDER BY views DESC",
                  },
                  {
                    label: "Platform Breakdown",
                    query: "SELECT platform, COUNT(*), AVG(views) FROM social_engagements GROUP BY platform",
                  },
                  {
                    label: "Catalog Tables",
                    query: "SHOW TABLES",
                  },
                ].map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setHiveQuery(p.query);
                      runHiveQuery(p.query);
                    }}
                    className="text-xs px-2.5 py-1 rounded bg-white/[0.03] hover:bg-white/[0.08] text-gray-300 hover:text-cyan-300 border border-white/10 transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* HiveQL Query Bar */}
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={hiveQuery}
                    onChange={(e) => setHiveQuery(e.target.value)}
                    placeholder="Enter HiveQL query..."
                    className="w-full px-3 py-2 bg-white/[0.04] border border-white/10 rounded-lg text-xs text-cyan-300 font-mono focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400"
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !isHiveRunning) {
                        e.preventDefault();
                        runHiveQuery();
                      }
                    }}
                  />
                </div>
                <button
                  type="button"
                  disabled={isHiveRunning}
                  onClick={() => runHiveQuery()}
                  className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-black font-bold text-xs rounded-lg flex items-center gap-1.5 transition-all"
                >
                  {isHiveRunning ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  Execute
                </button>
              </div>

              {hiveError && (
                <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  Error: {hiveError}
                </div>
              )}

              {/* Query Results & Execution Plan */}
              {hiveResult && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-gray-400 border-b border-white/10 pb-1.5">
                    <span>
                      Returned {hiveResult.recordsReturned} rows in <span className="text-cyan-300 font-bold">{hiveResult.durationMs}ms</span> (Scanned {hiveResult.recordsScanned} HDFS records)
                    </span>
                    <span className="text-xs text-gray-400">
                      Map Tasks: {hiveResult.mapReduceStats?.mapTasks || 1} · Reducers: {hiveResult.mapReduceStats?.reduceTasks || 1}
                    </span>
                  </div>

                  {/* Results Table */}
                  <div className="max-h-48 overflow-y-auto border border-white/10 rounded-xl custom-scrollbar overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-white/[0.05] border-b border-white/10 text-cyan-300 text-xs ">
                          {hiveResult.columns?.map((col: string, i: number) => (
                            <th key={i} className="px-3 py-2 font-mono">{col}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {hiveResult.rows?.map((row: any[], rIdx: number) => (
                          <tr key={rIdx} className="hover:bg-white/[0.02] transition-colors">
                            {row.map((val: any, cIdx: number) => (
                              <td key={cIdx} className="px-3 py-1.5 font-mono text-xs text-gray-300">
                                {typeof val === "number"
                                  ? val.toLocaleString()
                                  : String(val)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Hive Explain Plan DAG */}
                  {hiveResult.explainPlan && (
                    <div className="p-3 bg-white/[0.02] rounded-xl border border-white/10 space-y-2">
                      <div className="text-xs text-gray-400   flex items-center justify-between">
                        <span>Hadoop MapReduce Execution DAG (Explain Plan)</span>
                        <span className="text-cyan-400">4 Pipeline Stages</span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        {hiveResult.explainPlan.map((stage: any, sIdx: number) => (
                          <div key={sIdx} className="p-2 rounded bg-white/[0.03] border border-white/10 space-y-1">
                            <div className="text-xs text-cyan-400 font-bold flex items-center gap-1">
                              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                              {stage.stageId}: {stage.operator}
                            </div>
                            <div className="text-xs text-gray-300 line-clamp-2 leading-tight">
                              {stage.description}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeWarehouseSubTab === "sqoop" && (
            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Layers className="h-4 w-4 text-purple-400" />
                    Apache Sqoop Bi-Directional ETL Pipelines
                  </h4>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Import relational tables into HDFS partitions or export computed analytics back to PostgreSQL.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={isSqoopRunning}
                    onClick={() => triggerSqoop("import", "influencers")}
                    className="px-3 py-1.5 bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 rounded-lg text-xs flex items-center gap-1.5 transition-all shadow-[0_0_10px_rgba(168,85,247,0.2)]"
                  >
                    {isSqoopRunning ? <RefreshCw className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                    Sqoop Import: Influencers
                  </button>
                  <button
                    type="button"
                    disabled={isSqoopRunning}
                    onClick={() => triggerSqoop("export", "influencers")}
                    className="px-3 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 rounded-lg text-xs flex items-center gap-1.5 transition-all"
                  >
                    Sqoop Export: Analytics
                  </button>
                </div>
              </div>

              {/* Status & Partition Counters */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-white/[0.02] rounded-lg border border-white/10 space-y-1">
                  <div className="text-xs text-gray-400 ">Input Splits (Mappers)</div>
                  <div className="text-lg font-bold text-purple-300">4 Mappers</div>
                  <div className="text-xs text-gray-400">part-m-00000 to part-m-00003</div>
                </div>
                <div className="p-3 bg-white/[0.02] rounded-lg border border-white/10 space-y-1">
                  <div className="text-xs text-gray-400 ">Target HDFS Path</div>
                  <div className="text-sm font-bold text-cyan-300 truncate">/user/trust/warehouse/influencers</div>
                  <div className="text-xs text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" /> _SUCCESS Verified
                  </div>
                </div>
                <div className="p-3 bg-white/[0.02] rounded-lg border border-white/10 space-y-1">
                  <div className="text-xs text-gray-400 ">Transfer Throughput</div>
                  <div className="text-lg font-bold text-emerald-400">
                    {sqoopStatus ? `${sqoopStatus.throughputRecordsSec} rec/sec` : "420.0 rec/sec"}
                  </div>
                  <div className="text-xs text-gray-400">
                    {sqoopStatus ? `${sqoopStatus.bytesTransferred} bytes transferred` : "Zero lock latency"}
                  </div>
                </div>
              </div>

              {sqoopStatus && (
                <div className="p-3 bg-white/[0.03] rounded-lg border border-purple-500/30 text-xs space-y-1.5">
                  <div className="text-purple-300 font-bold flex items-center justify-between">
                    <span>Job {sqoopStatus.jobId} - {sqoopStatus.status}</span>
                    <span className="text-gray-400 text-xs">{sqoopStatus.durationMs}ms duration</span>
                  </div>
                  <div className="text-xs text-gray-300">
                    Processed {sqoopStatus.recordsWritten} records across {sqoopStatus.splits?.length || 4} mapper splits.
                  </div>
                </div>
              )}
            </div>
          )}

          {activeWarehouseSubTab === "hdfs" && (
            <div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <div className="text-xs text-gray-300 flex items-center gap-2">
                  <Folder className="h-4 w-4 text-emerald-400" />
                  <span className="text-emerald-400 font-bold">HDFS /user/trust/warehouse/</span>
                </div>
                <button
                  type="button"
                  onClick={fetchHDFS}
                  className="text-xs text-gray-400 hover:text-white flex items-center gap-1"
                >
                  <RefreshCw className="h-3 w-3" /> Refresh
                </button>
              </div>

              <div className="max-h-48 overflow-y-auto custom-scrollbar">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="text-xs text-gray-400  border-b border-white/10">
                      <th className="py-1">Permission</th>
                      <th className="py-1">Owner</th>
                      <th className="py-1">Size</th>
                      <th className="py-1">Name</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] text-xs">
                    {hdfsNodes.length > 0 ? (
                      hdfsNodes.map((n, idx) => (
                        <tr key={idx} className="hover:bg-white/[0.02]">
                          <td className="py-1 font-mono text-gray-400">{n.isDirectory ? "d" : "-"}{n.permission}</td>
                          <td className="py-1 text-gray-400">{n.owner}</td>
                          <td className="py-1 font-mono text-cyan-300">{n.length} B</td>
                          <td className="py-1 flex items-center gap-1.5 text-white font-mono">
                            {n.isDirectory ? <Folder className="h-3 w-3 text-emerald-400" /> : <FileText className="h-3 w-3 text-cyan-400" />}
                            {n.name}{n.isDirectory ? "/" : ""}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-gray-400">
                          Loading HDFS partition metadata...
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Institutional Telemetry Breakdown Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2">
        {/* Metric 1: Authenticity */}
        <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.08] space-y-2">
          <div className="text-xs text-gray-400 font-mono flex items-center justify-between">
            <span>Authenticity Index</span>
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-white flex items-center justify-between">
            <span>{isSpikeActive ? "38%" : `${authenticityScore}%`}</span>
            <span
              className={`text-xs px-2 py-0.5 rounded border font-mono ${
                isSpikeActive
                  ? "bg-rose-500/10 text-rose-300 border-rose-500/30 font-bold"
                  : "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
              }`}
            >
              {isSpikeActive ? "Spike Risk" : "High Trust"}
            </span>
          </div>
          <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
            <div
              style={{ width: `${isSpikeActive ? 38 : authenticityScore}%` }}
              className={`h-full rounded-full transition-all duration-500 ${
                isSpikeActive ? "bg-rose-500" : "bg-emerald-400"
              }`}
            />
          </div>
        </div>

        {/* Metric 2: Bot Entropy */}
        <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.08] space-y-2">
          <div className="text-xs text-gray-400 font-mono flex items-center justify-between">
            <span>Suspicious Bot Entropy</span>
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-cyan-400 flex items-center justify-between">
            <span className={isSpikeActive ? "text-rose-400" : "text-cyan-400"}>
              {isSpikeActive ? "78.4%" : `${latestPacket.botRatio.toFixed(1)}%`}
            </span>
            <span
              className={`text-xs px-2 py-0.5 rounded border font-mono ${
                isSpikeActive
                  ? "bg-rose-500/10 text-rose-300 border-rose-500/30 font-bold"
                  : "bg-cyan-500/10 text-cyan-300 border border-cyan-500/30"
              }`}
            >
              {isSpikeActive ? "Filtered Ring" : "Clean Traffic"}
            </span>
          </div>
          <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
            <div
              style={{ width: `${isSpikeActive ? 78.4 : latestPacket.botRatio}%` }}
              className={`h-full rounded-full transition-all duration-500 ${
                isSpikeActive ? "bg-rose-500" : "bg-cyan-400"
              }`}
            />
          </div>
        </div>

        {/* Metric 3: Ingestion Stream Throughput */}
        <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.08] space-y-2">
          <div className="text-xs text-gray-400 font-mono flex items-center justify-between">
            <span>Stream Throughput</span>
            <Database className="h-3.5 w-3.5 text-purple-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-white flex items-center justify-between">
            <span>{(2480 + (tickCount % 20) * 14).toLocaleString()}</span>
            <span className="text-xs px-2 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/30 font-mono">
              pkt/sec
            </span>
          </div>
          <p className="text-xs text-gray-400 font-mono truncate">
            Edge nodes: 12 active · Latency 7.2ms
          </p>
        </div>

        {/* Metric 4: Projected ROMI */}
        <div className="p-4 rounded-xl bg-white/[0.02] border border-white/[0.08] space-y-2">
          <div className="text-xs text-gray-400 font-mono flex items-center justify-between">
            <span>ROMI Multiplier</span>
            <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-400 flex items-center justify-between">
            <span>{romiMultiplier}x</span>
            <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 font-mono">
              High Yield
            </span>
          </div>
          <p className="text-xs text-gray-400 font-mono truncate">
            Conversion yield per $1.00 USDC in vault
          </p>
        </div>
      </div>
    </div>
  );
}
