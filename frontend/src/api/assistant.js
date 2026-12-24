/** AI assistant (backend services/chatService.js): answers are computed from the business's own verified data. */
import { api } from './client';

export async function sendMessage({ message, conversationId }) {
  const body = conversationId ? { message, conversationId } : { message };
  const { data } = await api.post('/ai/chat', body, { timeout: 90000 });
  return data; // { conversation, userMessage, assistantMessage }
}
export async function listConversations({ signal } = {}) {
  const { data } = await api.get('/ai/conversations', { signal });
  return data.items;
}
export async function getConversation(id, { signal } = {}) {
  const { data } = await api.get(`/ai/conversations/${id}`, { signal });
  return data;
}
export async function deleteConversation(id) {
  const { data } = await api.delete(`/ai/conversations/${id}`);
  return data;
}
