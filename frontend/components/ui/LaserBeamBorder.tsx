"use client";

import React from "react";

interface LaserBeamBorderProps {
  children: React.ReactNode;
  className?: string;
  /** Ignored. The animated border was removed; the prop stays so existing call sites keep compiling. */
  glowColor?: "emerald" | "cyan";
}

/** A static bordered surface (formerly an animated "laser" border). */
export function LaserBeamBorder({ children, className = "" }: LaserBeamBorderProps) {
  return (
    <div className={`rounded-2xl bg-[#14161c] border border-white/10 overflow-hidden ${className}`}>
      <div className="h-full w-full flex flex-col min-h-0">{children}</div>
    </div>
  );
}
