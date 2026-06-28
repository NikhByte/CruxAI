"use client";

import { useState, useRef, useEffect } from "react";
import { submitDebate, SSEEvent, AgentType } from "../lib/stream";
import { ChatBubble } from "./components/ChatBubble";
import { SpeedBadge } from "./components/SpeedBadge";
import { liveVoice } from "../lib/voice";

type Message = {
  id: number;
  agent: AgentType;
  content: string;
  isStreaming: boolean;
};

export default function Home() {
  const [claim, setClaim] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  
  const [messages, setMessages] = useState<Message[]>([]);
  const [isDebating, setIsDebating] = useState(false);
  const [thinkingAgent, setThinkingAgent] = useState<AgentType | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinkingAgent]);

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

  const isStartingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const resetDebate = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setMessages([]);
    setThinkingAgent(null);
    setError(null);
    setIsDebating(false);
    isStartingRef.current = false;
    liveVoice.stopAll();
  };

  const startDebate = () => {
    if (!claim.trim() || isDebating || isStartingRef.current) return;
    isStartingRef.current = true;
    
    // Safely unlock the audio engine on user interaction
    liveVoice.unlock();

    resetDebate();
    setIsDebating(true);
    let currentId = 0;
    
    abortControllerRef.current = new AbortController();

    submitDebate(claim, imageFile, (event: SSEEvent) => {
      if (event.type === "turn_start" || event.type === "synthesis_start") {
        setThinkingAgent(null);
        liveVoice.flush();
        const agent = event.type === "synthesis_start" ? "synthesizer" : (event as any).agent;
        currentId++;
        setMessages(prev => [...prev, { id: currentId, agent, content: "", isStreaming: true }]);
      } else if (event.type === "token") {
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
      } else if (event.type === "turn_end") {
        liveVoice.flush();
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
      } else if (event.type === "thinking") {
        setThinkingAgent(event.agent);
      } else if (event.type === "complete") {
        liveVoice.flush();
        setIsDebating(false);
        isStartingRef.current = false;
        setThinkingAgent(null);
      } else if (event.type === "error") {
        if (event.message.includes("aborted")) return;
        setError(event.message);
        setIsDebating(false);
        isStartingRef.current = false;
        setThinkingAgent(null);
      }
    }, abortControllerRef.current.signal);
  };

  return (
    <div className="min-h-screen bg-black text-white p-8 font-sans selection:bg-fuchsia-500/30">
      <div className="max-w-6xl mx-auto">
        <header className="mb-12 flex items-center justify-between animate-fade-in border-b border-gray-800 pb-6">
          <div>
            <h1 className="text-6xl font-space font-extrabold tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-emerald-400 via-fuchsia-400 to-amber-400">
              DebateOS
            </h1>
            <p className="text-gray-400 mt-2 font-mono text-sm uppercase tracking-widest flex items-center gap-4">
              Multi-Agent Engine
              <SpeedBadge tokensPerSecond={1500} />
            </p>
          </div>
          <div className="flex gap-4">
            <button 
              onClick={handleMuteToggle}
              className={`p-3 rounded-full border transition-all ${isMuted ? 'border-red-500/50 bg-red-500/10 text-red-400' : 'border-gray-700 hover:border-gray-500'}`}
              title={isMuted ? "Unmute" : "Mute"}
            >
              {isMuted ? "🔇" : "🔊"}
            </button>
            <button 
              onClick={resetDebate}
              className="px-6 py-3 border border-red-900/50 hover:bg-red-900/20 rounded-lg text-red-400 font-mono text-sm uppercase tracking-widest transition-all"
            >
              Reset Environment
            </button>
          </div>
        </header>

        {!isDebating && messages.length === 0 ? (
          <div className="max-w-2xl mx-auto space-y-6 animate-slide-up">
            <div className="relative group">
              <textarea
                value={claim}
                onChange={(e) => setClaim(e.target.value)}
                placeholder="Enter a controversial claim..."
                className="w-full bg-[#111] border border-gray-800 rounded-xl p-6 text-xl min-h-[160px] focus:outline-none focus:border-fuchsia-500/50 focus:ring-1 focus:ring-fuchsia-500/50 transition-all placeholder:text-gray-700 resize-none"
              />
              <div className="absolute bottom-4 right-4 text-xs font-mono text-gray-600">
                {claim.length} chars
              </div>
            </div>

            <div className="flex gap-4">
              <div className="relative flex-1">
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                  id="image-upload"
                />
                <label
                  htmlFor="image-upload"
                  className="flex items-center justify-center w-full h-full min-h-[60px] border border-dashed border-gray-700 hover:border-fuchsia-500/50 rounded-xl cursor-pointer text-gray-500 hover:text-fuchsia-400 transition-colors bg-[#111]"
                >
                  {previewUrl ? 'Change Image' : '+ Add Image Context'}
                </label>
              </div>

              <button
                onClick={startDebate}
                disabled={!claim.trim() || isDebating}
                className="flex-[2] bg-white text-black font-space font-bold uppercase tracking-widest text-lg py-4 rounded-xl hover:bg-fuchsia-400 hover:shadow-[0_0_40px_rgba(232,121,249,0.4)] disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                Ignite Debate
              </button>
            </div>

            {previewUrl && (
              <div className="relative w-48 h-48 rounded-xl overflow-hidden border border-gray-800">
                <img src={previewUrl} alt="Preview" className="w-full h-full object-cover" />
                <button 
                  onClick={() => { setImageFile(null); setPreviewUrl(null); }}
                  className="absolute top-2 right-2 bg-black/80 w-8 h-8 rounded-full flex items-center justify-center text-red-500 hover:bg-red-500 hover:text-white transition-colors"
                >
                  ✕
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-4xl mx-auto pb-32">
            <div className="bg-[#111] border border-gray-800 rounded-xl p-6 mb-8 shadow-2xl">
              <h2 className="font-space font-bold text-gray-400 uppercase tracking-widest text-sm mb-2">Debate Topic</h2>
              <p className="text-2xl text-white font-sans">{claim}</p>
            </div>
            
            {error && (
              <div className="bg-red-900/20 border border-red-500/50 text-red-400 p-4 rounded-lg mb-8 text-center font-mono">
                {error}
              </div>
            )}

            <div className="space-y-2">
              {messages.map((msg) => (
                <ChatBubble 
                  key={msg.id}
                  agent={msg.agent}
                  content={msg.content}
                  isStreaming={msg.isStreaming}
                />
              ))}
              
              {thinkingAgent && (
                <div className={`flex w-full my-4 ${thinkingAgent === 'devils_advocate' ? 'justify-end' : thinkingAgent === 'fact_checker' ? 'justify-center' : 'justify-start'} animate-fade-in`}>
                  <div className="bg-[#15151c] p-4 rounded-full border border-gray-800 flex items-center gap-2">
                    <span className="text-sm">
                      {thinkingAgent === 'advocate' ? '🟢' : thinkingAgent === 'devils_advocate' ? '🔴' : '🟡'}
                    </span>
                    <div className="flex gap-1 ml-2">
                      <span className={`w-2 h-2 rounded-full animate-bounce ${thinkingAgent === 'advocate' ? 'bg-emerald-500' : thinkingAgent === 'devils_advocate' ? 'bg-red-500' : 'bg-amber-500'}`} style={{animationDelay: "0ms"}}></span>
                      <span className={`w-2 h-2 rounded-full animate-bounce ${thinkingAgent === 'advocate' ? 'bg-emerald-500' : thinkingAgent === 'devils_advocate' ? 'bg-red-500' : 'bg-amber-500'}`} style={{animationDelay: "150ms"}}></span>
                      <span className={`w-2 h-2 rounded-full animate-bounce ${thinkingAgent === 'advocate' ? 'bg-emerald-500' : thinkingAgent === 'devils_advocate' ? 'bg-red-500' : 'bg-amber-500'}`} style={{animationDelay: "300ms"}}></span>
                    </div>
                  </div>
                </div>
              )}
              
              <div ref={messagesEndRef} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
