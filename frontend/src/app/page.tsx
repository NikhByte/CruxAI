"use client";

import { useState, useRef, useEffect } from "react";
import { submitDebate, SSEEvent, AgentType } from "../lib/stream";
import { liveVoice } from "../lib/voice";

type Message = {
  id: number;
  agent: AgentType;
  content: string;
  isStreaming: boolean;
};

type DisplayItem = 
  | { type: "round"; id: number; advocate?: Message; devils_advocate?: Message; fact_checker?: Message }
  | { type: "objection"; id: number; content: string };

const ROMAN_NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

const VerdictStamp = ({ verdict }: { verdict: "VERIFIED" | "DISPUTED" | "UNCERTAIN" }) => {
  const colors = {
    VERIFIED: "border-[#1B2A4A] text-[#1B2A4A] bg-[#1B2A4A]/5 dark:border-emerald-500 dark:text-emerald-500 dark:bg-emerald-500/5",
    DISPUTED: "border-[#8B1A1A] text-[#8B1A1A] bg-[#8B1A1A]/5 dark:border-red-500 dark:text-red-500 dark:bg-red-500/5",
    UNCERTAIN: "border-[#C59B27] text-[#C59B27] bg-[#C59B27]/5 dark:border-amber-500 dark:text-amber-500 dark:bg-amber-500/5",
  };
  return (
    <div className={`verdict-stamp border-3 px-4 py-1.5 font-editorial font-black text-sm tracking-widest ${colors[verdict]} transform -rotate-12 inline-block select-none pointer-events-none`}>
      {verdict}
    </div>
  );
};

const GavelIcon = ({ className = "" }: { className?: string }) => (
  <svg className={`${className}`} viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.5">
    <path d="M12 50h40M16 54h32" strokeLinecap="round" />
    <rect x="24" y="12" width="16" height="28" rx="2" transform="rotate(45 32 26)" fill="none" />
    <line x1="22" y1="16" x2="42" y2="36" />
    <line x1="28" y1="30" x2="8" y2="50" strokeWidth="3.5" strokeLinecap="round" />
  </svg>
);

