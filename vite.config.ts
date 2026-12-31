import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare, type WorkerConfig } from '@cloudflare/vite-plugin'
import { unstable_getVarsForDev } from 'wrangler'
import { readOllb } from './worker/ollb.ts'

let worker: WorkerConfig

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'ollb-dev-proxy',
      configureServer(server) {
        // Local workerd ignores the HTTP proxy that Wrangler sets up for Node fetch.
        const env = process.env
        if (!(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy)) return
        const { configPath, vars, secrets } = worker
        const origin = unstable_getVarsForDev(configPath, undefined, vars, env.CLOUDFLARE_ENV, true, secrets).OLLB_API?.value
        if (typeof origin !== 'string' || !origin.startsWith('https://')) return

        return () => {
          server.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith('/api/ollb/')) return next()
            try {
              const reply = await readOllb(new URL(req.url, 'http://localhost'), req.method, origin)
              const body = Buffer.from(await reply.arrayBuffer())
              res.writeHead(reply.status, Object.fromEntries(reply.headers))
              res.end(body)
            } catch (error) {
              next(error)
            }
          })
        }
      },
    },
    cloudflare({ inspectorPort: false, config(config) { worker = config } }),
  ],
  server: {
    host: '0.0.0.0',
  },
})
