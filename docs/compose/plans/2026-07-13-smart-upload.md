# Smart Upload — Auto-Extract Metadata Implementation Plan

> [!NOTE]
> This document may not reflect the current implementation.
> See the final report for up-to-date state:
> [Final Report](../reports/doc-vault.md)

> **For agentic workers:** REQUIRED SUB-SKILL: Use compose:subagent (recommended) or compose:execute to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Simplify the upload flow to accept only an HTML file, automatically extract title/tags from content via heuristics with AI fallback, and let users review before saving.

**Architecture:** Two-step upload: POST /api/docs/parse extracts metadata from HTML (heuristic + AI fallback), POST /api/docs saves the final doc. Server uses cheerio for HTML parsing. AI integration via OpenAI-compatible API with configurable base URL.

**Tech Stack:** Node.js, Express, cheerio (HTML parsing), OpenAI-compatible API (optional)

## Global Constraints

- No auth required (sits behind existing Nginx + Cloudflare Tunnel)
- AI API is optional — heuristics must work standalone
- Env vars: `AI_API_BASE_URL`, `AI_API_KEY`, `AI_MODEL`
- Timestamps use `datetime('now')` (SQLite default)
- Max file size: 10MB (existing multer limit)

---

### Task 1: Install cheerio for HTML parsing

**Covers:** HTML metadata extraction dependency

**Files:**
- Modify: `package.json`

**Interfaces:**
- Consumes: (none)
- Produces: cheerio available for import

- [ ] **Step 1: Install cheerio**

Run: `npm install cheerio`

- [ ] **Step 2: Verify package.json updated**

Run: `cat package.json | grep cheerio`
Expected: `"cheerio": "^1.x.x"`

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "deps: add cheerio for HTML parsing"
```

---

### Task 2: Create HTML metadata extraction utility

**Covers:** Heuristic metadata extraction from HTML

**Files:**
- Create: `utils/extract-metadata.js`

**Interfaces:**
- Consumes: HTML string
- Produces: `{ title: string, tags: string[], description: string }`

- [ ] **Step 1: Create utils/extract-metadata.js**

```javascript
import * as cheerio from 'cheerio';

/**
 * Extract metadata from HTML content using heuristics.
 * @param {string} html - Raw HTML content
 * @returns {{ title: string, tags: string[], description: string }}
 */
export function extractMetadata(html) {
  const $ = cheerio.load(html);

  // Remove script/style elements
  $('script, style, noscript').remove();

  // Extract title: <title> → <h1> → og:title → first meaningful text
  let title = '';
  const titleTag = $('title').first().text().trim();
  if (titleTag) {
    title = titleTag;
  } else {
    const h1 = $('h1').first().text().trim();
    if (h1) {
      title = h1;
    } else {
      const ogTitle = $('meta[property="og:title"]').attr('content');
      if (ogTitle) {
        title = ogTitle.trim();
      }
    }
  }

  // Extract tags from: meta keywords, headings, bold/strong text
  const tags = new Set();

  // Meta keywords
  const metaKeywords = $('meta[name="keywords"]').attr('content');
  if (metaKeywords) {
    metaKeywords.split(',').forEach(k => {
      const trimmed = k.trim().toLowerCase();
      if (trimmed && trimmed.length < 30) tags.add(trimmed);
    });
  }

  // Extract heading text as potential tags
  $('h1, h2, h3').each((_, el) => {
    const text = $(el).text().trim();
    if (text && text.length < 50) {
      // Clean and add as tag
      const cleaned = text.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim();
      if (cleaned.split(/\s+/).length <= 4) {
        tags.add(cleaned);
      }
    }
  });

  // Extract strong/bold text as tags
  $('strong, b').each((_, el) => {
    const text = $(el).text().trim();
    if (text && text.length > 2 && text.length < 30) {
      const cleaned = text.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim();
      if (cleaned.split(/\s+/).length <= 3) {
        tags.add(cleaned);
      }
    }
  });

  // Extract description from meta or first paragraph
  let description = '';
  const ogDesc = $('meta[property="og:description"]').attr('content') ||
                 $('meta[name="description"]').attr('content');
  if (ogDesc) {
    description = ogDesc.trim();
  } else {
    const firstP = $('p').first().text().trim();
    if (firstP) {
      description = firstP.slice(0, 200);
    }
  }

  // Get body text for AI fallback context
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim().slice(0, 2000);

  return {
    title: title.slice(0, 200),
    tags: [...tags].slice(0, 10),
    description: description.slice(0, 500),
    bodyText
  };
}
```

- [ ] **Step 2: Commit**

```bash
git add utils/extract-metadata.js
git commit -m "feat: HTML metadata extraction utility"
```

---

### Task 3: Create AI API integration for fallback

**Covers:** AI fallback for missing title/tags

**Files:**
- Create: `utils/ai-extract.js`

**Interfaces:**
- Consumes: HTML content, existing heuristic metadata
- Produces: `{ title: string, tags: string[] }` or null on failure

- [ ] **Step 1: Create utils/ai-extract.js**

```javascript
/**
 * Use AI API to extract metadata when heuristics fail.
 * Supports OpenAI-compatible APIs (local or remote).
 * @param {string} html - Raw HTML content
 * @param {object} existing - Existing heuristic metadata { title, tags }
 * @returns {Promise<{ title: string, tags: string[] } | null>}
 */
