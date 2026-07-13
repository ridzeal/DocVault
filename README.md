# Doc Vault

Self-hosted app for storing and browsing AI-generated HTML system design docs.

## Quick Start

```bash
docker compose up -d
```

Open http://localhost:3000

## Features

- **Smart Upload** — just upload an HTML file, metadata (title, tags) is auto-extracted
- **AI Fallback** — when metadata is missing, uses AI API to generate it
- **Search** full-text across titles, tags, and document body (FTS5)
- **Filter** by project or tag
- **Sort** columns by title, project, or date
- **Preview** docs in a split-view iframe
- **Delete** docs (removes file + DB row)

## API

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/docs/parse | Extract metadata from HTML (returns title, tags, description) |
| POST | /api/docs | Upload doc (multipart: file + title, project, tags) |
| GET | /api/docs | List/search docs (?q=, ?project=, ?tag=, ?sort=, ?order=) |
| GET | /docs/:id | Serve HTML file for iframe preview |
| DELETE | /api/docs/:id | Delete doc + file |

## AI Metadata Extraction (Optional)

The upload flow automatically extracts title and tags from HTML content using heuristics.
If critical metadata is missing, it falls back to an AI API (OpenAI-compatible).

### Configuration

Set these environment variables to enable AI fallback:

| Variable | Description | Default |
|----------|-------------|---------|
| `AI_API_BASE_URL` | API base URL (e.g., `http://localhost:8080/v1`) | (disabled) |
| `AI_API_KEY` | API key | `no-key` |
| `AI_MODEL` | Model name | `gpt-3.5-turbo` |

### Docker Compose Example

```yaml
services:
  doc-vault:
    build: .
    ports:
      - "3000:3000"
    volumes:
      - doc-vault-data:/data
    environment:
      - AI_API_BASE_URL=http://host.docker.internal:8080/v1
      - AI_API_KEY=your-key
      - AI_MODEL=your-model
```

## Data

All data persists in a Docker volume at `/data`:

- `/data/vault.db` — SQLite database
- `/data/docs/{project}/{date}-{slug}.html` — uploaded files

## Tech Stack

- Node.js + Express
- SQLite (better-sqlite3) with FTS5
- Tailwind CSS (CDN)
- Docker
