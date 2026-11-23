// Edge entry for noti.school. Static files are served by the asset binding before this runs;
// only the run_worker_first paths reach here. A same-zone fetch(request) from a route Worker goes
// to the zone's origin (the noti-school tunnel → HomeLab edge proxy :3840) with the visitor's
// headers, cookies and CF-Connecting-IP intact, so API/auth behave exactly as without the Worker.
// /internal/* is service-to-service on loopback only: the edge refuses it outright (critique 2026-11-24).
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export function routeFor(path: string): 'origin' | 'refuse' | 'assets' {
  if (path === '/internal' || path.startsWith('/internal/')) return 'refuse';
  if (path.startsWith('/api/') || path === '/readyz' || path === '/healthz') return 'origin';
  return 'assets';
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const route = routeFor(new URL(request.url).pathname);
    if (route === 'refuse') return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    return route === 'origin' ? fetch(request) : env.ASSETS.fetch(request);
  },
};
