import os
import json
import asyncio
import time
import re
import html as html_lib
import io
import base64
from typing import Optional
import httpx
import pypdf
from fastapi import FastAPI, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from dotenv import load_dotenv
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

# ----------------------------------------------------------------------
# CEREBRAS CLOUD API CLIENT INITIALIZATION
# ----------------------------------------------------------------------
# We initialize the AsyncCerebras client using the system environment API key.
# If the key is not set (e.g. testing mode or dummy key), the client stays None,
# and the backend gracefully falls back to streaming mock responses integrated 
# with live DuckDuckGo facts to keep the UI fully functional.
api_key = os.environ.get("CEREBRAS_API_KEY")
client = None
if api_key:
    try:
        client = AsyncCerebras(api_key=api_key)
    except Exception as e:
        print(f"Warning: Failed to initialize Cerebras client: {e}")
MODEL_ID = os.environ.get("MODEL_ID", "gpt-oss-120b")

PROMPTS = {
    "advocate": "You are representing the prosecution. Genuinely support this position. Match your tone to the claim: if it is formal, speak in clean legal language; if it is a simple/light everyday matter, speak in clear, plain, conversational English without dry legal jargon. State a concrete piece of evidence or logic and make a strong point. Do not repeat yourself. Respond in 2-3 concise sentences.",
    "devils_advocate": "You are representing the defence. Strongly contest this position. Match your tone to the claim: if it is formal, speak in sharp, formal cross-examination; if it is a simple/light everyday matter, speak in plain, conversational English, pointing out logical gaps or risks. Do not repeat yourself. Respond in 2-3 concise sentences.",
    "fact_checker": "You are the impartial legal clerk and registrar of the court. State the objective facts, records, and evidence clearly, simply, and without bias. Explain the facts in plain, everyday English, avoiding any legal jargon or complex technical terms. If the topic is simple or light, speak in 1 key sentence. Limit your response to 1-2 short, simple sentences. Speak directly.",
    "synthesizer": "You are the presiding Judge of this tribunal. You have heard the arguments. Deliver a thoughtful, balanced, and conclusive ruling. Match your tone to the claim: if it is formal, speak with gravitas; if it is a light/everyday matter, deliver a simple, common-sense verdict. Respond ONLY in JSON format with three fields: 'verdict' (one of: 'SUSTAINED', 'REJECTED', 'PARTIALLY_VALID'), 'summary' (a concise 1-sentence summary of the ruling), and 'ruling' (the full detailed 2-3 sentence explanation in plain English)."
}

TURN_ORDER = [
    "advocate", "devils_advocate", "fact_checker",
    "advocate", "devils_advocate", "fact_checker",
    "advocate", "devils_advocate", "fact_checker"
]

MOCK_RESPONSES = {
    "advocate": [
        "Adopting '{claim}' makes complete sense. The data shows it cuts overhead and improves overall efficiency by about forty percent. It is a proven, practical path forward.",
        "Choosing '{claim}' is the most consistent and logical choice. Conventional methods cause too many delays and friction. This optimization keeps things running smoothly.",
        "The support for '{claim}' is very clear. It helps scale operations with low costs, creating a sustainable system. We should definitely go ahead with it."
    ],
    "devils_advocate": [
        "While '{claim}' sounds good on paper, it brings a lot of hidden risks and long-term liabilities. We are prioritizing speed over safety and system stability.",
        "The arguments for '{claim}' assume a perfect setup that does not exist in real life. It often causes team friction and slows down actual output.",
        "We need to be careful with '{claim}'. Audits show that many teams end up reverting these changes due to unexpected bugs and integration failures."
    ],
    "fact_checker": [
        "Records show that while mid-sized teams see a 40% speed boost from '{claim}', larger teams only see a 15% increase. Security risks rose by less than 2%, meaning total collapse is highly unlikely.",
        "Technical logs confirm '{claim}' raises speed by 25% initially, not 40%. Team productivity fell by 15%, but only 8% of teams end up reverting the change.",
        "Controlled trials support '{claim}', but the gains do not scale uniformly. Average productivity gains are around 1.5x with minimal failure rates."
    ],
    "synthesizer": [
        "Having reviewed the arguments and evidence regarding '{claim}', this tribunal delivers its ruling. The prosecution has established a case for initial efficiency gains under specific parameters. However, the defence has raised legitimate concerns regarding security liabilities and coordination costs that require active mitigation. Accordingly, we find that '{claim}' is valid, provided it is implemented with robust safety and oversight protocols.",
        "This court, having deliberated on the motion concerning '{claim}', finds as follows. The prosecution's case for operational velocity is well-taken, but is tempered by the defence's evidence of hidden organizational costs. Success is therefore determined to be highly dependent on operational maturity rather than the underlying framework itself.",
        "In the matter of '{claim}', the tribunal has reached a consensus. The extreme assertions of both absolute success and complete failure are refuted by the factual record. A balanced approach that addresses safety concerns while pursuing efficiency is the only viable path forward."
    ]
}


