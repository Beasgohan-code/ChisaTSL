/**
 * Telegram Serverless update handler: `handlers/inline_query.js`
 *
 * Parity with `handle_inline_query` in `src/core/bot/mod.rs` (`1824`): gbanned
 * users get an empty answer, an empty query returns nothing, a resolvable query
 * returns exactly one article (`id`, `title`, description `platform • duration`)
 * whose input message is `/play <source_url>`, and an unresolvable query returns
 * an empty result list.
 */

function answer(api, queryId, results) {
  return api?.answerInlineQuery?.({ inline_query_id: queryId, results });
}

/** `InlineQueryResultArticle` exactly as `handle_inline_query` builds it. */
function articleFor(meta) {
  return {
    type: 'article',
    id: String(meta.id),
    title: String(meta.title),
    description: `${meta.platform} • ${meta.duration_label}`,
    input_message_content: { message_text: `/play ${meta.source_url}` },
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

  // A failed resolve answers with no results — upstream never fabricates a hit.
  const results = meta && meta.source_url ? [articleFor(meta)] : [];
  await answer(api, query.id, results);
  return { ok: true, query: text, results };
}
