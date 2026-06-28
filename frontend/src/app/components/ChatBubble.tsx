import React, { useState, useEffect } from "react";

export const AGENT_THEMES = {
  advocate: { title: "Advocate", colorClass: "text-emerald-500", borderClass: "border-emerald-500", shadowClass: "shadow-emerald-500/20" },
  devils_advocate: { title: "Devil's Advocate", colorClass: "text-red-500", borderClass: "border-red-500", shadowClass: "shadow-red-500/20" },
  fact_checker: { title: "Fact Checker", colorClass: "text-amber-500", borderClass: "border-amber-500", shadowClass: "shadow-amber-500/20" },
  synthesizer: { title: "Synthesizer", colorClass: "text-purple-500", borderClass: "border-purple-500", shadowClass: "shadow-purple-500/20" },
};

interface ChatBubbleProps {
  agent: string;
  content: string;
  isStreaming?: boolean;
}

export function ChatBubble({ agent, content, isStreaming }: ChatBubbleProps) {
  const theme = AGENT_THEMES[agent as keyof typeof AGENT_THEMES];

  // Typewriter Effect State
  const [displayedContent, setDisplayedContent] = useState("");
  const [currentIndex, setCurrentIndex] = useState(0);

  useEffect(() => {
    if (currentIndex < content.length) {
      let baseDelay = 45;
      if (agent === 'advocate') baseDelay = 42;
      else if (agent === 'devils_advocate') baseDelay = 40;
      else if (agent === 'synthesizer') baseDelay = 45;
      else if (agent === 'fact_checker') baseDelay = 45;

      let delay = baseDelay;
      const nextChar = content[currentIndex];
      
      if (nextChar === ',') delay = baseDelay + 80;
      else if (nextChar === '.' || nextChar === '!' || nextChar === '?') delay = baseDelay + 150;
      else if (nextChar === '—' || (nextChar === '-' && content[currentIndex + 1] === '-')) delay = baseDelay + 200;
      else if (nextChar === '\n') delay = baseDelay + 300;
      else if (Math.random() < 0.1) delay = baseDelay + 20;

      const timeout = setTimeout(() => {
        setDisplayedContent(prev => prev + nextChar);
        setCurrentIndex(prev => prev + 1);
      }, delay);
      
      return () => clearTimeout(timeout);
    }
  }, [content, currentIndex, isStreaming]);

  if (agent === "synthesizer") {
    return (
      <div className={`w-full bg-[#1a1a24] border border-purple-500/50 rounded-lg p-6 my-6 shadow-[0_0_30px_rgba(168,85,247,0.15)]`}>
        <div className="flex items-center gap-3 mb-4 border-b border-purple-500/20 pb-3">
          <div className="text-2xl">🧠</div>
          <h3 className="font-space text-xl font-bold uppercase tracking-widest text-purple-400">
            Final Verdict
          </h3>
          {isStreaming && currentIndex < content.length && (
            <div className="ml-auto flex gap-1">
              <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" style={{animationDelay: "0ms"}}></span>
              <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" style={{animationDelay: "150ms"}}></span>
              <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" style={{animationDelay: "300ms"}}></span>
            </div>
          )}
        </div>
        <p className="font-sans text-gray-200 text-lg leading-relaxed whitespace-pre-wrap">
          {displayedContent}
          {(isStreaming || currentIndex < content.length) && <span className="inline-block w-2 h-4 ml-1 bg-purple-400 animate-pulse" />}
        </p>
      </div>
    );
  }

  let alignment = "justify-start";
  let bubbleStyle = "border-l-4 rounded-r-2xl rounded-bl-2xl";
  let nameAlign = "text-left";
  
  if (agent === "devils_advocate") {
    alignment = "justify-end";
    bubbleStyle = "border-r-4 rounded-l-2xl rounded-br-2xl";
    nameAlign = "text-right flex-row-reverse";
  } else if (agent === "fact_checker") {
    alignment = "justify-center";
    bubbleStyle = "border-b-4 rounded-2xl w-3/4 mx-auto";
    nameAlign = "justify-center";
  }

  return (
    <div className={`flex w-full my-4 ${alignment} animate-slide-up`}>
      <div className={`max-w-[80%] bg-[#15151c] p-5 shadow-lg ${bubbleStyle} ${theme.borderClass}`}>
        <div className={`flex items-center gap-2 mb-2 ${nameAlign}`}>
          <span className="text-xl">
            {agent === 'advocate' ? '🟢' : agent === 'devils_advocate' ? '🔴' : '🟡'}
          </span>
          <span className={`font-space text-sm font-bold uppercase tracking-wider ${theme.colorClass}`}>
            {theme.title}
          </span>
          {(isStreaming || currentIndex < content.length) && (
            <span className={`w-2 h-2 rounded-full bg-current ${theme.colorClass} animate-pulse ml-2`} />
          )}
        </div>
        <p className="font-sans text-gray-300 text-lg leading-relaxed whitespace-pre-wrap">
          {displayedContent}
          {(isStreaming || currentIndex < content.length) && <span className={`inline-block w-2 h-4 ml-1 bg-current ${theme.colorClass} animate-pulse`} />}
        </p>
      </div>
    </div>
  );
}
