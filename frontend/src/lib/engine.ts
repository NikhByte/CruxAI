export const AGENT_THEMES = {
  advocate: { title: "Advocate", colorClass: "text-emerald-500", borderClass: "border-emerald-500", shadowClass: "shadow-emerald-500/20" },
  devils_advocate: { title: "Devil's Advocate", colorClass: "text-red-500", borderClass: "border-red-500", shadowClass: "shadow-red-500/20" },
  fact_checker: { title: "Fact Checker", colorClass: "text-amber-500", borderClass: "border-amber-500", shadowClass: "shadow-amber-500/20" },
  synthesizer: { title: "Synthesizer", colorClass: "text-purple-500", borderClass: "border-purple-500", shadowClass: "shadow-purple-500/20" },
};

const BASE_VOICE = {
  advocate: { pitch: 1.15, rate: 1.1, volume: 1.0 },
  devils_advocate: { pitch: 0.82, rate: 0.9, volume: 1.0 },
  fact_checker: { pitch: 1.0, rate: 1.0, volume: 0.95 },
  synthesizer: { pitch: 1.05, rate: 0.85, volume: 1.0 }
};

const REACTIONS = {
  advocate: ["Exactly.", "Yes!", "That's my point.", "Right."],
  devils_advocate: ["Wrong.", "No.", "Come on.", "That's not true.", "Please."],
  fact_checker: ["Hmm.", "Well...", "That's partially true.", "Interesting."]
};

const CROSSTALKS = [
  [ {a: "advocate", t: "But the research—"}, {a: "devils_advocate", t: "The research is—"}, {a: "advocate", t: "—shows clearly—"}, {a: "devils_advocate", t: "—completely flawed—"} ],
  [ {a: "devils_advocate", t: "If you just look at—"}, {a: "advocate", t: "I am looking at—"}, {a: "devils_advocate", t: "—the actual numbers—"}, {a: "advocate", t: "—and they prove it!"} ],
  [ {a: "advocate", t: "It's obvious that—"}, {a: "devils_advocate", t: "Nothing is obvious—"}, {a: "advocate", t: "—we need this now."}, {a: "devils_advocate", t: "—you're just guessing."} ]
];

export type UIState = {
  activeAgents: Record<string, boolean>;
  flashRed: Record<string, boolean>;
  emotionLevels: Record<string, number>;
  isSilent: boolean;
  synthesizerActive: boolean;
  statusText: string;
};

type ScriptAction = {
  agent: string;
  text: string;
  type: "statement" | "interrupt" | "reaction" | "crosstalk_part" | "silence" | "end_reaction";
  pauseAfter: number;
  rateMod?: number;
};

export class DebateDirector {
  private masterScript: ScriptAction[] = [];
  private currentStep = 0;
  private isMuted = false;
  private isRunning = false;
  private onUIUpdate: (state: UIState) => void = () => {};
  private activeAgents: Record<string, boolean> = {};
  private flashRed: Record<string, boolean> = {};
  
  // State tracking
  private advocateRateBoost = 0;
  private advocateBoostSentencesLeft = 0;
  private timeoutId: any = null;

  private updateUI(silent = false, statusText = "🎙️ Live debate") {
    this.onUIUpdate({
      activeAgents: { ...this.activeAgents },
      flashRed: { ...this.flashRed },
      emotionLevels: { advocate: 0.5, devils_advocate: 0.5, fact_checker: 0.5, synthesizer: 0.5 },
      isSilent: silent,
      synthesizerActive: this.activeAgents['synthesizer'] || false,
      statusText
    });
    
    // Clear flashes
    this.flashRed = {};
  }

  public init(contents: Record<string, string>, onUpdate: (state: UIState) => void) {
    this.onUIUpdate = onUpdate;
    this.currentStep = 0;
    this.buildScript(contents);
    this.updateUI(true, "Reading debate... voices starting in 3s");
  }

  private splitSentences(text: string) {
    if (!text) return [];
    return text.match(/[^.!?]+[.!?]+/g)?.map(s => s.trim()).filter(s => s.length > 0) || [text.trim()];
  }

