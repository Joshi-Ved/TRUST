"use client";

import React from "react";

interface ThreeDCardProps {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
  /** Ignored. The tilt effect was removed; the prop stays so existing call sites keep compiling. */
  maxRotation?: number;
}

/** A plain wrapper. Cards no longer tilt or glow: motion on every hover competes with the content. */
export function ThreeDCard({ children, className = "", onClick }: ThreeDCardProps) {
  return (
    <div onClick={onClick} className={`relative ${className}`}>
      {children}
    </div>
  );
}
