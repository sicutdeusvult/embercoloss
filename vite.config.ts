import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The production server injects this same runtime object into dist/index.html.
// Vite serves index.html itself, so it must ask the API rather than label demo
// fixtures as mainnet data. No secrets or environment files enter the browser.
const apiPort = process.env.EMBER_API_PORT || process.env.PORT || '4173'
const apiTarget = `http://127.0.0.1:${apiPort}`
function runtimeForDevelopment(): Plugin {
  return {
    name: 'ember-development-runtime',
    apply: 'serve',
    async transformIndexHtml(html) {
      let runtime = { siteName: 'Ember', demo: false, configured: false, release: 'dev-offline' }
      try {
        const response = await fetch(`${apiTarget}/healthz`, { signal: AbortSignal.timeout(2000) })
        if (!response.ok) throw new Error(`API health HTTP ${response.status}`)
        const status = await response.json() as { demo?: boolean; solana?: boolean; release?: string }
        runtime = { siteName: 'Ember', demo: status.demo === true, configured: status.solana === true, release: status.release || 'dev' }
      } catch { /* Keep an honest, unconfigured state when the API is offline. */ }
      return html.replace('"__EMBER_RUNTIME_JSON__"', JSON.stringify(runtime).replace(/</g, '\\u003c'))
    },
  }
}
export default defineConfig({
  plugins: [react(), runtimeForDevelopment()],
  envDir: 'config/browser-env', // isolated public-only environment directory
  envPrefix: 'EMBER_PUBLIC_', // never expose inherited VITE_BACKEND_URL in this local build
  define: { 'process.env': {} },
  resolve: { alias: { buffer: 'buffer' } },
  build: {
    outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1400,
    rollupOptions: { output: { manualChunks: { solana: ['@solana/web3.js', '@solana/wallet-adapter-react', '@solana/wallet-adapter-base', '@solana/wallet-adapter-phantom', '@solana/wallet-adapter-solflare'] } } },
  },
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true,
    proxy: Object.fromEntries(['/api', '/media', '/img', '/healthz'].map(path => [path, { target: apiTarget, changeOrigin: true }])),
  },
})
