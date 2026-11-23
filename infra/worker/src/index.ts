// Edge entry for noti.school. Static files are served by the asset binding before this runs;
// only the run_worker_first paths reach here. A same-zone fetch(request) from a route Worker goes
// to the zone's origin (the noti-school tunnel → HomeLab edge proxy :3840) with the visitor's
// headers, cookies and CF-Connecting-IP intact, so API/auth behave exactly as without the Worker.
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const server = (path: string) =>
  path.startsWith('/api/') || path.startsWith('/internal/') || path === '/readyz' || path === '/healthz';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    return server(pathname) ? fetch(request) : env.ASSETS.fetch(request);
  },
};
