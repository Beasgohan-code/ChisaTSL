/**
 * Telegram Serverless update handler: `handlers/chat_member.js`
 * Handles welcome/goodbye greetings & bot join/leave activity events.
 */
export default async function handleChatMember(update) {
  const chatId = update?.chat?.id;
  if (!chatId) return { ok: true, ignored: true };
  return { ok: true, chat_id: chatId, status: update?.new_chat_member?.status || 'unknown' };
}
