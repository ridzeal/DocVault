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
