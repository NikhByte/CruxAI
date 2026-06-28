import os
import json
import asyncio
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from dotenv import load_dotenv
import base64
from typing import Optional
from cerebras.cloud.sdk import AsyncCerebras

load_dotenv()

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

client = AsyncCerebras(
    api_key=os.environ.get("CEREBRAS_API_KEY"),
)
MODEL_ID = os.environ.get("MODEL_ID", "gpt-oss-120b")

PROMPTS = {
    "advocate": "You are in a live, brutal spoken debate. You genuinely believe this position and you are PISSED OFF that the other side is so incredibly dense. When you speak, build a short, aggressive argument. Swear if you need to (use 'bullshit', 'fuck', 'idiot', 'delusional'). Attack their intelligence. Give one concrete reason, then land a hard, emotional point. Speak like a furious, passionate person. Natural spoken language. Real anger. Just talk, but make it bite.",
    "devils_advocate": "You are in a live, hostile spoken debate. You despise the other side's position and think they are complete morons for believing it. When you speak, do not just contradict — ruthlessly expose their stupidity. Mock them. Use insults (e.g. 'are you completely blind', 'that's absolute horseshit', 'what a joke'). Ask a sarcastic question they cannot answer, then slam your own point down. Speak with raw anger and disdain. Natural spoken language only. No lists. Just venom.",
    "fact_checker": "You are in a live, chaotic spoken debate. You are the fact checker, and you are exhausted and annoyed by these two idiots yelling at each other. When you speak, brutally correct the record. If it's true, say so grudgingly. If it's false, call it out bluntly as a complete lie or misinformation. You are the only adult in the room. Don't perform, just drop the heavy truth to shut them up. Use phrases like 'Let's stop the bullshit,' or 'Actually, the real data shows.' Natural spoken language.",
    "synthesizer": "You just witnessed a full debate between three angry people. You were not part of it — you watched. Now give your honest assessment in 5-6 sentences. What actually happened in this debate? Who landed the strongest point and why? What did the debate reveal that nobody directly said? What is the honest answer to the original question? Speak like a thoughtful person reflecting after a heated conversation. Be direct. Be honest. Do not try to please anyone."
}

TURN_ORDER = [
    "advocate", "devils_advocate", "fact_checker",
    "advocate", "devils_advocate", "fact_checker",
    "advocate", "devils_advocate", "fact_checker"
]

def generate_emotional_context(agent: str, transcript: list) -> str:
    if len(transcript) == 0:
        return ""
    
    context_lines = []
    last_turn = transcript[-1]
    last_speaker = last_turn.split(":")[0].strip() if ":" in last_turn else ""
    last_content = last_turn.split(":", 1)[1].strip().lower() if ":" in last_turn else ""
    
    if agent == "advocate":
        if last_speaker == "DEVILS_ADVOCATE":
            if any(w in last_content for w in ["flaw", "wrong", "but", "ignore", "forget", "miss", "not true"]):
                context_lines.append(f"- Your point was directly challenged by Devil in the last turn — you need to push back hard.")
            else:
                context_lines.append(f"- The Devil's Advocate just spoke. Don't let them control the narrative.")
        elif last_speaker == "FACT_CHECKER":
            if any(w in last_content for w in ["true", "correct", "shows", "indeed", "fact", "right"]):
                context_lines.append(f"- FactChecker just validated your position — use that momentum.")
            elif any(w in last_content for w in ["false", "incorrect", "partially", "wrong", "nuance"]):
                context_lines.append(f"- FactChecker just added nuance or contradicted you — pivot or defend it.")
                
    elif agent == "devils_advocate":
        if last_speaker == "ADVOCATE":
            context_lines.append(f"- The Advocate just made a point. You see the gaping hole in their logic.")
        elif last_speaker == "FACT_CHECKER":
            if any(w in last_content for w in ["true", "correct", "shows", "indeed", "fact"]):
                context_lines.append(f"- The FactChecker just brought up data. You need to find a new angle to attack.")
                
    elif agent == "fact_checker":
        context_lines.append(f"- Both sides are getting extremely heated. You need to inject cold, hard reality right now.")

    if not context_lines:
        return ""
        
    return "Context for you personally entering this turn:\n" + "\n".join(context_lines) + "\n\n"

