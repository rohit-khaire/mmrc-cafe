/** Where to go after login. Only pages of this site are allowed, so a crafted link can't send anyone elsewhere. */
export function safeReturnPath(raw: string | null): string {
  const base = 'https://this-site.invalid';
  if (!raw?.startsWith('/')) return '/';
  try {
    // The browser's own rules decide what the address means, including tricks such as "/\evil.com".
    const url = new URL(raw, base);
    if (url.origin !== base || url.pathname === '/login') return '/';
    return url.pathname + url.search;
  } catch {
    return '/';
  }
}