  private buildScript(contents: Record<string, string>) {
    this.masterScript = [];
    
    let advSents = this.splitSentences(contents.advocate);
    let devSents = this.splitSentences(contents.devils_advocate);
    let fcSents = this.splitSentences(contents.fact_checker);
    
    let advIdx = 0, devIdx = 0, fcIdx = 0;
    let turnCount = 0;
    let crosstalksUsed = 0;

    const pushStatement = (agent: string, text: string) => {
      this.masterScript.push({ agent, text, type: "statement", pauseAfter: 300 });
      turnCount++;
    };

    while (advIdx < advSents.length || devIdx < devSents.length || fcIdx < fcSents.length) {
      
      // 1. Crosstalk injection (3 times total, spread out)
      if (turnCount > 3 && crosstalksUsed < 3 && Math.random() < 0.2) {
        const ct = CROSSTALKS[crosstalksUsed];
        for (let part of ct) {
          this.masterScript.push({ agent: part.a, text: part.t, type: "crosstalk_part", pauseAfter: 50 });
        }
        this.masterScript.push({ agent: "fact_checker", text: "If I could just—", type: "interrupt", pauseAfter: 800 });
        crosstalksUsed++;
        turnCount = 0;
        continue;
      }

      // 2. Reaction injection (Every 3rd statement)
      if (turnCount > 0 && turnCount % 3 === 0) {
        const lastAgent = this.masterScript[this.masterScript.length - 1].agent;
        let reactor = lastAgent === 'advocate' ? 'devils_advocate' : (lastAgent === 'devils_advocate' ? 'advocate' : (Math.random() > 0.5 ? 'advocate' : 'devils_advocate'));
        const rList = REACTIONS[reactor as keyof typeof REACTIONS];
        this.masterScript.push({ 
          agent: reactor, 
          text: rList[Math.floor(Math.random() * rList.length)], 
          type: "reaction", 
          pauseAfter: 150,
          rateMod: 0.2 
        });
      }

      // 3. Normal turns with Interruption logic
      let agentsAvailable = [];
      if (advIdx < advSents.length) agentsAvailable.push('advocate');
      if (devIdx < devSents.length) agentsAvailable.push('devils_advocate');
      if (fcIdx < fcSents.length) agentsAvailable.push('fact_checker');
      
      if (agentsAvailable.length === 0) break;
      
      // Simple round robin-ish
      let speaker = agentsAvailable[0];
      if (turnCount % 3 === 1 && devIdx < devSents.length) speaker = 'devils_advocate';
      if (turnCount % 4 === 0 && fcIdx < fcSents.length) speaker = 'fact_checker';

      let text = "";
      if (speaker === 'advocate') text = advSents[advIdx++];
      else if (speaker === 'devils_advocate') text = devSents[devIdx++];
      else text = fcSents[fcIdx++];

      // Interruption check (30% chance, but FC never gets interrupted)
      if (Math.random() < 0.3 && speaker !== 'fact_checker' && agentsAvailable.length > 1 && text.split(" ").length > 6) {
        const words = text.split(" ");
        const firstHalf = words.slice(0, Math.floor(words.length / 2)).join(" ") + "—";
        const secondHalf = words.slice(Math.floor(words.length / 2)).join(" ");
        
        // Push first half (interrupted)
        this.masterScript.push({ agent: speaker, text: firstHalf, type: "interrupt", pauseAfter: 80 });
        
        // Someone jumps in
        let interrupter = speaker === 'advocate' ? 'devils_advocate' : 'advocate';
        let intText = interrupter === 'advocate' ? "Let me finish— " : "No wait— ";
        
        // Grab interrupter's next sentence
        if (interrupter === 'advocate' && advIdx < advSents.length) {
          intText += advSents[advIdx++];
        } else if (interrupter === 'devils_advocate' && devIdx < devSents.length) {
          intText += devSents[devIdx++];
        }
        
        this.masterScript.push({ agent: interrupter, text: intText, type: "statement", pauseAfter: 300 });
        
        turnCount += 2;
      } else {
        pushStatement(speaker, text);
        if (speaker === 'fact_checker') {
           this.masterScript[this.masterScript.length-1].pauseAfter = 600; // FC gets respect
        }
      }
    }

    // Phase 4: Synthesizer
    this.masterScript.push({ agent: "none", text: "", type: "silence", pauseAfter: 1500 });
    
    const synthSents = this.splitSentences(contents.synthesizer);
    if (synthSents.length > 0) {
      synthSents[0] = "Hmm... Let me think. " + synthSents[0];
    }
    for (let s of synthSents) {
      this.masterScript.push({ agent: "synthesizer", text: s, type: "statement", pauseAfter: 700 });
    }

    // Final Reactions
    this.masterScript.push({ agent: "none", text: "", type: "silence", pauseAfter: 500 });
    this.masterScript.push({ agent: "advocate", text: "Fair enough.", type: "end_reaction", pauseAfter: 300 });
    this.masterScript.push({ agent: "devils_advocate", text: "...I'll concede that.", type: "end_reaction", pauseAfter: 300 });
    this.masterScript.push({ agent: "fact_checker", text: "Agreed.", type: "end_reaction", pauseAfter: 0 });
  }

