/**
 * Where to send a user after signing in. Only same-app paths are allowed (no "//evil.com"),
 * and never back to /login or /register (that would loop).
 */
export function safeRedirectPath(from) {
  const path = `${from?.pathname || ''}${from?.search || ''}${from?.hash || ''}`;
  if (!path.startsWith('/') || path.startsWith('//')) return '/';
  if (/^\/(login|register|forgot-password|reset-password)(\/|\?|#|$)/.test(path)) return '/';
  return path;
}
