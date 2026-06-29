const BASE_VOICE = {
  advocate: { pitch: 1.2, rate: 1.12, volume: 1.0 },
  devils_advocate: { pitch: 0.85, rate: 1.18, volume: 1.0 },
  fact_checker: { pitch: 1.0, rate: 1.05, volume: 0.95 },
  synthesizer: { pitch: 1.05, rate: 1.05, volume: 1.0 }
};

export class LiveVoiceEngine {
  private buffer: string = "";
  private currentAgent: string | null = null;
  private isMuted: boolean = false;
  
  private getVoice() {
    if (typeof window === "undefined" || !window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices();
    if (voices.length === 0) return null;
    return voices.find(v => v.lang.startsWith('en')) || voices[0];
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (muted && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }
  
  public unlock() {
    if (typeof window !== "undefined" && window.speechSynthesis) {
      // Safe unlock: do not cancel immediately, just speak an empty string with volume 0
      const utter = new SpeechSynthesisUtterance("");
      utter.volume = 0;
      window.speechSynthesis.speak(utter);
      
      // We also forcefully resume the engine in case it got stuck in a paused state previously
      window.speechSynthesis.resume();
    }
  }

  public appendStream(agent: string, chunk: string) {
    if (this.isMuted) return;
    
    // If agent changed, flush immediately
    if (this.currentAgent !== agent) {
      this.flush();
      this.currentAgent = agent;
    }
    
    this.buffer += chunk;
    this.checkSentences();
  }

  private checkSentences() {
    const match = this.buffer.match(/([^.!?]+[.!?]+)(\s*)/);
    if (match) {
      const sentence = match[1].trim();
      this.buffer = this.buffer.substring(match[0].length);
      this.speak(sentence, this.currentAgent!);
      
      // Recursively check if more sentences are in the buffer
      this.checkSentences();
    }
  }

  public flush() {
    if (this.buffer.trim() && this.currentAgent && !this.isMuted) {
      this.speak(this.buffer.trim(), this.currentAgent);
    }
    this.buffer = "";
  }
  
  public stopAll() {
    this.buffer = "";
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.resume();
    }
  }

  private speak(text: string, agent: string) {
    if (!window.speechSynthesis) return;
    
    const utter = new SpeechSynthesisUtterance(text);
    const voice = this.getVoice();
    if (voice) utter.voice = voice;
    
    const base = BASE_VOICE[agent as keyof typeof BASE_VOICE];
    if (base) {
      utter.pitch = base.pitch;
      utter.rate = base.rate;
      utter.volume = base.volume;
    }
    
    window.speechSynthesis.speak(utter);
  }
}

export const liveVoice = new LiveVoiceEngine();