export async function aiExtractMetadata(html, existing) {
  const baseUrl = process.env.AI_API_BASE_URL;
  const apiKey = process.env.AI_API_KEY || 'no-key';
  const model = process.env.AI_MODEL || 'gpt-3.5-turbo';

  if (!baseUrl) return null;

  // Truncate HTML for context window
  const truncatedHtml = html.slice(0, 8000);

  const prompt = `Analyze this HTML document and extract metadata.
Return ONLY a JSON object with these fields:
- "title": A concise, descriptive title (5-15 words)
- "tags": An array of 2-5 relevant topic tags (lowercase, no spaces, use hyphens for multi-word)

Current extracted metadata:
- Title: "${existing.title || 'MISSING'}"
- Tags: ${existing.tags.length > 0 ? existing.tags.join(', ') : 'NONE'}

HTML content:
${truncatedHtml}

Return JSON only, no markdown:`;

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3,
        max_tokens: 200
      })
    });

    if (!response.ok) {
      console.error('AI API error:', response.status, await response.text());
      return null;
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content?.trim();

    if (!content) return null;

    // Parse JSON response (handle markdown code blocks)
    const jsonStr = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const result = JSON.parse(jsonStr);

    // Validate and clean
    const title = result.title?.trim().slice(0, 200) || existing.title || '';
    const tags = Array.isArray(result.tags)
      ? result.tags.map(t => String(t).toLowerCase().trim()).filter(t => t.length > 0).slice(0, 10)
      : existing.tags;

    return { title, tags };
  } catch (err) {
    console.error('AI extraction failed:', err.message);
    return null;
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add utils/ai-extract.js
git commit -m "feat: AI API integration for metadata extraction fallback"
```

---

### Task 4: Add POST /api/docs/parse endpoint

**Covers:** New parse endpoint for metadata extraction

**Files:**
- Modify: `server.js`

**Interfaces:**
- Consumes: HTML file via multer
- Produces: JSON `{ title, tags, description, bodyText }`

- [ ] **Step 1: Add imports and parse endpoint to server.js**

Add at top of file after existing imports:

```javascript
import { extractMetadata } from './utils/extract-metadata.js';
import { aiExtractMetadata } from './utils/ai-extract.js';
```

Add after the POST /api/docs route:

```javascript
// POST /api/docs/parse — extract metadata from HTML without saving
app.post('/api/docs/parse', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'file is required' });

    const htmlContent = req.file.buffer.toString('utf-8');
    const metadata = extractMetadata(htmlContent);

    // Check if AI fallback is needed (title or tags missing)
    const needsAI = !metadata.title || metadata.tags.length === 0;
    let aiResult = null;

    if (needsAI) {
      aiResult = await aiExtractMetadata(htmlContent, {
        title: metadata.title,
        tags: metadata.tags
      });
    }

    // Merge results: AI fills in gaps
    const title = metadata.title || aiResult?.title || '';
    const tags = metadata.tags.length > 0 ? metadata.tags : (aiResult?.tags || []);

    res.json({
      title,
      tags,
      description: metadata.description,
      bodyText: metadata.bodyText
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});
```

- [ ] **Step 2: Update POST /api/docs to accept optional title**

Change the title validation in POST /api/docs from:

```javascript
if (!title) return res.status(400).json({ error: 'title is required' });
```

To:

```javascript
if (!title) return res.status(400).json({ error: 'title is required (call /api/docs/parse first)' });
```

- [ ] **Step 3: Commit**

```bash
git add server.js
git commit -m "feat: add POST /api/docs/parse endpoint for metadata extraction"
```

---

### Task 5: Update frontend upload modal and review panel

**Covers:** Simplified upload UI with metadata review

**Files:**
- Modify: `public/index.html`

**Interfaces:**
- Consumes: POST /api/docs/parse, POST /api/docs
- Produces: Two-step upload flow with review

- [ ] **Step 1: Replace upload modal HTML**

Replace the existing upload-modal div (lines 71-101) with:

```html
<!-- Upload Modal -->
<div id="upload-modal" class="fixed inset-0 bg-black/40 hidden items-center justify-center z-50">
  <div class="bg-white rounded-lg shadow-xl w-full max-w-lg p-6">
    <!-- Step 1: File Upload -->
    <div id="upload-step1">
      <h2 class="text-lg font-semibold mb-4">Upload Document</h2>
      <form id="upload-form" enctype="multipart/form-data" class="space-y-4">
        <div>
          <label class="block text-sm font-medium mb-1">HTML File *</label>
          <input name="file" type="file" accept=".html" required class="w-full text-sm">
        </div>
        <div>
          <label class="block text-sm font-medium mb-1">Project (optional)</label>
          <input name="project" placeholder="e.g. my-app" class="w-full border rounded px-3 py-2 text-sm">
        </div>
        <div id="upload-progress" class="hidden">
          <div class="flex items-center gap-2 text-sm text-gray-600">
            <svg class="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            <span>Analyzing document...</span>
          </div>
        </div>
        <div class="flex justify-end gap-3">
          <button type="button" onclick="closeUpload()" class="px-4 py-2 text-sm border rounded hover:bg-gray-50">Cancel</button>
          <button type="submit" id="upload-next-btn" class="px-4 py-2 text-sm bg-blue-600 text-white rounded hover:bg-blue-700">Next</button>
        </div>
      </form>
    </div>

    <!-- Step 2: Review & Edit Metadata -->
    <div id="upload-step2" class="hidden">
      <h2 class="text-lg font-semibold mb-4">Review Metadata</h2>
      <form id="review-form" class="space-y-4">
        <div>
          <label class="block text-sm font-medium mb-1">Title *</label>
          <input name="title" id="review-title" required class="w-full border rounded px-3 py-2 text-sm">
        </div>
        <div>
          <label class="block text-sm font-medium mb-1">Tags (comma-separated)</label>
          <input name="tags" id="review-tags" placeholder="design, system, api" class="w-full border rounded px-3 py-2 text-sm">
        </div>
        <div>
          <label class="block text-sm font-medium mb-1">Description</label>
          <textarea name="description" id="review-description" rows="2" class="w-full border rounded px-3 py-2 text-sm" readonly></textarea>
        </div>
        <input type="hidden" name="project" id="review-project">
        <input type="hidden" name="file-content" id="review-file-content">
        <div class="flex justify-end gap-3">
          <button type="button" onclick="backToStep1()" class="px-4 py-2 text-sm border rounded hover:bg-gray-50">Back</button>
          <button type="submit" class="px-4 py-2 text-sm bg-blue-600 text-white rounded hover:bg-blue-700">Save</button>
        </div>
      </form>
    </div>
  </div>
