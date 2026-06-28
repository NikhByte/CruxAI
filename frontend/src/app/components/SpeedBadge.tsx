import React from "react";

interface SpeedBadgeProps {
  tokens: number;
  seconds: number;
  isVisible: boolean;
}

export function SpeedBadge({ tokens, seconds, isVisible }: SpeedBadgeProps) {
  if (!isVisible) return null;

  const tps = seconds > 0 ? Math.round(tokens / seconds) : 0;

  return (
    <div className="fixed top-4 right-4 bg-[#111116] border border-blue-500/50 shadow-[0_0_15px_rgba(59,130,246,0.3)] text-blue-400 font-mono text-sm px-4 py-2 rounded-full z-50 flex items-center gap-2">
      <span className="animate-pulse">⚡</span>
      <span>{tps} tok/s</span>
      <span className="text-gray-500 ml-2 border-l border-gray-700 pl-2">
        {Math.round(tokens)} tokens
      </span>
    </div>
  );
}
