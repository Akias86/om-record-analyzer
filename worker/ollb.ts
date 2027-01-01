const OLLB_PATH = /^\/api\/ollb(\/(?:champions|records\/recent|puzzles(?:\/P\d{3}b?\/(?:frontier|history))?|records\/([1-9]\d*)\/file))$/

// OLLB publishes whole batches. Keep its live reads out of the community cache.
export async function readOllb(url: URL, method: string | undefined, origin: string) {
  const match = OLLB_PATH.exec(url.pathname)
  if (!match) return new Response(null, { status: 404 })
  if (method !== 'GET') {
    return new Response(null, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'no-store' } })
  }

  const [, path, recordId] = match
  const search = url.searchParams
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  const error = (status: number) => new Response(null, { status, headers })
  const history = path.endsWith('/history')
  if (history || path === '/records/recent') {
    // A shared replay looks up one record, never a page of historical results.
    const before = search.get('before')
    if ((history && search.get('limit') !== '1') || search.size !== Number(history) + Number(before !== null) ||
        (before !== null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before))))) {
      return error(400)
    }
  } else if (search.size || (recordId && !Number.isSafeInteger(Number(recordId)))) {
    return error(400)
  }

  const mediaType = recordId ? 'application/octet-stream' : 'application/json'
  const signal = AbortSignal.timeout(15_000)
  try {
    const target = new URL(path, origin)
    target.search = search.toString()
    const upstream = await fetch(target, { headers: { Accept: mediaType }, redirect: 'manual', signal })
    if (upstream.status >= 400) return error(upstream.status)
    if (upstream.status !== 200 ||
        upstream.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== mediaType) {
      return error(502)
    }
    headers.set('Content-Type', mediaType)
    if (recordId) headers.set('Content-Disposition', 'attachment; filename="' + recordId + '.solution"')
    return new Response(upstream.body, { headers })
  } catch {
    return error(signal.aborted ? 504 : 502)
  }
}