  private getVoice() {
    if (typeof window === "undefined" || !window.speechSynthesis) return null;
    return window.speechSynthesis.getVoices().find(v => v.lang.startsWith('en')) || window.speechSynthesis.getVoices()[0];
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (muted && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    } else if (!muted && this.isRunning) {
      this.playNext();
    }
  }

  public async start() {
    this.isRunning = true;
    if (window.speechSynthesis && window.speechSynthesis.resume) {
      window.speechSynthesis.resume();
    }
    
    // Wait 3 seconds as requested before voice starts
    await new Promise(r => setTimeout(r, 3000));
    if (!this.isRunning) return;
    
    this.playNext();
  }

  public stop() {
    this.isRunning = false;
    if (this.timeoutId) clearTimeout(this.timeoutId);
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }

  private playNext() {
    if (!this.isRunning || this.isMuted || this.currentStep >= this.masterScript.length) {
      if (this.currentStep >= this.masterScript.length) {
        this.updateUI(true, "Debate Finished");
      }
      return;
    }

    const action = this.masterScript[this.currentStep];
    this.currentStep++;

    if (action.type === "silence") {
      this.activeAgents = {};
      this.updateUI(true);
      this.timeoutId = setTimeout(() => this.playNext(), action.pauseAfter);
      return;
    }

    this.activeAgents = { [action.agent]: true };

    // Handling flustered advocate
    if (action.agent === 'advocate') {
      if (this.advocateBoostSentencesLeft > 0) {
        this.advocateBoostSentencesLeft--;
      } else {
        this.advocateRateBoost = 0;
      }
    }

    if (action.type === 'interrupt') {
      this.flashRed = { [action.agent]: true };
      if (action.agent === 'advocate') {
        this.advocateRateBoost = 0.1;
        this.advocateBoostSentencesLeft = 2;
      }
    }

    this.updateUI();

    if (!window.speechSynthesis) {
      this.timeoutId = setTimeout(() => this.playNext(), action.pauseAfter);
      return;
    }

    window.speechSynthesis.cancel(); // rapid cut off

    const utter = new SpeechSynthesisUtterance(action.text);
    const voice = this.getVoice();
    if (voice) utter.voice = voice;
    
    const base = BASE_VOICE[action.agent as keyof typeof BASE_VOICE];
    if (base) {
      utter.pitch = base.pitch;
      utter.rate = base.rate + (action.rateMod || 0) + (action.agent === 'advocate' ? this.advocateRateBoost : 0);
      utter.volume = base.volume;
    }

    // Calculate dynamic duration for interruptions/crosstalks if we need them to cut off early visually,
    // but the actual cutoff is handled by the NEXT turn calling cancel() instantly.
    
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      this.activeAgents = {};
      this.updateUI(true);
      this.timeoutId = setTimeout(() => this.playNext(), action.pauseAfter);
    };

    utter.onend = finish;
    utter.onerror = finish;
    
    // Critical fix: Browsers glitch if speak() is called instantly after cancel()
    setTimeout(() => {
      if (!this.isRunning || this.isMuted) return;
      window.speechSynthesis.speak(utter);
    }, 50);
    
    // Fallback timer just in case utterance hangs
    setTimeout(() => finish(), Math.max(2000, action.text.length * 100));
  }
}

export const debateEngine = new DebateDirector();
