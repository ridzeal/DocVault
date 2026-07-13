import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import db from './db.js';
import { extractMetadata } from './utils/extract-metadata.js';
import { aiExtractMetadata } from './utils/ai-extract.js';

const app = express();
const PORT = 3000;
const DATA_DIR = path.join(process.cwd(), 'data', 'docs');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

app.use(express.json());
app.use(express.static('public'));

function slugify(text) {
  return text.toString().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 80);
}

// POST /api/docs — upload a doc
app.post('/api/docs', upload.single('file'), (req, res) => {
  try {
    const { title, project, tags, date } = req.body;
    if (!title) return res.status(400).json({ error: 'title is required (call /api/docs/parse first)' });
    if (!req.file) return res.status(400).json({ error: 'file is required' });

    const projectSlug = project || 'general';
    const dateStr = date || new Date().toISOString().slice(0, 10);
    const fileSlug = slugify(title);
    const filename = `${dateStr}-${fileSlug}.html`;
    const dirPath = path.join(DATA_DIR, projectSlug);

    fs.mkdirSync(dirPath, { recursive: true });
    const filePath = path.join(dirPath, filename);
    const relPath = path.join(projectSlug, filename);

    fs.writeFileSync(filePath, req.file.buffer);

    const htmlContent = req.file.buffer.toString('utf-8');
    const bodyText = htmlContent.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 5000);

    const info = db.prepare('INSERT INTO docs (title, project, tags, path) VALUES (?, ?, ?, ?)')
      .run(title, projectSlug, tags || '', relPath);

    // Update FTS with extracted body text
    db.prepare("INSERT INTO docs_fts(docs_fts, rowid, title, tags, body) VALUES ('delete', ?, ?, ?, '')")
      .run(info.lastInsertRowid, title, tags || '');
    db.prepare('INSERT INTO docs_fts(rowid, title, tags, body) VALUES (?, ?, ?, ?)')
      .run(info.lastInsertRowid, title, tags || '', bodyText);

    res.json({ id: Number(info.lastInsertRowid), title, project: projectSlug, tags: tags || '', path: relPath });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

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

// GET /api/docs — list/search docs
app.get('/api/docs', (req, res) => {
  try {
    const { project, tag, q, sort = 'created_at', order = 'desc' } = req.query;
    const validSorts = ['title', 'project', 'created_at'];
    const sortCol = validSorts.includes(sort) ? sort : 'created_at';
    const sortOrder = order === 'asc' ? 'ASC' : 'DESC';

    let rows;
    if (q) {
      rows = db.prepare(`
        SELECT d.id, d.title, d.project, d.tags, d.path, d.created_at
        FROM docs d
        JOIN docs_fts f ON d.id = f.rowid
        WHERE docs_fts MATCH ?
        ORDER BY d.${sortCol} ${sortOrder}
      `).all(q);
    } else {
      let sql = 'SELECT id, title, project, tags, path, created_at FROM docs WHERE 1=1';
      const params = [];
      if (project) { sql += ' AND project = ?'; params.push(project); }
      if (tag) { sql += ' AND tags LIKE ?'; params.push(`%${tag}%`); }
      sql += ` ORDER BY ${sortCol} ${sortOrder}`;
      rows = db.prepare(sql).all(...params);
    }

    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /docs/:id — serve HTML file
app.get('/docs/:id', (req, res) => {
  try {
    const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'not found' });
    const fullPath = path.join(process.cwd(), 'data', doc.path);
    if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'file missing' });
    res.setHeader('Content-Type', 'text/html');
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/docs/:id — remove doc + file
app.delete('/api/docs/:id', (req, res) => {
  try {
    const doc = db.prepare('SELECT * FROM docs WHERE id = ?').get(req.params.id);
    if (!doc) return res.status(404).json({ error: 'not found' });

    const fullPath = path.join(process.cwd(), 'data', doc.path);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);

    db.prepare('DELETE FROM docs WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => console.log(`Doc Vault running on http://localhost:${PORT}`));
