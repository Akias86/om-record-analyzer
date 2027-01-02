const OLLB_PATH = /^\/api\/ollb(\/(?:champions|challenges\/weekly|records\/history|puzzles(?:\/P\d{3}b?\/(?:frontier|history))?|records\/([1-9]\d*)\/file))$/
const MAX_BATCH_BYTES = 4 * 1024 * 1024

// OLLB publishes whole batches. Keep its live reads out of the community cache.
export async function proxyOllb(url: URL, request: Request, origin: string) {
  const submit = request.method === 'POST' && url.pathname === '/api/ollb/submissions'
  const match = OLLB_PATH.exec(url.pathname)
  if (!submit && !match) return new Response(null, { status: 404 })
  if (!submit && request.method !== 'GET') {
    return new Response(null, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'no-store' } })
  }

  const path = match?.[1] ?? '/submissions'
  const recordId = match?.[2]
  const search = url.searchParams
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  const error = (status: number) => new Response(null, { status, headers })
  if (path === '/challenges/weekly') {
    for (const [key, value] of search) {
      if (search.getAll(key).length !== 1) return error(400)
      if (key === 'week' && (value === 'current' || value === 'previous')) continue
      if (key === 'showAuthor' && (value === 'true' || value === 'false')) continue
      return error(400)
    }
  } else if (path.endsWith('/history')) {
    const legacy = path !== '/records/history'
    if (legacy && search.get('limit') !== '1') return error(400)
    for (const [key, value] of search) {
      if (search.getAll(key).length !== 1) return error(400)
      if (key === 'puzzle_id' && !legacy && /^P\d{3}b?$/.test(value)) continue
      if (!/^[1-9]\d*$/.test(value)) return error(400)
      if (key === 'limit' && Number(value) <= 100) continue
      if (key === 'before' && Number.isSafeInteger(Number(value))) continue
      return error(400)
    }
  } else if (search.size || (recordId && !Number.isSafeInteger(Number(recordId)))) {
    return error(400)
  }

  const mediaType = recordId ? 'application/octet-stream' : 'application/json'
  // POST waits for the leaderboard to verify every solution before replying.
  const signal = AbortSignal.timeout(submit ? 120_000 : 15_000)
  try {
    const target = new URL(path, origin)
    target.search = search.toString()
    const init: RequestInit = { headers: { Accept: mediaType }, redirect: 'manual', signal }
    if (submit) {
      const h = request.headers
      const site = h.get('sec-fetch-site')
      if (h.get('x-ollb-submit') !== '1' || h.get('origin') !== url.origin ||
          (site !== null && site !== 'same-origin')) return error(403)
      const type = h.get('content-type') ?? ''
      if (!/^multipart\/form-data\s*;\s*boundary=(?:"[^"]+"|[^;,\s]+)$/i.test(type)) return error(415)
      if (Number(h.get('content-length')) > MAX_BATCH_BYTES) return error(413)
      if (!request.body) return error(400)
      // Count actual bytes as well: chunked requests may omit Content-Length.
      const chunks = []
      let size = 0
      for await (const chunk of request.body) {
        size += chunk.byteLength
        if (size > MAX_BATCH_BYTES) return error(413)
        chunks.push(chunk)
      }
      if (!size) return error(400)
      init.method = 'POST'
      init.headers = { Accept: mediaType, 'Content-Type': type }
      init.body = new Blob(chunks)
    }
    const upstream = await fetch(target, init)
    const received = upstream.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
    if (upstream.status >= 400) {
      if (path === '/challenges/weekly' && upstream.status === 503) {
        const delay = upstream.headers.get('Retry-After')
        if (delay && /^\d+$/.test(delay)) headers.set('Retry-After', delay)
      }
      if (submit && received === 'application/json') {
        const data = await upstream.json().catch(() => null) as { error?: unknown } | null
        if (typeof data?.error === 'string') return Response.json({ error: data.error }, { status: upstream.status, headers })
      }
      return error(upstream.status)
    }
    if (upstream.status !== 200 || received !== mediaType) return error(502)
    headers.set('Content-Type', mediaType)
    if (recordId) headers.set('Content-Disposition', 'attachment; filename="' + recordId + '.solution"')
    return new Response(upstream.body, { headers })
  } catch {
    return error(signal.aborted ? 504 : 502)
  }
}
