/**
 * Telegram Serverless update handler: `handlers/inline_query.js`
 */
export default async function handleInlineQuery(query, ctx = {}) {
  const text = (query?.query || '').trim();
  if (!text) {
    if (ctx.api?.answerInlineQuery) {
      await ctx.api.answerInlineQuery({
        inline_query_id: query.id,
        results: [],
        cache_time: 10,
      });
    }
    return { ok: true, results: [] };
  }
  return { ok: true, query: text, results: [] };
}
