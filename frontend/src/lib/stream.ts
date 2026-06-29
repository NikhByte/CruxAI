export type AgentType = "advocate" | "devils_advocate" | "fact_checker" | "synthesizer" | "user_objection";

export type SSEEvent = 
  | { type: "metadata"; model: string }
  | { type: "turn_start"; agent: AgentType; turn: number }
  | { type: "token"; agent: AgentType; content: string }
  | { type: "turn_end"; agent: AgentType; fullText: string }
  | { type: "thinking"; agent: AgentType; ms: number }
  | { type: "synthesis_start" }
  | { type: "complete" }
  | { type: "juror_update"; scores: Record<string, number> }
  | { type: "verdict_summary"; verdict: string; summary: string }
  | { type: "error"; message: string };

const getApiUrl = () => {
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL;
  }
  if (typeof window !== "undefined") {
    if (window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") {
      return "/_backend";
    }
  }
  return "http://localhost:8000";
};

const API_BASE = getApiUrl();

export async function submitDebate(
  claim: string,
  imageFile: File | null,
  useMock: boolean,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal,
  history?: string,
  objection?: string
) {
  const formData = new FormData();
  formData.append("claim", claim);
  formData.append("mock", useMock ? "true" : "false");
  if (imageFile) {
    formData.append("image", imageFile);
  }
  if (history) {
    formData.append("history", history);
  }
  if (objection) {
    formData.append("objection", objection);
  }

  try {
    const response = await fetch(`${API_BASE}/debate`, {
      method: "POST",
      body: formData,
      signal
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    if (!response.body) {
      throw new Error("No response body");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const dataStr = line.slice(6);
          if (dataStr === "[DONE]") {
            onEvent({ type: "complete" });
            return;
          }
          try {
            const data = JSON.parse(dataStr) as SSEEvent;
            onEvent(data);
          } catch (e) {
            console.error("Error parsing SSE JSON:", e, "Raw data:", dataStr);
          }
        }
      }
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Connection failed";
    onEvent({ type: "error", message });
  }
}
