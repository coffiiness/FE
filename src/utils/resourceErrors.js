const limits = {
  DEMO_ACTION_RESTRICTED: [403, '시연 계정에서는 해당 기능을 이용할 수 없습니다.'],
  DEMO_QUOTA_EXCEEDED: [409, '시연 환경의 데이터 생성 한도에 도달했습니다.'],
  EXPORT_ROW_LIMIT_EXCEEDED: [409, '조회 범위를 줄인 후 다시 다운로드해 주세요.'],
  REQUEST_BODY_TOO_LARGE: [413, '요청 데이터의 크기가 허용 범위를 초과했습니다.'],
  RATE_LIMIT_EXCEEDED: [429, '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'],
  SSE_CONNECTION_LIMIT_EXCEEDED: [429, '실시간 알림 연결 한도에 도달했습니다.']
}

export const parseRetryAfter = (value, now = Date.now()) => {
  if (typeof value !== 'string' || !value.trim()) return null
  const raw = value.trim()
  if (/^\d+$/.test(raw)) {
    const seconds = Number(raw)
    return Number.isSafeInteger(seconds) && seconds <= 2147483 ? seconds : null
  }
  // Avoid Date.parse accepting invalid numeric values such as -1 or 1.5.
  if (!/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(raw)) return null
  const date = Date.parse(raw)
  const seconds = Math.ceil((date - now) / 1000)
  return Number.isFinite(date) && seconds >= 0 && seconds <= 2147483 ? seconds : null
}

export const getResourceErrorMessage = (error) => {
  const response = error?.response
  const policy = limits[response?.data?.error?.customCode]
  if (!policy || response.status !== policy[0]) return null
  const headers = response.headers
  const retry = parseRetryAfter(headers?.get?.('Retry-After') ?? headers?.['retry-after'] ?? headers?.['Retry-After'])
  return policy[1] + (response.status === 429 && retry !== null
    ? ` 약 ${retry}초 후 다시 시도해 주세요. 서버 상황에 따라 대기 시간이 달라질 수 있습니다.` : '')
}

// Reuse each caller's existing inline error/modal. No interceptor toast or retry.
export const normalizeResourceError = async (error) => {
  const response = error?.response
  if (response && typeof Blob !== 'undefined' && response.data instanceof Blob && response.data.type.includes('json')) {
    try { response.data = JSON.parse(await response.data.text()) } catch { /* Keep the original download error. */ }
  }
  const message = getResourceErrorMessage(error)
  if (message) {
    response.data.error.message = message
    error.message = message
  }
  return error
}

// BE error.message is the generic English ErrorType text, so ordinary errors keep each
// screen's existing Korean fallback. Only the six resource-limit codes are mapped here.
export const getApiErrorMessage = (error, fallback) =>
  getResourceErrorMessage(error) || fallback