</div>
```

- [ ] **Step 2: Replace upload script logic**

Replace the existing upload form event listener (lines 197-203) and related functions with:

```javascript
let pendingFile = null;

async function fetchDocs() {
  const q = document.getElementById('search').value;
  const project = document.getElementById('filter-project').value;
  const tag = document.getElementById('filter-tag').value;
  const params = new URLSearchParams({ sort: currentSort, order: currentOrder });
  if (q) params.set('q', q);
  if (project) params.set('project', project);
  if (tag) params.set('tag', tag);

  const res = await fetch('/api/docs?' + params.toString());
  docs = await res.json();
  renderTable();
  updateFilters();
}

function renderTable() {
  const tbody = document.getElementById('doc-table');
  const empty = document.getElementById('empty-msg');
  const splitView = document.getElementById('split-view');

  if (docs.length === 0) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
    splitView.classList.add('hidden-preview');
    return;
  }

  empty.classList.add('hidden');
  splitView.classList.remove('hidden-preview');

  tbody.innerHTML = docs.map(d => {
    const tagBadges = (d.tags || '').split(',').filter(Boolean).map(t =>
      '<span class="inline-block bg-gray-100 text-gray-600 text-xs px-2 py-0.5 rounded mr-1">' + esc(t.trim()) + '</span>'
    ).join('');
    return '<tr class="hover:bg-gray-50 cursor-pointer" onclick="preview(' + d.id + ')" data-id="' + d.id + '">' +
      '<td class="px-4 py-3 font-medium">' + esc(d.title) + '</td>' +
      '<td class="px-4 py-3 text-gray-600">' + esc(d.project || '') + '</td>' +
      '<td class="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">' + (d.created_at || '') + '</td>' +
      '<td class="px-4 py-3 text-xs">' + tagBadges + '</td>' +
      '<td class="px-4 py-3 text-center">' +
        '<button onclick="event.stopPropagation(); deleteDoc(' + d.id + ')" class="text-red-500 hover:text-red-700 text-xs px-2 py-1 rounded hover:bg-red-50">&#10005;</button>' +
      '</td>' +
    '</tr>';
  }).join('');
}

