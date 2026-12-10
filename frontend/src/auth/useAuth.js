import { useContext } from 'react';
import { AuthContext } from './AuthContext';

/** Read the signed-in state and actions: const { status, user, business, login, logout } = useAuth(); */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
