import React from "react";

export const AGENT_THEMES = {
  advocate: { title: "Advocate", colorClass: "text-emerald-500", borderClass: "border-emerald-500", shadowClass: "shadow-emerald-500/20" },
  devils_advocate: { title: "Devil's Advocate", colorClass: "text-red-500", borderClass: "border-red-500", shadowClass: "shadow-red-500/20" },
  fact_checker: { title: "Fact Checker", colorClass: "text-amber-500", borderClass: "border-amber-500", shadowClass: "shadow-amber-500/20" },
  synthesizer: { title: "Synthesizer", colorClass: "text-purple-500", borderClass: "border-purple-500", shadowClass: "shadow-purple-500/20" },
};

function parseMarkdown(text: string, highlightClass: string) {
  // Regex to match **text**
  const parts = text.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className={highlightClass}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

interface AgentCardProps {
  agent: keyof typeof AGENT_THEMES;
  content: string;
  isStreaming: boolean;
  error?: string | null;
  isActive?: boolean;
  isSilent?: boolean;
  isSynthActive?: boolean;
  isFlashingRed?: boolean;
}

export function AgentCard({ agent, content, isStreaming, error, isActive, isSilent, isSynthActive, isFlashingRed }: AgentCardProps) {
  const theme = AGENT_THEMES[agent];
  
  // Base glow when streaming text, but intense glow when speaking (isActive)
  const isGlowing = isStreaming || isActive;
  const glow = isGlowing ? `shadow-[0_0_20px_${theme.shadowClass.split('-')[1]}]` : "";
  // Steady calm glow for fact checker, rapid alternate pulse for others during crosstalk
  const borderPulse = (isActive && !isSilent && agent !== 'fact_checker') ? "animate-pulse" : "";
  const dim = (isSynthActive && agent !== "synthesizer") ? "opacity-20" : "opacity-100";
  
  const borderColor = isFlashingRed ? "border-red-600 shadow-[0_0_30px_rgba(220,38,38,0.8)] transition-none" : `${theme.borderClass} ${glow} transition-all duration-300`;

  return (
    <div className={`relative flex flex-col bg-[#111116] border-t-4 ${borderColor} ${borderPulse} rounded-lg p-5 ${dim}`}>
      <div className="flex justify-between items-center mb-3">
        <h3 className={`font-space text-lg font-bold uppercase tracking-wider ${theme.colorClass}`}>
          {theme.title}
        </h3>
        
        {/* Waveform Bars */}
        <div className="flex items-end gap-1 h-4">
          {[1, 2, 3].map((i) => (
            <div 
              key={i} 
              className={`w-1 bg-current ${theme.colorClass} transition-all duration-75`}
              style={{
                height: isActive && !isSilent ? `${Math.random() * 100}%` : '10%',
                animation: isActive && !isSilent ? `pulse ${0.3 + (i * 0.1)}s infinite alternate` : 'none'
              }}
            />
          ))}
        </div>
      </div>
      <div className="font-mono text-sm text-gray-300 leading-relaxed whitespace-pre-wrap flex-grow">
        {error ? (
          <span className="text-red-400 font-bold">{error}</span>
        ) : (
          <>
            {parseMarkdown(content, theme.colorClass)}
            {isStreaming && (
              <span className={`inline-block w-2 h-4 ml-1 bg-current animate-pulse ${theme.colorClass}`} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
