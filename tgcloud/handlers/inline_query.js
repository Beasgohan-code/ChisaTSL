/**
 * Telegram Serverless update handler: `handlers/inline_query.js`
 *
 * Parity with `handle_inline_query` in `src/core/bot/mod.rs`: gbanned users get
 * an empty answer, an empty query returns nothing, and a resolvable query
 * produces an article that sends `/play <source_url>` into the chat.
 */

const CACHE_TIME = 10;

function answer(api, queryId, results, extra = {}) {
  return api?.answerInlineQuery?.({
    inline_query_id: queryId,
    results,
    cache_time: CACHE_TIME,
    is_personal: true,
    ...extra,
  });
}

function articleFor(meta) {
  return {
    type: 'article',
    id: String(meta.id || meta.source_url || meta.title),
    title: meta.title || meta.query || 'Play',
    description: [meta.platform, meta.duration_label].filter(Boolean).join(' • ') || 'Tap to play',
    input_message_content: {
      message_text: `/play ${meta.source_url || meta.query}`,
      parse_mode: 'HTML',
    },
  };
}

export default async function handleInlineQuery(query, ctx = {}) {
  const api = ctx.api;
  const db = ctx.db;
  const userId = query?.from?.id;
  const text = (query?.query || '').trim();

  // Gbanned users get an empty result set (owner/sudo bypass).
  if (userId && db?.get) {
    const banned = await db.get('SELECT user_id FROM global_bans WHERE user_id = ?', [userId]);
    const sudo = await db.get('SELECT user_id FROM sudo_users WHERE user_id = ?', [userId]);
    if (banned && !sudo) {
      await answer(api, query.id, []);
      return { ok: true, query: text, results: [], blocked: true };
    }
  }

  if (!text) {
    await answer(api, query.id, []);
    return { ok: true, results: [] };
  }

  let meta = null;
  if (typeof ctx.resolveMedia === 'function') {
    try {
      meta = await ctx.resolveMedia(text);
    } catch {
      meta = null;
    }
  } else if (ctx.mediaApiUrl && typeof fetch === 'function') {
    try {
      const url = `${String(ctx.mediaApiUrl).replace(/\/$/, '')}/resolve?query=${encodeURIComponent(text)}`;
      const response = await fetch(url, {
        headers: ctx.mediaApiKey ? { authorization: `Bearer ${ctx.mediaApiKey}` } : {},
      });
      if (response.ok) {
        const payload = await response.json();
        meta = payload?.data?.[0] || payload?.result || payload;
      }
    } catch {
      meta = null;
    }
  }

  const results = [articleFor(meta || { id: `query:${text}`, title: text, source_url: text, platform: 'Search' })];
  await answer(api, query.id, results);
  return { ok: true, query: text, results };
}