function updateFilters() {
  const projects = [...new Set(docs.map(d => d.project).filter(Boolean))];
  const allTags = [...new Set(docs.flatMap(d => (d.tags || '').split(',').map(t => t.trim()).filter(Boolean)))];

  const projSel = document.getElementById('filter-project');
  const curProj = projSel.value;
  projSel.innerHTML = '<option value="">All Projects</option>' +
    projects.map(p => '<option value="' + esc(p) + '"' + (p === curProj ? ' selected' : '') + '>' + esc(p) + '</option>').join('');

  const tagSel = document.getElementById('filter-tag');
  const curTag = tagSel.value;
  tagSel.innerHTML = '<option value="">All Tags</option>' +
    allTags.map(t => '<option value="' + esc(t) + '"' + (t === curTag ? ' selected' : '') + '>' + esc(t) + '</option>').join('');
}

function preview(id) {
  document.getElementById('split-view').classList.remove('hidden-preview');
  document.getElementById('preview-frame').src = '/docs/' + id;
  document.querySelectorAll('#doc-table tr').forEach(tr => {
    tr.classList.toggle('selected', tr.dataset.id == id);
  });
}

async function deleteDoc(id) {
  if (!confirm('Delete this doc?')) return;
  await fetch('/api/docs/' + id, { method: 'DELETE' });
  fetchDocs();
}

function openUpload() {
  const modal = document.getElementById('upload-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.getElementById('upload-step1').classList.remove('hidden');
  document.getElementById('upload-step2').classList.add('hidden');
}

function closeUpload() {
  const modal = document.getElementById('upload-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  document.getElementById('upload-form').reset();
  document.getElementById('review-form').reset();
  document.getElementById('upload-progress').classList.add('hidden');
  document.getElementById('upload-next-btn').disabled = false;
  pendingFile = null;
}

function backToStep1() {
  document.getElementById('upload-step1').classList.remove('hidden');
  document.getElementById('upload-step2').classList.add('hidden');
}

// Step 1: Parse file
document.getElementById('upload-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const file = form.get('file');
  const project = form.get('project');

  if (!file) return;

  // Store file for later
  pendingFile = file;

  // Show progress
  document.getElementById('upload-progress').classList.remove('hidden');
  document.getElementById('upload-next-btn').disabled = true;

  try {
    // Parse metadata
    const parseForm = new FormData();
    parseForm.append('file', file);

    const parseRes = await fetch('/api/docs/parse', { method: 'POST', body: parseForm });
    const metadata = await parseRes.json();

    if (!parseRes.ok) {
      throw new Error(metadata.error || 'Failed to parse document');
    }

    // Fill review form
    document.getElementById('review-title').value = metadata.title || '';
    document.getElementById('review-tags').value = (metadata.tags || []).join(', ');
    document.getElementById('review-description').value = metadata.description || '';
    document.getElementById('review-project').value = project || 'general';
    document.getElementById('review-file-content').value = await file.text();

    // Show step 2
    document.getElementById('upload-step1').classList.add('hidden');
    document.getElementById('upload-step2').classList.remove('hidden');
  } catch (err) {
    alert('Failed to analyze document: ' + err.message);
  } finally {
    document.getElementById('upload-progress').classList.add('hidden');
    document.getElementById('upload-next-btn').disabled = false;
  }
});

// Step 2: Save document
document.getElementById('review-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);

  const title = form.get('title');
  const tags = form.get('tags');
  const project = form.get('project');
  const fileContent = form.get('file-content');

  if (!title) {
    alert('Title is required');
    return;
  }

  // Create file from stored content
  const blob = new Blob([fileContent], { type: 'text/html' });
  const saveForm = new FormData();
  saveForm.append('title', title);
  saveForm.append('tags', tags);
  saveForm.append('project', project);
  saveForm.append('file', blob, pendingFile?.name || 'document.html');

  try {
    const res = await fetch('/api/docs', { method: 'POST', body: saveForm });
    if (res.ok) {
      closeUpload();
      fetchDocs();
    } else {
      const err = await res.json();
      alert('Upload failed: ' + (err.error || 'Unknown error'));
    }
  } catch (err) {
    alert('Upload failed: ' + err.message);
  }
});