export default function Home() {
  const [claim, setClaim] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const useMock = false;
  const [modelName, setModelName] = useState("gemma-4-31b");
  const [liveSpeed, setLiveSpeed] = useState<number | null>(null);
  const [theme, setTheme] = useState<"broadsheet" | "cybercourt">("cybercourt");
  
  // Dynamic telemetry log state
  const [logs, setLogs] = useState<string[]>([]);
  // Jury Stances state
  const [jurorStances, setJurorStances] = useState({ scholar: 0, realist: 0, skeptic: 0 });
  const [verdictData, setVerdictData] = useState<{ verdict: string; summary: string } | null>(null);
  const [showObjectionModal, setShowObjectionModal] = useState(false);
  const [objectionText, setObjectionText] = useState("");

  const streamStartRef = useRef<number | null>(null);
  const tokenCountRef = useRef<number>(0);
  
  const [messages, setMessages] = useState<Message[]>([]);
  const [isDebating, setIsDebating] = useState(false);
  const [thinkingAgent, setThinkingAgent] = useState<AgentType | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gavelActive, setGavelActive] = useState(false);

  const [autoAdvance, setAutoAdvance] = useState(true);
  const [isWaitingForUser, setIsWaitingForUser] = useState(false);
  const [nextActionType, setNextActionType] = useState<"cross_examine_devils" | "cross_examine_advocate" | "demand_ruling" | "view_verdict" | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const bufferedEventsRef = useRef<SSEEvent[]>([]);
  
  const isWaitingForUserRef = useRef(false);
  const autoAdvanceRef = useRef(true);
  const isStartingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    autoAdvanceRef.current = autoAdvance;
  }, [autoAdvance]);

  useEffect(() => {
    isWaitingForUserRef.current = isWaitingForUser;
  }, [isWaitingForUser]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinkingAgent, isWaitingForUser]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setImageFile(file);
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
    }
  };

  const handleMuteToggle = () => {
    setIsMuted(!isMuted);
    liveVoice.setMuted(!isMuted);
  };

  const triggerGavelStrike = () => {
    setGavelActive(true);
    setTimeout(() => {
      setGavelActive(false);
    }, 600);
  };

  const resetDebate = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setMessages([]);
    setLiveSpeed(null);
    setJurorStances({ scholar: 0, realist: 0, skeptic: 0 });
    setVerdictData(null);
    setLogs([]);
    streamStartRef.current = null;
    tokenCountRef.current = 0;
    setThinkingAgent(null);
    setError(null);
    setIsDebating(false);
    isStartingRef.current = false;
    liveVoice.stopAll();

    setIsWaitingForUser(false);
    isWaitingForUserRef.current = false;
    setNextActionType(null);
    bufferedEventsRef.current = [];
  };

  const processEvent = (event: SSEEvent) => {
    if (event.type === "metadata") {
      setModelName(event.model);
      setLogs(prev => [...prev, `[SYSTEM] Model active: ${event.model.toUpperCase()}`]);
    } else if (event.type === "turn_start" || event.type === "synthesis_start") {
      setThinkingAgent(null);
      liveVoice.flush();
      
      streamStartRef.current = Date.now();
      tokenCountRef.current = 0;

      const agent = event.type === "synthesis_start" ? "synthesizer" : (event.type === "turn_start" ? event.agent : "synthesizer");
      if (agent === "user_objection") return;

      setThinkingAgent(agent);
      setLogs(prev => [...prev, `[TRIAL] Turn started: ${agent.toUpperCase()}`]);

      setMessages(prev => {
        const nextId = prev.length + 1;
        return [...prev, { id: nextId, agent, content: "", isStreaming: true }];
      });
    } else if (event.type === "token") {
      if (event.agent === "user_objection") return;

      setMessages(prev => {
        const newMessages = [...prev];
        const lastMsgIndex = newMessages.length - 1;
        if (lastMsgIndex >= 0) {
          newMessages[lastMsgIndex] = {
            ...newMessages[lastMsgIndex],
            content: newMessages[lastMsgIndex].content + event.content
          };
        }
        return newMessages;
      });
      liveVoice.appendStream(event.agent, event.content);

      tokenCountRef.current += 1;
      if (streamStartRef.current !== null) {
        const elapsed = (Date.now() - streamStartRef.current) / 1000;
        if (elapsed > 0.05) {
          const speed = tokenCountRef.current / elapsed;
          setLiveSpeed(speed);
        }
      }
    } else if (event.type === "juror_update") {
      setJurorStances(prev => {
        const scholarDelta = event.scores.scholar || 0;
        const realistDelta = event.scores.realist || 0;
        const skepticDelta = event.scores.skeptic || 0;
        return {
          scholar: Math.min(100, Math.max(-100, prev.scholar + scholarDelta)),
          realist: Math.min(100, Math.max(-100, prev.realist + realistDelta)),
          skeptic: Math.min(100, Math.max(-100, prev.skeptic + skepticDelta)),
        };
      });
      setLogs(prev => [
        ...prev, 
        `[JURY] Persuasion Shift: Scholar (${event.scores.scholar >= 0 ? "+" : ""}${event.scores.scholar}), Realist (${event.scores.realist >= 0 ? "+" : ""}${event.scores.realist}), Skeptic (${event.scores.skeptic >= 0 ? "+" : ""}${event.scores.skeptic})`
      ]);
    } else if (event.type === "turn_end") {
      if (event.agent === "user_objection") return;

      liveVoice.flush();
      streamStartRef.current = null;
      setThinkingAgent(null);
      setMessages(prev => {
        const newMessages = [...prev];
        const lastMsgIndex = newMessages.length - 1;
        if (lastMsgIndex >= 0) {
          newMessages[lastMsgIndex] = {
            ...newMessages[lastMsgIndex],
            isStreaming: false
          };
        }
        return newMessages;
      });
      setLogs(prev => [...prev, `[SYSTEM] Statement logged for ${event.agent.toUpperCase()}`]);

      if (!autoAdvanceRef.current) {
        const currentAgent = event.agent;
        if (currentAgent === "advocate") {
          setNextActionType("cross_examine_devils");
        } else if (currentAgent === "devils_advocate") {
          setNextActionType("demand_ruling");
        } else if (currentAgent === "fact_checker") {
          setMessages(prev => {
            const factCount = prev.filter(m => m.agent === "fact_checker").length;
            if (factCount < 3) {
              setNextActionType("cross_examine_advocate");
            } else {
              setNextActionType("view_verdict");
            }
            return prev;
          });
        }
        setIsWaitingForUser(true);
        isWaitingForUserRef.current = true;

        if (currentAgent === "fact_checker") {
          triggerGavelStrike();
        }
      } else {
        if (event.agent === "fact_checker") {
          triggerGavelStrike();
        }
      }
    } else if (event.type === "thinking") {
      setThinkingAgent(event.agent);
    } else if (event.type === "complete") {
      liveVoice.flush();
      setIsDebating(false);
      isStartingRef.current = false;
      setThinkingAgent(null);
      setLogs(prev => [...prev, `[TRIAL] Trial concluded. Sentence recorded.`]);
    } else if (event.type === "verdict_summary") {
      setVerdictData({
        verdict: event.verdict,
        summary: event.summary
      });
      setLogs(prev => [...prev, `[JUDGMENT] Verdict: ${event.verdict} - ${event.summary}`]);
    } else if (event.type === "error") {
      if (event.message.includes("aborted")) return;
      setError(event.message);
      setIsDebating(false);
      isStartingRef.current = false;
      setThinkingAgent(null);
      setLogs(prev => [...prev, `[ERROR] Trial aborted: ${event.message}`]);
    }
  };

  const handleProceed = () => {
    setIsWaitingForUser(false);
    isWaitingForUserRef.current = false;
    setNextActionType(null);

    if (nextActionType === "demand_ruling") {
      triggerGavelStrike();
    }

    const eventsToProcess = [...bufferedEventsRef.current];
    bufferedEventsRef.current = [];

    for (const evt of eventsToProcess) {
      if (isWaitingForUserRef.current) {
        bufferedEventsRef.current.push(evt);
      } else {
        processEvent(evt);
      }
    }
  };

  const startDebate = () => {
    if (!claim.trim() || isDebating || isStartingRef.current) return;
    isStartingRef.current = true;
    
    liveVoice.unlock();
    resetDebate();
    setIsDebating(true);
    setLogs(["[SYSTEM] Tribunal created.", "[SYSTEM] Awaiting prosecution opening argument..."]);
    
    abortControllerRef.current = new AbortController();

    submitDebate(claim, imageFile, useMock, (event: SSEEvent) => {
      if (isWaitingForUserRef.current) {
        bufferedEventsRef.current.push(event);
        return;
      }
      processEvent(event);
    }, abortControllerRef.current.signal);
  };

  const submitUserObjection = () => {
    if (!objectionText.trim() || isDebating) return;
    
    const objText = objectionText.trim();
    setObjectionText("");
    setShowObjectionModal(false);
    setIsWaitingForUser(false);
    isWaitingForUserRef.current = false;
    setNextActionType(null);

    const nextId = messages.length + 1;
    const updatedMessages = [...messages, { id: nextId, agent: "user_objection" as AgentType, content: objText, isStreaming: false }];
    setMessages(updatedMessages);
    setLogs(prev => [...prev, `[USER] Raised counsel objection: "${objText}"`]);

    bufferedEventsRef.current = [];

    setIsDebating(true);
    abortControllerRef.current = new AbortController();

    const historyPayload = JSON.stringify(
      messages.map(m => ({ agent: m.agent, content: m.content }))
    );

    submitDebate(claim, imageFile, useMock, (event: SSEEvent) => {
      if (isWaitingForUserRef.current) {
        bufferedEventsRef.current.push(event);
        return;
      }
      processEvent(event);
    }, abortControllerRef.current.signal, historyPayload, objText);
  };

  const getFactCheckerVerdict = (content: string): "VERIFIED" | "DISPUTED" | "UNCERTAIN" => {
    const lower = content.toLowerCase();
    if (lower.includes("verified") || lower.includes("true") || lower.includes("correct") || lower.includes("valid") || lower.includes("✅")) {
      return "VERIFIED";
    }
    if (lower.includes("false") || lower.includes("disputed") || lower.includes("incorrect") || lower.includes("untrue") || lower.includes("lie")) {
      return "DISPUTED";
    }
    return "UNCERTAIN";
  };

  // Group messages for bottom chronological ledger
  const displayItems: DisplayItem[] = [];
  let currentRound: { type: "round"; id: number; advocate?: Message; devils_advocate?: Message; fact_checker?: Message } | null = null;
  let itemIdCounter = 0;

  const synthesizerMsg = messages.find(m => m.agent === "synthesizer");
  const roundMessages = messages.filter(m => m.agent !== "synthesizer");

  for (const msg of roundMessages) {
    if (msg.agent === "user_objection") {
      if (currentRound) {
        displayItems.push(currentRound);
        currentRound = null;
      }
      displayItems.push({ type: "objection", id: itemIdCounter++, content: msg.content });
    } else {
      if (!currentRound) {
        currentRound = { type: "round", id: itemIdCounter++, advocate: undefined, devils_advocate: undefined, fact_checker: undefined };
      }
      if (msg.agent === "advocate") {
        currentRound.advocate = msg;
      } else if (msg.agent === "devils_advocate") {
        currentRound.devils_advocate = msg;
      } else if (msg.agent === "fact_checker") {
        currentRound.fact_checker = msg;
        displayItems.push(currentRound);
        currentRound = null;
      }
    }
  }
  if (currentRound) {
    displayItems.push(currentRound);
  }

  // Calculate jury aggregates
  const aggregateScore = (jurorStances.scholar + jurorStances.realist + jurorStances.skeptic) / 3;

  const getJuryVerdictLabel = () => {
    if (aggregateScore > 8) return "PROSECUTION LEADING — SYSTEM VERIFIED";
    if (aggregateScore < -8) return "DEFENCE LEADING — ARGUMENT REJECTED";
    return "EQUAL STANDING — TRIBUNAL UNRESOLVED";
  };

  // Get active statements for bento boxes
  const latestAdvocate = roundMessages.filter(m => m.agent === "advocate").pop();
  const latestDevils = roundMessages.filter(m => m.agent === "devils_advocate").pop();
  const latestFact = roundMessages.filter(m => m.agent === "fact_checker").pop();

  return (
    <div className={`theme-${theme} min-h-screen bg-[var(--background)] text-[var(--foreground)] p-8 paper-texture selection:bg-[#C9A84C]/30 transition-all duration-300 ${gavelActive ? 'animate-shake' : ''}`}>
      <div className="max-w-5xl mx-auto">
        <header className="mb-10 text-center border-b-4 border-double border-[var(--foreground)] pb-6 pt-4">
          <h1 className="text-5xl md:text-7xl font-editorial font-extrabold uppercase tracking-widest text-[var(--foreground)] select-none">
            {theme === "broadsheet" ? "THE CRUXAI JOURNAL" : "CRUXAI // ARENA TERMINAL"}
          </h1>
          <div className="flex justify-between items-center text-xs uppercase tracking-widest font-mono text-[var(--foreground)]/70 border-t border-[var(--divider-color)] mt-4 pt-2">
            <span>LITIGATION TRANSCRIPT NO. 1048</span>
            <span>OXFORD DEBATING CHAMBER</span>
            {isDebating ? (
              <span className="text-[var(--color-devils)] font-bold animate-slow-pulse">STATUS: IN SESSION</span>
            ) : (
              <span>STATUS: RECESS</span>
            )}
          </div>
        </header>

        {/* Control Panel */}
        <div className="flex flex-wrap justify-between items-center border-b border-[var(--divider-color)] pb-4 mb-8 text-xs font-mono uppercase tracking-wider text-[var(--foreground)]">
          <div className="flex items-center gap-6">
            <span className="flex items-center gap-2">
              ESTIMATED PACING: 1,500 TOKENS/SEC
            </span>
            <span className="flex items-center gap-1.5 font-bold text-emerald-500/80 bg-emerald-500/10 px-2 py-0.5 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              LIVE SESSION
            </span>
          </div>
          <div className="flex items-center gap-4 mt-2 sm:mt-0">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input 
                type="checkbox"
                checked={autoAdvance}
                onChange={(e) => setAutoAdvance(e.target.checked)}
                className="accent-[var(--foreground)] rounded cursor-pointer"
              />
              <span>AUTO-ADVANCE</span>
            </label>
            <span className="text-[var(--foreground)]/30">|</span>
            <button 
              onClick={() => setTheme(theme === "broadsheet" ? "cybercourt" : "broadsheet")}
              className="border border-[var(--divider-color)] px-3 py-1 bg-[var(--card-bg)] hover:bg-[var(--foreground)]/5 active:scale-[0.98] transition-all text-xs font-mono select-none"
            >
              THEME: {theme.toUpperCase()}
            </button>
            <span className="text-[var(--foreground)]/30">|</span>
            <span className="text-[var(--foreground)]/60 font-bold flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#2ECC71] animate-pulse" />
              {modelName.toUpperCase()} 
              {liveSpeed !== null && ` @ ${liveSpeed.toFixed(0)} T/S`}
            </span>
            <span className="text-[var(--foreground)]/30">|</span>
            <button 
              onClick={handleMuteToggle}
              className="hover:underline hover:text-[var(--color-fact-text)] active:scale-[0.98] transition-all"
            >
              {isMuted ? "PLAY AUDIO" : "MUTE AUDIO"}
            </button>
            <span className="text-[var(--foreground)]/30">|</span>
            <button 
              onClick={resetDebate}
              className="hover:text-[var(--color-devils)] active:scale-[0.98] transition-all"
            >
              RESET ENVIRONMENT
            </button>
          </div>
        </div>

        {!isDebating && messages.length === 0 ? (
          <div className="max-w-2xl mx-auto border-2 border-[var(--foreground)] p-8 bg-[var(--card-bg)] shadow-sm mb-12 animate-fade-in">
            <div className="border-b border-[var(--divider-color)] pb-4 mb-6">
              <h3 className="font-editorial text-xl font-bold uppercase tracking-widest text-[var(--foreground)]">
                SUBMIT A CASE FOR ADJUDICATION
              </h3>
              <p className="text-xs font-mono text-[var(--foreground)]/60 uppercase tracking-wide mt-1">
                Formulate a clear statement or assertion to be cross-examined by the council.
              </p>
            </div>
            
            <div className="space-y-6">
              <div>
                <textarea
                  value={claim}
                  onChange={(e) => setClaim(e.target.value)}
                  placeholder="State your claim here (e.g., 'Artificial general intelligence will render standard legal structures obsolete')"
                  className="w-full bg-[var(--background)] border border-[var(--divider-color)] p-4 text-base focus:outline-none focus:border-[var(--foreground)] font-serif placeholder:text-gray-400 min-h-[120px] resize-none text-[var(--foreground)]"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
                <div className="w-full sm:w-auto">
                  <input
                    type="file"
                    accept="image/*, application/pdf, text/plain"
                    onChange={handleImageUpload}
                    className="hidden"
                    id="image-upload"
                  />
                  <label
                    htmlFor="image-upload"
                    className="flex items-center justify-center border border-dashed border-[var(--divider-color)] hover:border-[var(--foreground)] px-6 py-3 cursor-pointer text-xs font-mono uppercase tracking-wider text-[var(--foreground)]/70 hover:bg-[var(--foreground)]/5 transition-all active:scale-[0.98] text-center"
                  >
                    {previewUrl ? 'Exhibit A Attached (Change)' : '+ Attach Exhibit A (PDF, Text, Image)'}
                  </label>
                </div>

                <button
                  onClick={startDebate}
                  disabled={!claim.trim() || isDebating}
                  className="w-full sm:w-auto bg-[var(--foreground)] text-[var(--background)] font-editorial font-bold uppercase tracking-widest text-sm px-8 py-3.5 border border-[var(--foreground)] hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed transition-all"
                >
                  IGNITE DEBATE
                </button>
              </div>

              {previewUrl && (
                <div className="relative w-40 h-40 border border-[var(--divider-color)] mt-4 p-2 bg-[var(--card-bg)] flex items-center justify-center">
                  {imageFile?.type.startsWith("image/") ? (
                    <img src={previewUrl} alt="Preview" className="w-full h-full object-contain" />
                  ) : (
                    <div className="text-center font-mono text-xs text-[var(--foreground)]/60">
                      DOCUMENT EXHIBIT
                      <div className="text-[10px] mt-1 truncate max-w-[120px]">{imageFile?.name}</div>
                    </div>
                  )}
                  <button 
                    onClick={() => { setImageFile(null); setPreviewUrl(null); }}
                    className="absolute -top-2 -right-2 bg-[var(--foreground)] text-[var(--background)] w-6 h-6 rounded-full flex items-center justify-center text-xs hover:bg-red-700 active:scale-[0.98] transition-colors"
                  >
                    X
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="pb-32">
            <div className="border-t-4 border-b-4 border-[var(--foreground)] py-6 px-4 mb-10 text-center bg-[var(--card-bg)]">
              <span className="text-xs font-mono uppercase tracking-widest text-[var(--foreground)]/50">THE DISPUTED STATEMENT</span>
              <h2 className="text-2xl md:text-3xl font-editorial font-bold mt-2 text-[var(--foreground)] italic">
                {"\""}{claim}{"\""}
              </h2>
            </div>
            
            {error && (
              <div className="border-2 border-[var(--color-devils)] bg-[var(--color-devils-bg)] text-[var(--color-devils)] p-4 mb-8 text-center font-mono text-xs uppercase tracking-widest">
                {error}
              </div>
            )}

            {/* Dynamic Bento Telemetry Dashboard */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mt-8">
              
              {/* Left Sidebar Telemetry */}
              <div className="lg:col-span-1 space-y-6">
                
                {/* Case Details */}
                <div className="p-1.5 rounded-[2rem] border border-[var(--divider-color)] bg-[var(--foreground)]/5 shadow-md animate-fade-in">
                  <div className="rounded-[calc(2rem-0.375rem)] p-5 bg-[var(--card-bg)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)] text-[var(--foreground)]">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--foreground)]/50 block mb-2">CASE FILE</span>
                    <h3 className="font-editorial text-base font-bold text-[var(--foreground)] italic leading-snug mb-4">
                      {"\""}{claim}{"\""}
                    </h3>
                    
                    {imageFile && (
                      <div className="border border-[var(--divider-color)] p-3 bg-[var(--background)] flex items-center justify-center rounded mb-4">
                        {imageFile?.type.startsWith("image/") ? (
                          <img src={previewUrl || ""} alt="Exhibit" className="max-h-24 object-contain" />
                        ) : (
                          <div className="text-center font-mono text-[10px] text-[var(--foreground)]/60">
                            EXHIBIT A: {imageFile.name}
                          </div>
                        )}
                      </div>
                    )}
                    
                    <div className="flex justify-between items-center text-[10px] font-mono text-[var(--foreground)]/60 pt-2 border-t border-[var(--divider-color)]/20">
                      <span>LITIGATOR ID: CEREBRAS</span>
                      <span>MDL: {modelName.toUpperCase()}</span>
                    </div>
                  </div>
                </div>

                {/* Jury persuasion gauges */}
                <div className="p-1.5 rounded-[2rem] border border-[var(--divider-color)] bg-[var(--foreground)]/5 shadow-md animate-fade-in">
                  <div className="rounded-[calc(2rem-0.375rem)] p-5 bg-[var(--card-bg)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)] text-[var(--foreground)]">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--foreground)]/50 block mb-3">JURY PERSUASION BENCH</span>
                    
                    <div className="relative w-full h-5 bg-[var(--background)] border border-[var(--divider-color)] rounded-full overflow-hidden flex items-center mb-6">
                      <div className="absolute left-1/2 top-0 bottom-0 w-0.5 border-l border-dashed border-[var(--foreground)]/30 z-10" />
                      <div 
                        className="h-full bg-gradient-to-r from-[var(--color-advocate)] to-[var(--color-advocate)]/60 transition-all duration-500 ease-out"
                        style={{ width: `${50 + aggregateScore / 2}%` }}
                      />
                      <div 
                        className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[var(--foreground)] border border-[var(--background)] shadow-md transition-all duration-500 ease-out z-20"
                        style={{ left: `calc(${50 + aggregateScore / 2}% - 7px)` }}
                      />
                    </div>

                    <div className="space-y-4 font-mono text-xs">
                      {/* Scholar */}
                      <div className="flex flex-col">
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-[10px] tracking-wider uppercase">Dr. Vance (Scholar)</span>
                          <span className={jurorStances.scholar > 0 ? "text-[var(--color-advocate)]" : jurorStances.scholar < 0 ? "text-[var(--color-devils)]" : ""}>
                            {jurorStances.scholar > 0 ? `+${jurorStances.scholar.toFixed(0)}` : jurorStances.scholar.toFixed(0)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[var(--background)] border border-[var(--divider-color)] rounded-full overflow-hidden relative">
                          <div 
                            className="absolute top-0 bottom-0 bg-[var(--color-advocate)] transition-all duration-500"
                            style={{ 
                              left: jurorStances.scholar >= 0 ? "50%" : `calc(50% - ${Math.abs(jurorStances.scholar) / 2}%)`,
                              width: `${Math.abs(jurorStances.scholar) / 2}%`
                            }}
                          />
                        </div>
                      </div>

                      {/* Realist */}
                      <div className="flex flex-col">
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-[10px] tracking-wider uppercase">M. Kane (Realist)</span>
                          <span className={jurorStances.realist > 0 ? "text-[var(--color-advocate)]" : jurorStances.realist < 0 ? "text-[var(--color-devils)]" : ""}>
                            {jurorStances.realist > 0 ? `+${jurorStances.realist.toFixed(0)}` : jurorStances.realist.toFixed(0)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[var(--background)] border border-[var(--divider-color)] rounded-full overflow-hidden relative">
                          <div 
                            className="absolute top-0 bottom-0 bg-[var(--color-advocate)] transition-all duration-500"
                            style={{ 
                              left: jurorStances.realist >= 0 ? "50%" : `calc(50% - ${Math.abs(jurorStances.realist) / 2}%)`,
                              width: `${Math.abs(jurorStances.realist) / 2}%`
                            }}
                          />
                        </div>
                      </div>

                      {/* Skeptic */}
                      <div className="flex flex-col">
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-[10px] tracking-wider uppercase">S. Thorne (Skeptic)</span>
                          <span className={jurorStances.skeptic > 0 ? "text-[var(--color-advocate)]" : jurorStances.skeptic < 0 ? "text-[var(--color-devils)]" : ""}>
                            {jurorStances.skeptic > 0 ? `+${jurorStances.skeptic.toFixed(0)}` : jurorStances.skeptic.toFixed(0)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[var(--background)] border border-[var(--divider-color)] rounded-full overflow-hidden relative">
                          <div 
                            className="absolute top-0 bottom-0 bg-[var(--color-advocate)] transition-all duration-500"
                            style={{ 
                              left: jurorStances.skeptic >= 0 ? "50%" : `calc(50% - ${Math.abs(jurorStances.skeptic) / 2}%)`,
                              width: `${Math.abs(jurorStances.skeptic) / 2}%`
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* System Logs */}
                <div className="p-1.5 rounded-[2rem] border border-[var(--divider-color)] bg-[var(--foreground)]/5 shadow-md animate-fade-in">
                  <div className="rounded-[calc(2rem-0.375rem)] p-4 bg-[#050508] text-[#39ff14] font-mono text-[10px] h-48 overflow-y-auto border border-green-500/10 shadow-[inset_0_1px_1px_rgba(0,0,0,0.4)]">
                    <span className="block text-[var(--foreground)]/40 border-b border-green-500/10 pb-1 mb-2 font-bold tracking-widest">
                      SYSTEM_LOG_STREAM:
                    </span>
                    <div className="space-y-1.5 scrollbar-thin">
                      {logs.map((log, idx) => (
                        <div key={idx} className="truncate">
                          {log}
                        </div>
                      ))}
                      {logs.length === 0 && <div className="text-gray-600 italic">No logs populated...</div>}
                    </div>
                  </div>
                </div>
              </div>

              {/* Center Arena Courtroom Bench */}
              <div className="lg:col-span-2 space-y-6">
                
                {/* Side by side Advocate & Devil's Advocate */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  
                  {/* Prosecutor Card */}
                  <div className={`p-1.5 rounded-[2rem] border border-[var(--divider-color)] bg-[var(--foreground)]/5 transition-all duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                    thinkingAgent === "advocate" ? "ring-1 ring-[var(--color-advocate)] shadow-[0_0_20px_var(--color-advocate-border)] bg-[var(--color-advocate)]/5" : ""
                  }`}>
                    <div className="rounded-[calc(2rem-0.375rem)] p-5 bg-[var(--card-bg)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)]">
                      <div className="flex items-center justify-between border-b border-[var(--color-advocate-border)] pb-2 mb-3">
                        <span className="font-editorial text-xs font-black uppercase tracking-widest text-[var(--color-advocate)]">
                          PROSECUTION COUNSEL
                        </span>
                        {thinkingAgent === "advocate" && theme === "cybercourt" && (
                          <div className="flex items-end gap-0.5 h-3">
                            {[1, 2, 3, 4].map((i) => (
                              <div 
                                key={i} 
                                className="w-0.5 bg-[var(--color-advocate)] animate-soundwave"
                                style={{ animationDelay: `${i * 0.15}s` }}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                      
                      <div className="min-h-[140px] text-sm leading-relaxed text-[var(--foreground)]">
                        {latestAdvocate ? (
                          <p className="whitespace-pre-wrap">
                            {latestAdvocate.content}
                            {latestAdvocate.isStreaming && (
                              <span className="inline-block w-2 h-3.5 ml-1 bg-[var(--color-advocate)] animate-pulse align-middle" />
                            )}
                          </p>
                        ) : (
                          <p className="italic text-[var(--foreground)]/30 text-xs font-mono select-none">
                            Awaiting prosecution opening statement...
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Defence Card */}
                  <div className={`p-1.5 rounded-[2rem] border border-[var(--divider-color)] bg-[var(--foreground)]/5 transition-all duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                    thinkingAgent === "devils_advocate" ? "ring-1 ring-[var(--color-devils)] shadow-[0_0_20px_var(--color-devils-border)] bg-[var(--color-devils)]/5" : ""
                  }`}>
                    <div className="rounded-[calc(2rem-0.375rem)] p-5 bg-[var(--card-bg)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)]">
                      <div className="flex items-center justify-between border-b border-[var(--color-devils-border)] pb-2 mb-3">
                        <span className="font-editorial text-xs font-black uppercase tracking-widest text-[var(--color-devils)]">
                          DEFENCE COUNSEL
                        </span>
                        {thinkingAgent === "devils_advocate" && theme === "cybercourt" && (
                          <div className="flex items-end gap-0.5 h-3">
                            {[1, 2, 3, 4].map((i) => (
                              <div 
                                key={i} 
                                className="w-0.5 bg-[var(--color-devils)] animate-soundwave"
                                style={{ animationDelay: `${i * 0.15}s` }}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                      
                      <div className="min-h-[140px] text-sm leading-relaxed text-[var(--foreground)]">
                        {latestDevils ? (
                          <p className="whitespace-pre-wrap">
                            {latestDevils.content}
                            {latestDevils.isStreaming && (
                              <span className="inline-block w-2 h-3.5 ml-1 bg-[var(--color-devils)] animate-pulse align-middle" />
                            )}
                          </p>
                        ) : (
                          <p className="italic text-[var(--foreground)]/30 text-xs font-mono select-none">
                            Awaiting defence cross-examination...
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                </div>

                {/* Clerks Bench (Fact Checker Row) */}
                <div className={`p-1.5 rounded-[2rem] border border-[var(--divider-color)] bg-[var(--foreground)]/5 transition-all duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                  thinkingAgent === "fact_checker" ? "ring-1 ring-[var(--color-fact-text)] shadow-[0_0_20px_var(--color-fact-border)] bg-[var(--color-fact-text)]/5" : ""
                }`}>
                  <div className="rounded-[calc(2rem-0.375rem)] p-5 bg-[var(--card-bg)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)]">
                    <div className="flex items-center justify-between border-b border-[var(--color-fact-border)] pb-2 mb-3">
                      <span className="font-editorial text-xs font-black uppercase tracking-widest text-[var(--color-fact-text)]">
                        COURT CLERK & REGISTRAR (FACT RECORD)
                      </span>
                      {thinkingAgent === "fact_checker" && theme === "cybercourt" && (
                        <div className="flex items-end gap-0.5 h-3">
                          {[1, 2, 3, 4].map((i) => (
                            <div 
                              key={i} 
                              className="w-0.5 bg-[var(--color-fact-text)] animate-soundwave"
                              style={{ animationDelay: `${i * 0.15}s` }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    
                    <div className="min-h-[90px] text-sm leading-relaxed text-[var(--foreground)]">
                      {latestFact ? (
                        <div className="relative">
                          {!latestFact.isStreaming && (
                            <div className="absolute right-0 top-0 opacity-80 z-10 hidden sm:block">
                              <VerdictStamp verdict={getFactCheckerVerdict(latestFact.content)} />
                            </div>
                          )}
                          <p className="whitespace-pre-wrap italic">
                            {"\""}{latestFact.content}{"\""}
                            {latestFact.isStreaming && (
                              <span className="inline-block w-2 h-3.5 ml-1 bg-[var(--color-fact-text)] animate-pulse align-middle" />
                            )}
                          </p>
                        </div>
                      ) : (
                        <p className="italic text-[var(--foreground)]/30 text-xs font-mono select-none">
                          Awaiting objective registry audit...
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Synthesizer Judge Ruling */}
                {(thinkingAgent === "synthesizer" || synthesizerMsg) && (
                  <div className={`p-2 rounded-[2.5rem] border-2 border-double border-[var(--color-synth-border)] bg-[var(--foreground)]/5 transition-all duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                    thinkingAgent === "synthesizer" ? "ring-2 ring-[var(--color-synth)]" : ""
                  }`}>
                    <div className="rounded-[calc(2.5rem-0.5rem)] p-8 bg-[var(--card-bg)] shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)] relative overflow-hidden">
                      <div className="absolute right-6 bottom-6 opacity-5 pointer-events-none select-none">
                        <GavelIcon className="w-32 h-32 text-[var(--foreground)]" />
                      </div>
                      
                      <div className="text-center border-b border-[var(--color-synth-border)]/50 pb-4 mb-4 relative">
                        <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--foreground)]/50">TRIBUNAL JUDICIAL VERDICT</span>
                        <h2 className="font-editorial text-2xl md:text-3xl font-black uppercase tracking-widest text-[var(--color-synth)] mt-1">
                          FINAL JUDGMENT
                        </h2>
                      </div>

                      {/* Massive visual verdict stamp */}
                      {verdictData && (
                        <div className="flex flex-col items-center mb-6 mt-4 animate-fade-in">
                          <div className={`px-6 py-2.5 border-4 rounded font-editorial font-black text-xl tracking-widest uppercase mb-2 transform -rotate-1 select-none ${
                            verdictData.verdict === "SUSTAINED" ? "border-emerald-500 text-emerald-500 bg-emerald-500/5 shadow-[0_0_15px_rgba(16,185,129,0.2)]" :
                            verdictData.verdict === "REJECTED" ? "border-red-500 text-red-500 bg-red-500/5 shadow-[0_0_15px_rgba(239,68,68,0.2)]" :
                            "border-amber-500 text-amber-500 bg-amber-500/5 shadow-[0_0_15px_rgba(245,158,11,0.2)]"
                          }`}>
                            {verdictData.verdict === "SUSTAINED" ? "CLAIM SUSTAINED" :
                             verdictData.verdict === "REJECTED" ? "CLAIM REJECTED" :
                             "PARTIALLY VALID"}
                          </div>
                          <p className="text-center font-serif text-sm font-bold italic text-[var(--foreground)] max-w-lg mt-2">
                            {"\""}{verdictData.summary}{"\""}
                          </p>
                        </div>
                      )}

                      {!thinkingAgent && synthesizerMsg && !synthesizerMsg.isStreaming && (
                        <div className="border border-double border-[var(--foreground)] p-2 mb-5 bg-[var(--background)] text-center font-mono text-xs font-bold tracking-widest text-[var(--foreground)]">
                          [ TRIBUNAL OUTCOME: {getJuryVerdictLabel()} ] (SCORE: {aggregateScore > 0 ? "+" : ""}{aggregateScore.toFixed(1)})
                        </div>
                      )}

                      <div className="font-serif text-base md:text-lg leading-relaxed text-[var(--foreground)] text-justify space-y-4">
                        {synthesizerMsg ? (
                          <p className="whitespace-pre-wrap">
                            {synthesizerMsg.content}
                            {synthesizerMsg.isStreaming && (
                              <span className="inline-block w-2.5 h-4 ml-1 bg-[var(--color-synth)] animate-pulse align-middle" />
                            )}
                          </p>
                        ) : (
                          <p className="text-center font-mono text-xs uppercase tracking-widest text-[var(--color-synth)] animate-pulse select-none py-4">
                            [ JUDGE DE-LIBERATING FINAL VERDICT... ]
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}

              </div>
            </div>

            {/* Centralized User Intervention Strip */}
            {isWaitingForUser && (
              <div className="max-w-2xl mx-auto border-2 border-dashed border-[var(--color-fact-border)] p-6 bg-[var(--card-bg)] text-center animate-fade-in mb-10 mt-10">
                <span className="font-mono text-xs uppercase tracking-widest text-[var(--color-fact-text)] mb-3 block">
                  [ INTERVENTION REQUIRED: COURT AWAITS COUNSEL ]
                </span>
                <div className="flex justify-center gap-4 flex-wrap">
                  <button 
                    onClick={handleProceed}
                    className="font-editorial text-xs font-bold uppercase tracking-widest text-[var(--foreground)] border border-[var(--foreground)]/40 px-5 py-3 hover:bg-[var(--foreground)]/5 active:scale-[0.98] transition-all bg-[var(--background)] cursor-pointer"
                  >
                    {nextActionType === "cross_examine_devils" ? "[ LET OPPOSING COUNSEL REPLY ]" : 
                     nextActionType === "demand_ruling" ? "[ DEMAND COURT RULING ]" :
                     nextActionType === "cross_examine_advocate" ? "[ PROCEED TO NEXT ROUND ]" : 
                     "[ DELIVER FINAL JUDGMENT ]"}
                  </button>
                  <button 
                    onClick={() => setShowObjectionModal(true)}
                    className="font-editorial text-xs font-bold uppercase tracking-widest text-[var(--color-devils)] border border-[var(--color-devils-border)] px-5 py-3 hover:bg-[var(--color-devils-bg)] active:scale-[0.98] transition-all bg-[var(--background)] cursor-pointer"
                  >
                    [ RAISE DYNAMIC OBJECTION ]
                  </button>
                </div>
              </div>
            )}

            {/* Chronological Broadside Transcripts ledger */}
            <div className="mt-16 border-t-4 border-double border-[var(--foreground)] pt-10">
              <div className="text-center mb-8">
                <span className="text-xs font-mono uppercase tracking-widest text-[var(--foreground)]/50">OFFICIAL CHRONOLOGICAL CASE FILE</span>
                <h3 className="font-editorial text-xl font-bold uppercase tracking-widest text-[var(--foreground)] mt-1">
                  COURTROOM RECORDINGS & TESTIMONY
                </h3>
              </div>

              <div className="space-y-6">
                {displayItems.map((item) => {
                  if (item.type === "objection") {
                    return (
                      <div 
                        key={item.id}
                        className={theme === "broadsheet" 
                          ? "border-t border-b border-[var(--color-devils)] py-3 px-4 bg-[var(--color-devils-bg)] font-serif italic text-sm text-[var(--color-devils)]"
                          : "border border-[var(--color-devils-border)] rounded p-3 bg-[var(--color-devils-bg)] font-mono text-xs text-[var(--color-devils)]"
                        }
                      >
                        <span className="font-bold text-[10px] uppercase">
                          {theme === "broadsheet" ? "[ COUNSEL OBJECTION ENTERED INTO RECORD ]" : ">> OBJECTION:"}
                        </span>
                        <span className="ml-2 text-[var(--foreground)]">{"\""}{item.content}{"\""}</span>
                      </div>
                    );
                  }

                  const round = item;
                  return (
                    <div key={round.id} className="border border-[var(--divider-color)] rounded-lg p-5 bg-[var(--card-bg)]/40 text-xs space-y-4">
                      <div className="flex justify-between items-center border-b border-[var(--divider-color)]/20 pb-2 text-[10px] font-mono text-[var(--foreground)]/50 uppercase">
                        <span>ROUND {ROMAN_NUMERALS[round.id] || round.id + 1} RECORDINGS</span>
                        <span>OFFICIAL COURT RECORD</span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {round.advocate && (
                          <div>
                            <span className="font-mono text-[10px] font-bold text-[var(--color-advocate)] block mb-1">PROSECUTION:</span>
                            <p className="text-[var(--foreground)]/80 leading-relaxed text-justify">{round.advocate.content}</p>
                          </div>
                        )}
                        {round.devils_advocate && (
                          <div>
                            <span className="font-mono text-[10px] font-bold text-[var(--color-devils)] block mb-1">DEFENCE:</span>
                            <p className="text-[var(--foreground)]/80 leading-relaxed text-justify">{round.devils_advocate.content}</p>
                          </div>
                        )}
                      </div>

                      {round.fact_checker && (
                        <div className="border-t border-[var(--divider-color)]/20 pt-3">
                          <span className="font-mono text-[10px] font-bold text-[var(--color-fact-text)] block mb-1">REGISTRY RULING:</span>
                          <p className="text-[var(--foreground)]/80 leading-relaxed italic">{"\""}{round.fact_checker.content}{"\""}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div ref={messagesEndRef} />
          </div>
        )}

        {/* Objection Modal Dialog */}
        {showObjectionModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="max-w-md w-full bg-[var(--card-bg)] border-2 border-[var(--color-devils-border)] p-6 shadow-2xl animate-fade-in text-[var(--foreground)]">
              <div className="border-b border-[var(--divider-color)] pb-3 mb-4 flex justify-between items-center">
                <h3 className="font-editorial text-lg font-bold text-[var(--color-devils)] uppercase tracking-wider">
                  [ FORMULATE DRAFT OBJECTION ]
                </h3>
                <button 
                  onClick={() => { setShowObjectionModal(false); setObjectionText(""); }}
                  className="text-xs font-mono text-[var(--foreground)]/60 hover:text-[var(--foreground)]"
                >
                  [ CLOSE ]
                </button>
              </div>
              <p className="text-xs font-mono text-[var(--foreground)]/60 mb-4 uppercase tracking-wide">
                Introduce a point, contest a statistic, or point out a fallacy. The council must address this immediately.
              </p>
              <textarea
                value={objectionText}
                onChange={(e) => setObjectionText(e.target.value)}
                placeholder="State your objection here (e.g., 'The advocate neglects the rising cost of electricity which invalidates their margin model')"
                className="w-full bg-[var(--background)] border border-[var(--divider-color)] p-3 text-sm focus:outline-none focus:border-[var(--color-devils)] font-mono min-h-[100px] resize-none mb-4 text-[var(--foreground)]"
              />
              <div className="flex justify-end gap-3">
                <button 
                  onClick={() => { setShowObjectionModal(false); setObjectionText(""); }}
                  className="font-mono text-xs uppercase px-4 py-2 border border-[var(--divider-color)] hover:bg-[var(--foreground)]/5"
                >
                  Cancel
                </button>
                <button 
                  onClick={submitUserObjection}
                  disabled={!objectionText.trim()}
                  className="w-full bg-[var(--foreground)] text-[var(--background)] py-4 px-6 font-mono text-xs uppercase tracking-widest font-bold border border-transparent hover:bg-transparent hover:text-[var(--foreground)] hover:border-[var(--foreground)] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Submit Objection
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
