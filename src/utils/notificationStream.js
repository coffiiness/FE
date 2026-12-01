import { parseRetryAfter, getResourceErrorMessage } from './resourceErrors.js'

export const reconnectDelay = (failures, random = Math.random) =>
  Math.min(60000, 3000 * 2 ** Math.min(Math.max(0, failures - 1), 5)) * (0.75 + random() * 0.25)

// The BE sends `connected` immediately and `heartbeat` every 10s. A connection only counts
// as healthy (resetting failures) after it delivered data and stayed open this long.
export const STABLE_CONNECTION_MS = 30000

// One fetch stream and one timer per store. No EventSource auto-reconnection.
export const createNotificationStream = ({ getSession, onChunk, onConnected, onError,
  fetchStream = (...args) => fetch(...args), random = Math.random,
  setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) => {
  let controller = null
  let timer = null
  let generation = 0
  let failures = 0
  let stopped = true
  const stop = () => {
    stopped = true
    failures = 0
    generation += 1
    if (timer !== null) clearTimer(timer)
    timer = null
    controller?.abort()
    controller = null
    onConnected(false)
  }
  const start = async () => {
    if (controller || timer !== null) return
    const session = getSession()
    if (!session?.accessToken || !session?.workspaceId) return
    const current = ++generation
    const active = () => !stopped && current === generation &&
      getSession()?.accessToken === session.accessToken && getSession()?.workspaceId === session.workspaceId
    stopped = false
    const ownController = new AbortController()
    controller = ownController
    let retryAfter = 0
    let retryable = true
    let connectedAt = null
    let received = false
    try {
      const response = await fetchStream(session.url, {
        method: 'GET', headers: { Authorization: `Bearer ${session.accessToken}`,
          'X-Tenant-ID': session.workspaceId, Accept: 'text/event-stream', 'Cache-Control': 'no-cache' },
        cache: 'no-store', signal: ownController.signal
      })
      if (!active()) return
      if (!response.ok) {
        retryable = response.status === 429 || response.status >= 500
        retryAfter = parseRetryAfter(response.headers.get('Retry-After')) || 0
        let data = null
        try { data = await response.json() } catch { /* Some SSE failures have no JSON body. */ }
        if (active()) onError(getResourceErrorMessage({ response: { status: response.status, data, headers: response.headers } }) ||
          (retryable ? '실시간 알림 연결이 지연되고 있습니다.' : '실시간 알림 연결이 중단되었습니다. 다시 로그인하거나 페이지를 새로고침해 주세요.'))
        return
      }
      if (!response.body) return
      onConnected(true)
      connectedAt = now()
      const reader = response.body.getReader()
      try {
        while (active()) {
          const { done, value } = await reader.read()
          if (!active() || done) break
          received = true
          await onChunk(value)
        }
      } finally {
        await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
    } catch (error) {
      if (active() && error?.name !== 'AbortError') onError('실시간 알림 연결이 지연되고 있습니다.')
    } finally {
      // A late aborted request must never clear a replacement connection or timer.
      if (current === generation) {
        controller = null
        onConnected(false)
        if (active() && retryable) {
          // A `connected`/heartbeat-only stream that drops quickly is still a failure, so
          // accept-then-close loops reach the stop limit instead of retrying every 3s forever.
          if (received && connectedAt !== null && now() - connectedAt >= STABLE_CONNECTION_MS) failures = 0
          failures += 1
          if (failures <= 8) {
            const delay = Math.max(reconnectDelay(failures, random), retryAfter * 1000)
            timer = setTimer(() => { timer = null; if (active()) void start() }, delay)
          } else {
            stopped = true
            onError('실시간 알림 재연결을 중단했습니다. 잠시 후 페이지를 새로고침해 주세요.')
          }
        } else {
          stopped = true
          ownController.abort()
        }
      }
    }
  }
  return { start, stop }
}
