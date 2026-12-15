# CruxAI

CruxAI takes a claim and has AI agents argue about it. One argues for it, one argues against it, a third looks up facts, and a judge gives a verdict: sustained, rejected or partially valid. The text streams into the page as it's written, and the model runs on Cerebras.

Live: [crux-ai-sandy.vercel.app](https://crux-ai-sandy.vercel.app)

![A debate in the browser: prosecution, defence and registrar cards fill in, then the final judgment appears](docs/media/debate.gif)

*This recording is demo mode, so the arguments are scripted placeholders and the numbers in them mean nothing. It's also sped up. See [Demo mode](#demo-mode).*

## How a debate goes

1. You type a claim. You can attach an image, a PDF or a text file as an exhibit.
2. Three agents take turns for two rounds, six turns in all. The Advocate argues for the claim, the Devil's Advocate argues against it, and the Fact-Checker adds facts. Each agent is shown the earlier turns and told what the last speaker just said, so they respond to each other.
3. The Judge reads the whole transcript and returns a verdict, a one-line summary and a short ruling.
4. The backend streams every turn to the browser over server-sent events.

While it runs, a panel of three jurors (a scholar, a realist and a skeptic) scores how persuasive each argument was, and you can raise an objection mid-debate that the agents have to answer in their next turn.

```mermaid
flowchart LR
    C["Claim"] --> R["2 rounds<br/>Advocate, Devil's Advocate, Fact-Checker"]
    R --> J["Judge"]
    J --> B["Streamed to the browser"]
    R -.-> B
```

The Fact-Checker isn't a fact-checking system. It asks the model for a search query, runs one DuckDuckGo search and pastes the top three snippets into its prompt. That's fine for a quick sanity check, but it can be wrong, and the Judge is a language model giving an opinion, not a ruling you can rely on.

## Run it

You need Python 3, Node.js 20 or newer and a [Cerebras API key](https://cloud.cerebras.ai).

Backend:

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export CEREBRAS_API_KEY=your-key-here
uvicorn main:app --port 8000
```

Frontend, in a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000. The page talks to `http://localhost:8000` unless you set `NEXT_PUBLIC_API_URL`.

| Variable | Where | Meaning |
|---|---|---|
| `CEREBRAS_API_KEY` | backend | Your Cerebras key. Without it the backend runs in demo mode. |
| `MODEL_ID` | backend | Model to use. Default `gpt-oss-120b`. |
| `NEXT_PUBLIC_API_URL` | frontend | Backend URL. Default `http://localhost:8000` locally and `/_backend` when deployed. |

The backend also reads a `.env` file. `vercel.json` deploys both parts to Vercel, with the backend under `/_backend`.

## Demo mode

If `CEREBRAS_API_KEY` isn't set, the backend plays scripted lines with your claim filled in, so the UI still works without a key. In this mode:

- The Advocate, Devil's Advocate and Judge are canned text.
- The Fact-Checker runs a real search and shows what it finds. If the search returns nothing, it falls back to a scripted line that contains made-up statistics, such as a "40% speed boost".
- The juror scores are random numbers.
- The tokens-per-second badge measures the typing delay of the scripted text, not a model.

If a request to Cerebras fails during a normal run, that turn quietly falls back to the same scripted text, so if a debate looks canned, check the backend log.

## Limits

- It has no login and no rate limit. Don't put a backend with your key on the public internet.
- Facts come from one web search per Fact-Checker turn, with nothing checking the sources.
- Exhibits are read as text (PDFs included) or passed to the model as an image, so a scanned PDF won't work.
