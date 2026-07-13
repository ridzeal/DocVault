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
