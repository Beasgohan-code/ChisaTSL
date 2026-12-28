/**
 * Telegram Serverless update handler: `handlers/chat_join_request.js`
 * Implements `/raid on|off` join-request shield.
 */
export default async function handleChatJoinRequest(request, ctx = {}) {
  const chatId = request?.chat?.id;
  const userId = request?.from?.id;
  if (!chatId || !userId) return { ok: true, ignored: true };

  const setting = ctx.db?.get
    ? await ctx.db.get(
        'SELECT value FROM chat_settings WHERE chat_id = ? AND key = ?',
        [chatId, 'raid_enabled'],
      )
    : null;

  if (setting?.value === '1' && ctx.api?.declineChatJoinRequest) {
    await ctx.api.declineChatJoinRequest({ chat_id: chatId, user_id: userId });
    return { ok: true, action: 'declined', chat_id: chatId, user_id: userId };
  }

  return { ok: true, action: 'allowed', chat_id: chatId, user_id: userId };
}
