/**
 * Frontend-only /api proxy contract, kept free of Vite plugins so it can be
 * verified in jsdom without loading esbuild-backed React plugins.
 */
export function bffProxy(target = process.env.VITE_PROXY_TARGET || 'http://localhost:3000') {
  return {
    target,
    changeOrigin: true,
    // API_BASE uses /api; Nest controllers do not have an /api global prefix.
    rewrite: (path: string) => path.replace(/^\/api(?=\/|$)/, ''),
  };
}
