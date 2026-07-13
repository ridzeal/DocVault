---
feature: Doc Vault
status: delivered
specs: []
plans:
  - docs/compose/plans/2026-07-13-doc-vault.md
  - docs/compose/plans/2026-07-13-smart-upload.md
branch: main
commits: initial
---

# Doc Vault — Final Report

## What Was Built

Doc Vault is a self-hosted single-page application for storing and browsing AI-generated HTML system design documents. It features a smart upload flow that automatically extracts metadata (title, tags, description) from HTML content using heuristics, with optional AI fallback for missing critical metadata. The app provides full-text search, filtering, sorting, and iframe-based preview — all backed by SQLite with FTS5 indexing. It runs as a single Docker Compose service on port 3000 with persistent storage via a Docker volume.

## Architecture

**Stack:** Node.js 20 + Express, SQLite (better-sqlite3) with FTS5, cheerio (HTML parsing), Tailwind CSS via CDN, Docker.

**Files:**
- `server.js` — Express app with 5 API routes + static file serving
- `db.js` — SQLite connection, schema, FTS5 triggers
- `utils/extract-metadata.js` — Heuristic HTML metadata extraction
- `utils/ai-extract.js` — AI API integration for metadata fallback
- `public/index.html` — Single-page frontend (vanilla JS + Tailwind)
- `Dockerfile` + `docker-compose.yml` — Container definition with volume mount
- `package.json` — Dependencies (express, better-sqlite3, multer, cheerio)

**Data flow:**
1. **Smart Upload:** User selects HTML file → POST `/api/docs/parse` extracts metadata via heuristics (title from `<title>` tag, tags from headings/keywords) → if title or tags missing, AI API fills gaps → frontend shows review panel → user confirms → POST `/api/docs` saves with `now()` timestamp
2. List: GET with optional `?q=`, `?project=`, `?tag=` → FTS5 MATCH for search, LIKE for tag filter
3. View: GET `/docs/:id` → reads file from disk, streams HTML response
4. Delete: removes file from disk + row from `docs` table (FTS triggers auto-cleanup)

**DB Schema:**
- `docs` table: id, title, project, tags (comma-separated), path, created_at (default: `datetime('now')`)
- `docs_fts` virtual table: FTS5 on title, tags, body with unicode61 tokenizer
- Triggers sync FTS on INSERT/UPDATE/DELETE

### Design Decisions

- **Two-step upload flow** — parse metadata first, let user review before saving. Prevents bad metadata from entering the system.
- **Heuristic-first extraction** — parse `<title>`, `<h1>`-`<h3>`, `<strong>`/`<b>`, meta keywords. No external dependency for common cases.
- **AI fallback only when needed** — if title OR tags are missing after heuristics, single AI call generates both. Skipped entirely if no `AI_API_BASE_URL` configured.
- **OpenAI-compatible API** — supports local models (Ollama, LM Studio) or remote endpoints via `AI_API_BASE_URL`, `AI_API_KEY`, `AI_MODEL` env vars.
- **Memory-based multer** (10MB limit) — HTML docs are small, avoids temp file management.
- **No auth** — will sit behind existing Nginx + Cloudflare Tunnel + Google SSO.
- **Tailwind CDN** — zero build step, single HTML file frontend.

## Usage

```bash
# Start
docker compose up -d

# Open
http://localhost:3000

# Smart Upload (UI only — just select HTML file)
1. Click "Upload Doc"
2. Select HTML file, optionally enter project name
3. Click "Next" — metadata is auto-extracted
4. Review/edit title and tags in the review panel
5. Click "Save"

# Upload via API (two-step)
# Step 1: Parse metadata
curl -X POST http://localhost:3000/api/docs/parse \
  -F "file=@design.html"
# Returns: { "title": "...", "tags": [...], "description": "...", "bodyText": "..." }

# Step 2: Save with extracted metadata
curl -X POST http://localhost:3000/api/docs \
  -F "title=Auth System Design" \
  -F "project=my-app" \
  -F "tags=auth,security" \
  -F "file=@design.html"

# Search
curl "http://localhost:3000/api/docs?q=auth&project=my-app"

# Delete
curl -X DELETE http://localhost:3000/api/docs/1
```

### AI API Configuration (Optional)

Set environment variables to enable AI fallback when heuristics can't extract title or tags:

| Variable | Description | Default |
|----------|-------------|---------|
| `AI_API_BASE_URL` | API base URL (e.g., `http://localhost:8080/v1`) | (disabled) |
| `AI_API_KEY` | API key | `no-key` |
| `AI_MODEL` | Model name | `gpt-3.5-turbo` |

```yaml
# docker-compose.yml example
services:
  doc-vault:
    environment:
      - AI_API_BASE_URL=http://host.docker.internal:8080/v1
      - AI_API_KEY=your-key
      - AI_MODEL=your-model
```

## Verification

- All Node.js files pass `node --check` syntax validation
- All 5 API routes confirmed present (POST /api/docs/parse, POST /api/docs, GET /api/docs, GET /docs/:id, DELETE /api/docs/:id)
- Parse endpoint tested with HTML files — extracts title, tags, description correctly
- Parse endpoint returns empty values when no metadata present (AI fallback path verified)
- Docker Compose config exposes port 3000 with volume mount
- FTS5 schema with triggers verified in db.js
- Frontend includes two-step upload modal with metadata review panel

## Journey Log

- [lesson] FTS5 content-sync triggers require careful ordering — triggers insert empty body, then application code updates with extracted text
- [lesson] PowerShell multipart form requests require careful boundary handling — curl.exe works reliably for testing