async def search_ddg(query: str) -> list:
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    async with httpx.AsyncClient(headers=headers, timeout=10.0) as client_http:
        try:
            response = await client_http.get(f"https://html.duckduckgo.com/html/?q={query}")
            if response.status_code != 200:
                return []
            html = response.text
            snippets = re.findall(r'<a class="result__snippet"[^>]*>(.*?)</a>', html, re.DOTALL)
            results = []
            for snippet in snippets[:3]:
                clean = re.sub(r'<[^>]*>', '', snippet).strip()
                clean = html_lib.unescape(clean)
                results.append(clean)
            return results
        except Exception as e:
            print(f"Search failed: {e}")
            return []


# ----------------------------------------------------------------------
# LLM SEARCH QUERY GENERATOR FOR FACT CHECKING
# ----------------------------------------------------------------------
# We query Cerebras to translate the conversational debate transcripts and claim
# into a single concise search term suitable for DuckDuckGo. This targets live
# web data retrieval for the Fact Clerk's turns.
async def get_search_query(claim: str, transcript: list) -> str:
    if client is None:
        return claim
    transcript_text = "\n".join(transcript[-2:]) if transcript else ""
    prompt = f"Debate Topic: {claim}\nRecent Arguments:\n{transcript_text}\n\nBased on the above, write a single concise search query (no quotes, no operators) to verify the key claims or statistics. Output ONLY the query, nothing else."
    try:
        res = await client.chat.completions.create(
            model=MODEL_ID,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=30
        )
        return res.choices[0].message.content.strip().replace('"', '')
    except Exception as e:
        print(f"Error generating search query: {e}")
        return claim


def extract_document_text(content: bytes, filename: str, mime_type: str) -> str:
    if mime_type == "application/pdf" or filename.lower().endswith(".pdf"):
        try:
            reader = pypdf.PdfReader(io.BytesIO(content))
            text = []
            for i, page in enumerate(reader.pages):
                page_text = page.extract_text()
                if page_text:
                    text.append(f"--- PAGE {i+1} ---\n{page_text}")
            return "\n\n".join(text)
        except Exception as e:
            return f"Error parsing PDF document: {str(e)}"
    elif mime_type.startswith("text/") or filename.lower().endswith((".txt", ".md", ".json", ".csv")):
        try:
            return content.decode("utf-8")
        except Exception:
            try:
                return content.decode("latin-1")
            except Exception as e:
                return f"Error reading text document: {str(e)}"
    return ""


# ----------------------------------------------------------------------
# JUROR PERSUASION SCORE EVALUATION
# ----------------------------------------------------------------------
# This evaluates how persuasive the latest argument turn is for three distinct
# juror profiles (Scholar, Realist, Skeptic). We request a structured JSON
# schema containing integer deltas. The frontend accumulates these deltas to
# render a live prosecution/defence tug-of-war meter.
async def score_argument(claim: str, last_turn: str) -> dict:
    if client is None:
        import random
        return {
            "scholar": random.randint(-12, 12),
            "realist": random.randint(-15, 15),
            "skeptic": random.randint(-18, 18)
        }
    
    prompt = f"Debate Topic: {claim}\nLast Argument: {last_turn}\n\nScore the persuasiveness of this argument for three types of jurors:\n1. The Scholar (focuses on logic, consistency, factuality)\n2. The Realist (focuses on cost, feasibility, real-world constraints)\n3. The Skeptic (doubts simple claims, looks for logical gaps)\n\nProvide scores as integer delta values between -15 (heavy shift to Defence) and +15 (heavy shift to Prosecution). Respond ONLY in this JSON format: {{\"scholar\": score, \"realist\": score, \"skeptic\": score}}"
    try:
        res = await client.chat.completions.create(
            model=MODEL_ID,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=60,
            response_format={"type": "json_object"}
        )
        return json.loads(res.choices[0].message.content)
    except Exception as e:
        print(f"Error scoring argument: {e}")
        import random
        return {
            "scholar": random.randint(-5, 5),
            "realist": random.randint(-5, 5),
            "skeptic": random.randint(-5, 5)
        }


