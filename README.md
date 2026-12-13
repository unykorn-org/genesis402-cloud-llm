# Genesis402 Cloud LLM (`genesis402-cloud-ollama`)

Cloudflare Workers AI adapter exposing an Ollama-compatible HTTP API (`/api/tags`, `/api/ps`, `/api/chat`, `/api/embed`) for Oracle Cloud (`unykorn-rail-01`) with zero local GPU dependency.

## Endpoints

| Route | Auth | Purpose |
| :--- | :--- | :--- |
| `GET /health` | Public | Health check (`{"ok":true,"backend":"cloudflare-workers-ai"}`) |
| `GET /api/tags` | `Bearer AUTH_SECRET` | Lists `qwen2.5:7b`, `qwen2.5-coder:14b`, and `nomic-embed-text:latest` |
| `GET /api/ps` | `Bearer AUTH_SECRET` | Reports all 3 models resident for upstream gate readiness |
| `POST /api/chat` | `Bearer AUTH_SECRET` | Chat/JSON completions (`@cf/meta/llama-3.1-8b-instruct-fast`, fallback `@cf/meta/llama-3.1-8b-instruct`; coder routes to `@cf/qwen/qwen2.5-coder-32b-instruct`) |
| `POST /api/embed` | `Bearer AUTH_SECRET` | 768-dim embeddings via `@cf/baai/bge-base-en-v1.5` |

## Architecture

1. All `/api/*` routes enforce constant-time `Bearer AUTH_SECRET` comparison (`SHA-256` + `timingSafeEqual`).
2. Oracle Cloud (`unykorn-rail-01`) runs a loopback-only Node proxy (`127.0.0.1:11435`) holding `CLOUD_LLM_URL` and `CLOUD_LLM_SECRET` in `/etc/genesis402/cloud-llm.env` (`chmod 600`), keeping the laptop Tailscale tunnel (`127.0.0.1:11434`) only as a last-resort `>= 500` / transport fallback.
3. Both `genesis402-task@green` and `rail-guardian` use `OLLAMA_URL=http://127.0.0.1:11435`.

## Tests & Deployment

```bash
npm test
npx wrangler secret put AUTH_SECRET
npx wrangler deploy
```
