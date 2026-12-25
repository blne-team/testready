import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'

/** The paths a Worker's `run_worker_first` names, where a final `*` stands for anything, as one pattern of Vite's proxy. */
const pathPattern = paths => `^(?:${paths.map(path => RegExp.escape(path.replace(/\*$/, '')) + (path.endsWith('*') ? '.*' : '')).join('|')})(?:\\?.*)?$`

/** Serves the frontend with live reload, and sends the Worker `workerPaths`, the paths it answers before the assets once deployed. */
export async function startPreviewFrontend({ host, port, workerUrl, workerPaths }) {
  // Match the frontend CLI's working directory for Tailwind's content paths.
  process.chdir(fileURLToPath(new URL('..', import.meta.url)))
  const httpServer = createHttpServer({ maxHeaderSize: 262144 })
  const workerProxy = { target: workerUrl.origin, changeOrigin: false }
  const vite = await createViteServer({
    server: {
      port,
      middlewareMode: { server: httpServer },
      ws: { server: httpServer },
      proxy: { [pathPattern(workerPaths)]: workerProxy },
    },
  })

  httpServer.on('request', vite.middlewares)
  try {
    const listening = once(httpServer, 'listening')
    httpServer.listen(port, host)
    await listening
  } catch (error) {
    await vite.close()
    throw error
  }

  return async () => {
    await Promise.all([vite.close(), new Promise(resolve => httpServer.close(resolve))])
  }
}
