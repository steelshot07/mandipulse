import { describe, expect, it, vi } from 'vitest'
import { ApiError, buildUrl, getJson, isUnavailable } from './client'
import { shouldRetry } from './queries'

function respond(status: number, body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  ) as unknown as typeof fetch
}

describe('buildUrl', () => {
  it('joins base, path and encoded params, skipping undefined', () => {
    expect(
      buildUrl('/prices', { commodity: 'onion', market: 'lasalgaon', from: undefined }, '/api'),
    ).toBe('/api/prices?commodity=onion&market=lasalgaon')
    expect(buildUrl('/meta/markets', {}, 'https://api.example.org/')).toBe(
      'https://api.example.org/meta/markets',
    )
    expect(buildUrl('/x', { q: 'a b&c' }, '')).toBe('/x?q=a+b%26c')
  })
})

describe('getJson', () => {
  it('returns parsed JSON on success', async () => {
    const fetchImpl = respond(200, [{ slug: 'onion' }])
    await expect(getJson('/meta/commodities', {}, { fetchImpl, base: '/api' })).resolves.toEqual([
      { slug: 'onion' },
    ])
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/meta/commodities',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    )
  })

  it('turns the API error body into an ApiError', async () => {
    const fetchImpl = respond(404, { error: { code: 'not_found', message: 'Unknown market.' } })
    const err = await getJson('/forecast', {}, { fetchImpl }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 404, code: 'not_found', message: 'Unknown market.' })
    expect(isUnavailable(err)).toBe(false)
  })

  it('marks 503 as unavailable (stale or no forecast), not a hard error', async () => {
    const fetchImpl = respond(503, {
      error: { code: 'unavailable', message: 'No forecast is available yet.' },
    })
    const err = await getJson('/forecast', {}, { fetchImpl }).catch((e: unknown) => e)
    expect(isUnavailable(err)).toBe(true)
  })

  it('handles non-JSON error pages and network failures', async () => {
    const html = respond(502, '<html>Bad gateway</html>')
    await expect(getJson('/x', {}, { fetchImpl: html })).rejects.toMatchObject({
      status: 502,
      code: 'http_error',
    })
    const down = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    await expect(getJson('/x', {}, { fetchImpl: down })).rejects.toMatchObject({
      status: 0,
      code: 'network_error',
    })
  })

  it('lets aborts through untouched', async () => {
    const aborted = vi.fn(async () => {
      throw new DOMException('aborted', 'AbortError')
    }) as unknown as typeof fetch
    await expect(getJson('/x', {}, { fetchImpl: aborted })).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
})

describe('shouldRetry', () => {
  it('retries network and server errors, never client errors or 503', () => {
    expect(shouldRetry(0, new ApiError(0, 'network_error', ''))).toBe(true)
    expect(shouldRetry(0, new ApiError(500, 'internal_error', ''))).toBe(true)
    expect(shouldRetry(2, new ApiError(500, 'internal_error', ''))).toBe(false)
    expect(shouldRetry(0, new ApiError(404, 'not_found', ''))).toBe(false)
    expect(shouldRetry(0, new ApiError(503, 'unavailable', ''))).toBe(false)
  })
})
