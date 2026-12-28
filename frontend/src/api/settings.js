/** Business profile, team and own account (backend businessService / teamService / authService). */
import { api } from './client';

export async function getBusiness({ signal } = {}) {
  const { data } = await api.get('/business/profile', { signal });
  return data;
}
export async function updateBusiness(body) {
  const { data } = await api.put('/business/profile', body);
  return data;
}
export async function listTeam({ signal } = {}) {
  const { data } = await api.get('/business/team', { signal });
  return data.items;
}
export async function inviteMember(body) {
  const { data } = await api.post('/business/team', body);
  return data; // { user, emailSent, inviteUrl? }
}
export async function updateMember(id, body) {
  const { data } = await api.patch(`/business/team/${id}`, body);
  return data;
}
export async function removeMember(id) {
  const { data } = await api.delete(`/business/team/${id}`);
  return data;
}
export async function updateMyProfile(body) {
  const { data } = await api.put('/auth/profile', body);
  return data; // { user }
}
export async function changePassword(body) {
  const { data } = await api.post('/auth/change-password', body);
  return data; // { token, user, business } — a NEW session (old tokens are revoked)
}
