// intent: www.noti.school only redirects to the apex; nothing is served from www.
// status: done | next: none | confidence: high
export function apexUrl(url: string): string {
  const u = new URL(url);
  u.protocol = 'https:';
  u.hostname = 'noti.school';
  u.port = '';
  return u.toString();
}

export default {
  fetch(request: Request): Response {
    return new Response(null, { status: 301, headers: { location: apexUrl(request.url), 'cache-control': 'public, max-age=3600' } });
  },
};