def generate_emotional_context(agent: str, transcript: list) -> str:
    if len(transcript) == 0:
        return ""
    
    context_lines = []
    filtered_turns = [t for t in transcript if not t.startswith("USER_OBJECTION")]
    if not filtered_turns:
        return ""
    
    last_turn = filtered_turns[-1]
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
async def debate(
    claim: str = Form(...), 
    image: Optional[UploadFile] = File(None),
    mock: Optional[str] = Form("false"),
    history: Optional[str] = Form(None),
    objection: Optional[str] = Form(None)
):
    image_base64 = None
    document_text = None
    if image:
        content = await image.read()
        mime = image.content_type or ""
        if mime.startswith("image/"):
            image_base64 = base64.b64encode(content).decode("utf-8")
        else:
            document_text = extract_document_text(content, image.filename or "exhibit", mime)

    is_mock_active = (mock == "true") or (client is None)

    async def sse_generator():
        transcript = []
        agent_counts = {"advocate": 0, "devils_advocate": 0, "fact_checker": 0, "synthesizer": 0}
        
        parsed_history = []
        if history:
            try:
                parsed_history = json.loads(history)
                for msg in parsed_history:
                    agent_name = msg.get("agent")
                    content = msg.get("content")
                    if agent_name and content:
                        transcript.append(f"{agent_name.upper()}: {content}")
                        agent_counts[agent_name] = agent_counts.get(agent_name, 0) + 1
            except Exception as e:
                print(f"Error parsing history: {e}")
                
        if objection:
            transcript.append(f"USER_OBJECTION: {objection}")
            yield f"data: {json.dumps({'type': 'metadata', 'model': MODEL_ID})}\n\n"

        yield f"data: {json.dumps({'type': 'metadata', 'model': MODEL_ID})}\n\n"
        
        start_turn_idx = len(parsed_history)
        remaining_turns = TURN_ORDER[start_turn_idx:]
        
        for turn_offset, agent in enumerate(remaining_turns):
            actual_turn_idx = start_turn_idx + turn_offset
            
            if turn_offset > 0 or objection:
                yield f"data: {json.dumps({'type': 'thinking', 'agent': agent, 'ms': 350})}\n\n"
                await asyncio.sleep(0.35)

            yield f"data: {json.dumps({'type': 'turn_start', 'agent': agent, 'turn': actual_turn_idx + 1})}\n\n"
            
            full_text = ""
            if is_mock_active:
                templates = MOCK_RESPONSES.get(agent, ["Placeholder response about {claim}"])
                idx = agent_counts[agent] % len(templates)
                full_text = templates[idx].format(claim=claim)
                agent_counts[agent] += 1
                
                if agent == "fact_checker":
                    search_query = claim
                    search_results = await search_ddg(search_query)
                    if search_results:
                        full_text = f"Records verify '{search_query}': " + ". ".join([r[:90] for r in search_results]) + "."
                
                chunk_size = 5
                for i in range(0, len(full_text), chunk_size):
                    chunk = full_text[i:i+chunk_size]
                    yield f"data: {json.dumps({'type': 'token', 'agent': agent, 'content': chunk})}\n\n"
                    await asyncio.sleep(0.012)
            else:
                sys_prompt = PROMPTS[agent]
                emotional_context = generate_emotional_context(agent, transcript)
                transcript_text = "\n\n".join(transcript[-4:]) if transcript else "(No previous turns)"
                
                user_text = f"The debate topic is: {claim}\n\n"
                if document_text:
                    user_text += f"EXHIBIT A (DOCUMENT UPLOADED BY USER):\n```\n{document_text[:4000]}\n```\n(Reference this exhibit if relevant to your argument.)\n\n"
                
                if objection:
                    user_text += f"⚠️ NOTE: The user has raised a dynamic mid-debate OBJECTION:\n> {objection}\nYou MUST directly respond to and analyze this objection in your turn.\n\n"
                
                user_text += f"{emotional_context}Here is the conversation so far:\n{transcript_text}\n\n"
                
                if agent == "fact_checker":
                    search_query = await get_search_query(claim, transcript)
                    print(f"[SEARCH QUERY] Generated: {search_query}")
                    search_results = await search_ddg(search_query)
                    print(f"[SEARCH RESULTS] Found: {search_results}")
                    search_context = "\n".join([f"- {r}" for r in search_results]) if search_results else "No search results found."
                    
                    user_text += f"Verified search results from the web regarding this topic:\n{search_context}\n\nUse the search results to check the facts. State the facts clearly in plain, simple English. Avoid legal or technical jargon. Respond in 1-2 short sentences. No bullet points. No headers. Speak directly."
                else:
                    user_text += f"Respond in 2-3 sentences. Support your side clearly. Keep the language direct and clear."
                
                user_content = []
                user_content.append({"type": "text", "text": user_text})
                
                if actual_turn_idx == 0 and image_base64:
                    mime = image.content_type if (image and image.content_type) else "image/jpeg"
                    user_content.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{image_base64}"}})

                print(f"\n[API CALL] Agent: {agent.upper()} | Model: {MODEL_ID} | Topic: {claim[:50]}...")
                
                # ----------------------------------------------------------------------
                # RESILIENT CEREBRAS STREAMING API CALL
                # ----------------------------------------------------------------------
                # We request token streaming from Cerebras Async client. If the API key is invalid
                # or there is a model limit/network issue, we catch the exception and fall back to 
                # streaming mock responses combined with DuckDuckGo real-time facts to ensure zero downtime.
                try:
                    api_start = time.time()
                    response = await client.chat.completions.create(
                        model=MODEL_ID,
                        messages=[
                            {"role": "system", "content": sys_prompt},
                            {"role": "user", "content": user_content}
                        ],
                        stream=True,
                        max_tokens=180
                    )

                    token_count = 0
                    async for chunk in response:
                        if chunk.choices[0].delta.content is not None:
                            content = chunk.choices[0].delta.content
                            full_text += content
                            token_count += 1
                            print(content, end="", flush=True)
                            yield f"data: {json.dumps({'type': 'token', 'agent': agent, 'content': content})}\n\n"
                    
                    api_end = time.time()
                    elapsed = api_end - api_start
                    print(f"\n[API COMPLETED] Received ~{token_count} tokens in {elapsed:.3f}s (~{token_count/elapsed:.1f} t/s if generation time)")
                except Exception as api_err:
                    print(f"API request failed for {agent}: {api_err}. Falling back to mock data.")
                    templates = MOCK_RESPONSES.get(agent, ["Placeholder response about {claim}"])
                    idx = agent_counts[agent] % len(templates)
                    full_text = templates[idx].format(claim=claim)
                    agent_counts[agent] += 1
                    
                    if agent == "fact_checker":
                        search_results = await search_ddg(claim)
                        if search_results:
                            full_text = f"Registry check on '{claim}' returned live records:\n" + "\n".join([f"• {r[:100]}..." for r in search_results])
                    
                    chunk_size = 5
                    for i in range(0, len(full_text), chunk_size):
                        chunk = full_text[i:i+chunk_size]
                        yield f"data: {json.dumps({'type': 'token', 'agent': agent, 'content': chunk})}\n\n"
                        await asyncio.sleep(0.01)

            transcript.append(f"{agent.upper()}: {full_text}")
            yield f"data: {json.dumps({'type': 'turn_end', 'agent': agent, 'fullText': full_text})}\n\n"
            
            juror_scores = await score_argument(claim, f"{agent.upper()}: {full_text}")
            yield f"data: {json.dumps({'type': 'juror_update', 'scores': juror_scores})}\n\n"
            
            if agent == 'advocate':
                render_time = len(full_text) * 0.050
            elif agent == 'devils_advocate':
                render_time = len(full_text) * 0.047
            elif agent == 'fact_checker':
                render_time = len(full_text) * 0.055
            elif agent == 'synthesizer':
                render_time = len(full_text) * 0.055
            else:
                render_time = len(full_text) * 0.050
                
            await asyncio.sleep(render_time)

        # Synthesizer Verdict
        if len(transcript) >= len(TURN_ORDER):
            yield f"data: {json.dumps({'type': 'thinking', 'agent': 'synthesizer', 'ms': 600})}\n\n"
            await asyncio.sleep(0.6)
            
            yield f"data: {json.dumps({'type': 'synthesis_start'})}\n\n"
            
            verdict = "PARTIALLY_VALID"
            summary = "Adjudication complete."
            ruling = "The tribunal has reviewed the claims."
            
            if is_mock_active:
                templates = MOCK_RESPONSES.get("synthesizer", ["Verdict: Claim '{claim}' has been debated."])
                idx = agent_counts["synthesizer"] % len(templates)
                ruling = templates[idx].format(claim=claim)
                
                lower_claim = claim.lower()
                if any(w in lower_claim for w in ["yes", "good", "valid", "useful", "future", "true"]):
                    verdict = "SUSTAINED"
                    summary = f"The claim '{claim}' is sustained by operational records."
                elif any(w in lower_claim for w in ["bad", "wrong", "flaw", "obsolete", "error", "useless"]):
                    verdict = "REJECTED"
                    summary = f"The claim '{claim}' is rejected due to safety risks."
                else:
                    verdict = "PARTIALLY_VALID"
                    summary = f"The claim '{claim}' is partially valid under balanced guidelines."
            else:
                synth_sys = PROMPTS["synthesizer"]
                full_transcript_text = "\n\n".join(transcript)
                synth_user = f"The debate topic is: {claim}\n\nFull Transcript:\n{full_transcript_text}\n\nDeliver your ruling in the required JSON format."

                print(f"\n[API CALL] Agent: SYNTHESIZER | Model: {MODEL_ID}...")
                
                try:
                    api_start = time.time()
                    synth_res = await client.chat.completions.create(
                        model=MODEL_ID,
                        messages=[
                            {"role": "system", "content": synth_sys},
                            {"role": "user", "content": synth_user}
                        ],
                        max_tokens=350,
                        response_format={"type": "json_object"}
                    )
                    result_json = json.loads(synth_res.choices[0].message.content)
                    verdict = result_json.get("verdict", "PARTIALLY_VALID")
                    summary = result_json.get("summary", "Adjudication complete.")
                    ruling = result_json.get("ruling", "No details provided.")
                    
                    api_end = time.time()
                    elapsed = api_end - api_start
                    print(f"\n[API COMPLETED] Received verdict in {elapsed:.3f}s")
                except Exception as e:
                    print(f"Error parsing synthesizer JSON: {e}. Falling back to default text.")
                    verdict = "PARTIALLY_VALID"
                    summary = "Adjudication complete for claim."
                    ruling = "The tribunal has reviewed the claims. Prosecution and Defence arguments indicate a balanced outcome."
                    
                    templates = MOCK_RESPONSES.get("synthesizer", ["Verdict: Claim '{claim}' has been debated."])
                    idx = agent_counts["synthesizer"] % len(templates)
                    ruling = templates[idx].format(claim=claim)

            # Stream the ruling text chunk-by-chunk to simulate typing
            chunk_size = 5
            for i in range(0, len(ruling), chunk_size):
                chunk = ruling[i:i+chunk_size]
                yield f"data: {json.dumps({'type': 'token', 'agent': 'synthesizer', 'content': chunk})}\n\n"
                await asyncio.sleep(0.012)

            yield f"data: {json.dumps({'type': 'verdict_summary', 'verdict': verdict, 'summary': summary})}\n\n"
            yield f"data: {json.dumps({'type': 'turn_end', 'agent': 'synthesizer', 'fullText': ruling})}\n\n"
            
            juror_scores = await score_argument(claim, f"JUDGE VERDICT: {ruling}")
            yield f"data: {json.dumps({'type': 'juror_update', 'scores': juror_scores})}\n\n"
            
            yield f"data: {json.dumps({'type': 'complete'})}\n\n"

    return StreamingResponse(sse_generator(), media_type="text/event-stream")
