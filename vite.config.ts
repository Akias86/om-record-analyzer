import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare, type WorkerConfig } from '@cloudflare/vite-plugin'
import { unstable_getVarsForDev } from 'wrangler'
import { proxyOllb } from './worker/ollb.ts'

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
              const protocol = server.config.server.https ? 'https' : 'http'
              const url = new URL(req.url, `${protocol}://${req.headers.host}`)
              const headers = new Headers()
              for (let i = 0; i < req.rawHeaders.length; i += 2) {
                headers.append(req.rawHeaders[i], req.rawHeaders[i + 1])
              }
              const request = new Request(url, {
                method: req.method, headers,
                body: req.method === 'POST' ? req : undefined, duplex: 'half',
              })
              const reply = await proxyOllb(url, request, origin)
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