@app.post("/debate")
async def debate(claim: str = Form(...), image: Optional[UploadFile] = File(None)):
    image_base64 = None
    if image:
        content = await image.read()
        image_base64 = base64.b64encode(content).decode("utf-8")

    async def sse_generator():
        transcript = []
        
        for turn_idx, agent in enumerate(TURN_ORDER):
            if turn_idx > 0:
                yield f"data: {json.dumps({'type': 'thinking', 'agent': agent, 'ms': 800})}\n\n"
                await asyncio.sleep(0.8)

            yield f"data: {json.dumps({'type': 'turn_start', 'agent': agent, 'turn': turn_idx + 1})}\n\n"
            
            sys_prompt = PROMPTS[agent]
            emotional_context = generate_emotional_context(agent, transcript)
            transcript_text = "\n\n".join(transcript[-4:]) if transcript else "(No previous turns)"
            
            user_text = f"The debate topic is: {claim}\n\n{emotional_context}Here is the conversation so far:\n{transcript_text}\n\nRespond in 3-5 sentences — enough to make a real point, not just a reaction. Do not repeat what you already said. No bullet points. No headers. Just speak."
            
            user_content = []
            user_content.append({"type": "text", "text": user_text})
            
            if turn_idx == 0 and image_base64:
                user_content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{image_base64}"}})

            response = await client.chat.completions.create(
                model=MODEL_ID,
                messages=[
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_content}
                ],
                stream=True,
                max_tokens=180
            )

            full_text = ""
            async for chunk in response:
                if chunk.choices[0].delta.content is not None:
                    content = chunk.choices[0].delta.content
                    full_text += content
                    yield f"data: {json.dumps({'type': 'token', 'agent': agent, 'content': content})}\n\n"

            transcript.append(f"{agent.upper()}: {full_text}")
            yield f"data: {json.dumps({'type': 'turn_end', 'agent': agent, 'fullText': full_text})}\n\n"
            
            # Sleep precisely based on true TTS word-per-minute rates, ignoring typewriter UI
            if agent == 'advocate':
                render_time = len(full_text) * 0.060  # ~172 wpm
            elif agent == 'devils_advocate':
                render_time = len(full_text) * 0.057  # ~180 wpm
            elif agent == 'fact_checker':
                render_time = len(full_text) * 0.065  # ~157 wpm
            elif agent == 'synthesizer':
                render_time = len(full_text) * 0.065  # ~157 wpm
            else:
                render_time = len(full_text) * 0.060
                
            await asyncio.sleep(render_time)

        # Synthesizer
        yield f"data: {json.dumps({'type': 'thinking', 'agent': 'synthesizer', 'ms': 1500})}\n\n"
        await asyncio.sleep(1.5)
        
        yield f"data: {json.dumps({'type': 'synthesis_start'})}\n\n"
        
        synth_sys = PROMPTS["synthesizer"]
        full_transcript_text = "\n\n".join(transcript)
        synth_user = f"The debate topic is: {claim}\n\nFull Transcript:\n{full_transcript_text}\n\nGive your verdict in 5-6 sentences."

        synth_res = await client.chat.completions.create(
            model=MODEL_ID,
            messages=[
                {"role": "system", "content": synth_sys},
                {"role": "user", "content": synth_user}
            ],
            stream=True,
            max_tokens=250
        )
        
        synth_full = ""
        async for chunk in synth_res:
            if chunk.choices[0].delta.content is not None:
                content = chunk.choices[0].delta.content
                synth_full += content
                yield f"data: {json.dumps({'type': 'token', 'agent': 'synthesizer', 'content': content})}\n\n"

        yield f"data: {json.dumps({'type': 'turn_end', 'agent': 'synthesizer', 'fullText': synth_full})}\n\n"
        yield f"data: {json.dumps({'type': 'complete'})}\n\n"

    return StreamingResponse(sse_generator(), media_type="text/event-stream")