document.querySelectorAll('[data-sort]').forEach(th => {
  th.addEventListener('click', () => {
    const col = th.dataset.sort;
    if (currentSort === col) currentOrder = currentOrder === 'asc' ? 'desc' : 'asc';
    else { currentSort = col; currentOrder = 'asc'; }
    fetchDocs();
  });
});

document.getElementById('search').addEventListener('input', () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(fetchDocs, 300);
});

document.getElementById('filter-project').addEventListener('change', fetchDocs);
document.getElementById('filter-tag').addEventListener('change', fetchDocs);

function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

fetchDocs();
```

- [ ] **Step 3: Commit**

```bash
git add public/index.html
git commit -m "feat: simplified upload with metadata review panel"
```

---

### Task 6: Add env var documentation to README

**Covers:** Documentation for AI API configuration

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: (none)
- Produces: Updated docs

- [ ] **Step 1: Update README.md**

Add after the "## Features" section:

```markdown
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
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: add AI API configuration section"
```

---

### Task 7: Verify end-to-end functionality

**Covers:** Full integration test

**Files:**
- (none)

**Interfaces:**
- Consumes: All previous tasks
- Produces: Verified working feature

- [ ] **Step 1: Start dev server**

Run: `npm run dev`
Expected: Server starts on port 3000

- [ ] **Step 2: Test parse endpoint without AI**

Run:
```bash
curl -X POST http://localhost:3000/api/docs/parse \
  -F "file=@test.html"
```

Create a test file `test.html` first:
```html
<!DOCTYPE html>
<html>
<head><title>My System Design Doc</title></head>
<body>
  <h1>Authentication System</h1>
  <h2>Overview</h2>
  <p>This document covers the auth system design.</p>
  <strong>JWT</strong> and <strong>OAuth</strong> are used.
</body>
</html>
```

Expected response:
```json
{
  "title": "My System Design Doc",
  "tags": ["authentication system", "overview", "jwt", "oauth"],
  "description": "This document covers the auth system design.",
  "bodyText": "..."
}
```

- [ ] **Step 3: Test full upload flow**

1. Open http://localhost:3000
2. Click "Upload Doc"
3. Select test.html, click "Next"
4. Verify metadata is extracted and shown in review panel
5. Edit title/tags if needed
6. Click "Save"
7. Verify doc appears in table with correct metadata

- [ ] **Step 4: Test upload without title tag**

Create `no-title.html`:
```html
<!DOCTYPE html>
<html>
<body>
  <p>Some content without a title tag</p>
</body>
</html>
```

Upload via curl:
```bash
curl -X POST http://localhost:3000/api/docs/parse \
  -F "file=@no-title.html"
```

Expected: title should be empty or extracted from content

- [ ] **Step 5: Commit any fixes**

```bash
git add -A
git commit -m "fix: edge cases from integration testing"
```
