/**
 * Telegram Serverless endpoint: `endpoints/player.js`
 * Returns current playback session & queue state for a chat (Mini App / API).
 */
export default async function getPlayer(req, ctx = {}) {
  const chatId = Number(req?.chat_id);
  if (!Number.isFinite(chatId)) {
    return { ok: false, error: 'invalid_chat_id' };
  }
  const session = ctx.db?.get
    ? await ctx.db.get('SELECT * FROM playback_sessions WHERE chat_id = ?', [chatId])
    : null;
  const queue = ctx.db?.all
    ? await ctx.db.all('SELECT * FROM queues WHERE chat_id = ? ORDER BY position ASC', [chatId])
    : [];

  return {
    ok: true,
    chat_id: chatId,
    status: session?.status || 'idle',
    current: session?.current_track_json ? JSON.parse(session.current_track_json) : null,
    position_sec: session?.position_sec || 0,
    loop_count: session?.loop_count || 0,
    autoplay: Boolean(session?.autoplay ?? true),
    queue,
  };
}
