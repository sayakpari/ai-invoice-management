import { api } from './client';

export async function listNotifications(params, { signal } = {}) {
  const { data } = await api.get('/notifications', { params, signal });
  return data; // { items, pagination: { page, limit, total }, unread }
}
export async function markRead(id) {
  const { data } = await api.put(`/notifications/${id}/read`);
  return data;
}
export async function markAllRead() {
  const { data } = await api.put('/notifications/read-all');
  return data;
}
