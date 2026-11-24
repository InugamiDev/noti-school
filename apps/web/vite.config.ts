import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

// intent: the HomeLab runs the live stack on 127.0.0.1:3810 (api) and 3811 (auth). Development proxies
// to those fixed ports. A test run (NODE_ENV=test) must never reach them: there the proxy goes only
// to the test-only loopback overrides the environment contract allows (API_BIND_ADDRESS, AUTH_PORT),
// and to nothing when they are absent or name a live port. `vite preview` would otherwise inherit the
// development proxy, so a request a spec forgot to intercept could hit production.
// status: done | confidence: high
const test = process.env.NODE_ENV === 'test';
const live = new Set(['3810', '3811', '3840']);
const loopback = (value: string | undefined) => {
  const match = /^127\.0\.0\.1:(\d{4,5})$/.exec(value ?? '');
  return match && Number(match[1]) >= 1024 && Number(match[1]) <= 65535 && !live.has(match[1]!) ? `http://${value}` : undefined;
};
const api = test ? loopback(process.env.API_BIND_ADDRESS) : 'http://127.0.0.1:3810';
const auth = test ? loopback(process.env.AUTH_PORT ? `127.0.0.1:${process.env.AUTH_PORT}` : undefined) : 'http://127.0.0.1:3811';
// Auth is listed first so it wins over the broader /api rule.
const proxy = { ...(auth ? { '/api/auth': auth } : {}), ...(api ? { '/api': api } : {}) };
export default defineConfig({ plugins: [solid()], server: { port: 3000, strictPort: true, proxy }, preview: { proxy }, build: { target: 'es2022' } });
