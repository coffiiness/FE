// Offline regression tests. All identities, credentials and network responses are synthetic.
// node --experimental-vm-modules --test tools/test-*.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import vm from 'node:vm'
import axios from 'axios'
import { getDemoAccounts } from '../src/utils/demoAccounts.js'
import { parseRetryAfter, getResourceErrorMessage, normalizeResourceError, getApiErrorMessage } from '../src/utils/resourceErrors.js'
import { createNotificationStream, reconnectDelay, STABLE_CONNECTION_MS } from '../src/utils/notificationStream.js'
import { installMutationDeduplication } from '../src/utils/mutationRequests.js'

class MemoryStorage {
  data = new Map()
  getItem(key) { return this.data.get(key) ?? null }
  setItem(key, value) { this.data.set(key, String(value)) }
  removeItem(key) { this.data.delete(key) }
}
const fakeEnv = {
  VITE_DEMO_HR_EMAIL: 'hr@synthetic.invalid', VITE_DEMO_HR_PASSWORD: 'synthetic-hr-only',
  VITE_DEMO_INTERVIEWER_EMAIL: 'interviewer@synthetic.invalid', VITE_DEMO_INTERVIEWER_PASSWORD: 'synthetic-interviewer-only'
}
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
const tick = () => new Promise((done) => setImmediate(done))

async function harness({ env = fakeEnv, login, redirect, extraStubs = {} } = {}) {
  const navigations = []
  const logs = []
  const context = vm.createContext({ localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(),
    console: { error: (...args) => logs.push(args), log: (...args) => logs.push(args) },
    window: {}, Blob, URL, Date, setTimeout, clearTimeout, TextDecoder, AbortController })
  const router = { push: (to) => navigations.push(to) }
  const vue = { ref: (value) => ({ value }), computed: (get) => ({ get value() { return get() } }), inject: (_, fallback) => fallback }
  const stubs = { axios: { default: axios }, vue, '@/router': { default: router },
    'vue-router': { useRoute: () => ({ query: redirect ? { redirect } : {} }), useRouter: () => router },
    ...(login ? { '@/composables/useAuth': { useAuth: () => ({ login }) } } : {}), ...extraStubs }
  const modules = new Map()
  async function load(id, parent = process.cwd(), exports = []) {
    if (stubs[id]) {
      if (!modules.has(id)) modules.set(id, new vm.SyntheticModule(Object.keys(stubs[id]), function () {
        for (const [key, value] of Object.entries(stubs[id])) this.setExport(key, value)
      }, { context }))
      return modules.get(id)
    }
    let file = id.startsWith('@/') ? resolve('src', id.slice(2)) : resolve(parent, id)
    if (!/\.(js|vue)$/.test(file)) file += '.js'
    if (modules.has(file)) return modules.get(file)
    let source = await readFile(file, 'utf8')
    if (file.endsWith('.vue')) source = source.match(/<script setup>([\s\S]*?)<\/script>/)[1]
    if (exports.length) source += `\nexport { ${exports.join(', ')} }`
    const module = new vm.SourceTextModule(source, { context, identifier: file,
      initializeImportMeta(meta) { meta.env = { VITE_API_BASE_URL: 'https://synthetic.invalid/api/v1', ...env } } })
    modules.set(file, module)
    await module.link((specifier) => load(specifier, dirname(file)))
    return module
  }
  return { context, logs, navigations, async load(path, exports) {
    const module = await load(resolve(path), process.cwd(), exports)
    await module.evaluate()
    return module.namespace
  } }
}

test('missing, blank and partially configured demo accounts have no fallback', () => {
  assert.deepEqual(getDemoAccounts({}), { hr: null, interviewer: null })
  assert.equal(getDemoAccounts({ ...fakeEnv, VITE_DEMO_HR_PASSWORD: ' ' }).hr, null)
  assert.equal(getDemoAccounts({ ...fakeEnv, VITE_DEMO_INTERVIEWER_EMAIL: '' }).interviewer, null)
  assert.equal(getDemoAccounts({ ...fakeEnv, VITE_DEMO_HR_EMAIL: ' ' }).hr, null)
  assert.equal(getDemoAccounts({ ...fakeEnv, VITE_DEMO_HR_PASSWORD: undefined }).hr, null)
})

for (const kind of ['hr', 'interviewer']) test(`${kind} quick login sends configured credentials once and keeps dashboard routing`, async () => {
  const calls = []
  const wait = deferred()
  const h = await harness({ login: (...args) => { calls.push(args); return wait.promise } })
  const view = await h.load('src/views/LoginView.vue', ['handleQuickLogin', 'handleLogin', 'demoAccounts', 'loading'])
  const first = view.handleQuickLogin(view.demoAccounts[kind])
  await view.handleQuickLogin(view.demoAccounts[kind === 'hr' ? 'interviewer' : 'hr'])
  await view.handleLogin()
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], getDemoAccounts(fakeEnv)[kind].email)
  assert.ok(calls[0][1] === getDemoAccounts(fakeEnv)[kind].password)
  assert.equal(view.loading.value, true)
  wait.resolve({ user: { role: 'MEMBER' }, workspaceId: 'server-workspace' })
  await first
  assert.equal(h.navigations[0], '/dashboard')
  assert.equal(view.loading.value, false)
})

for (const [role, workspaceId, redirect, expected] of [
  ['MEMBER', 'server-workspace', null, '/dashboard'], ['ADMIN', null, null, '/admin/dashboard'],
  ['MEMBER', null, null, '/workspace/create'], ['MEMBER', 'server-workspace', '/schedule', '/schedule']
]) test(`ordinary ${role} login retains route ${expected}`, async () => {
  const calls = []
  const h = await harness({ env: {}, redirect, login: async (...args) => { calls.push(args); return { user: { role }, workspaceId } } })
  const view = await h.load('src/views/LoginView.vue', ['email', 'password', 'handleLogin', 'handleQuickLogin', 'demoAccounts'])
  await view.handleQuickLogin(view.demoAccounts.hr)
  assert.equal(calls.length, 0)
  view.email.value = 'ordinary@synthetic.invalid'; view.password.value = 'synthetic-ordinary-only'
  await view.handleLogin()
  assert.equal(calls.length, 1)
  assert.equal(h.navigations[0], expected)
})

test('login failure cannot echo credentials and permits a later attempt', async () => {
  const h = await harness({ login: async () => { throw { response: { status: 400, data: { error: { message: fakeEnv.VITE_DEMO_HR_PASSWORD } } } } } })
  const view = await h.load('src/views/LoginView.vue', ['handleQuickLogin', 'demoAccounts', 'error', 'loading'])
  await view.handleQuickLogin(view.demoAccounts.hr)
  assert.ok(!view.error.value.includes(fakeEnv.VITE_DEMO_HR_PASSWORD))
  assert.ok(view.error.value.includes('이메일과 비밀번호'))
  assert.equal(view.loading.value, false)
  assert.equal(h.logs.length, 0)
})

test('real auth composable preserves server user role, primary key, tokens and workspace', async () => {
  const h = await harness()
  const { default: api } = await h.load('src/api/index.js')
  let count = 0
  api.defaults.adapter = async (config) => {
    count++
    assert.equal(config.url, '/users/login')
    return { status: 200, headers: {}, config, data: { data: {
      accessToken: 'synthetic-token', refreshToken: 'synthetic-refresh',
      user: { id: 84, role: 'MEMBER', name: 'Mock HR' }, workspaceId: 'server-workspace'
    } } }
  }
  const { useAuth } = await h.load('src/composables/useAuth.js')
  const auth = useAuth()
  const result = await auth.login('synthetic@synthetic.invalid', 'synthetic-only')
  assert.equal(count, 1)
  assert.equal(auth.user.value.role, 'MEMBER')
  assert.equal(auth.user.value.id, 84)
  assert.equal(result.workspaceId, 'server-workspace')
  assert.equal(h.context.localStorage.getItem('workspaceId'), 'server-workspace')
})

test('demo UI identity requires canonical workspace ID, never email/name/member role', async () => {
  const h = await harness()
  const { isDemoWorkspace, DEMO_WORKSPACE_ID } = await h.load('src/composables/useDemoWorkspace.js')
  assert.equal(isDemoWorkspace({ workspaceId: DEMO_WORKSPACE_ID }), true)
  assert.equal(isDemoWorkspace({ workspaceId: DEMO_WORKSPACE_ID.toUpperCase() }), true)
  for (const workspace of [null, {}, { name: '코피니스 (시연용)' }, { workspaceId: 'normal', email: fakeEnv.VITE_DEMO_HR_EMAIL, memberType: 'HR' }]) assert.equal(isDemoWorkspace(workspace), false)
})

const cases = [
  [403, 'DEMO_ACTION_RESTRICTED', '시연 계정에서는 해당 기능'],
  [409, 'DEMO_QUOTA_EXCEEDED', '데이터 생성 한도'],
  [409, 'EXPORT_ROW_LIMIT_EXCEEDED', '조회 범위를 줄인 후'],
  [413, 'REQUEST_BODY_TOO_LARGE', '요청 데이터의 크기'],
  [429, 'RATE_LIMIT_EXCEEDED', '요청이 너무 많습니다'],
  [429, 'SSE_CONNECTION_LIMIT_EXCEEDED', '실시간 알림 연결 한도']
]
for (const [status, customCode, message] of cases) test(`${status} ${customCode} maps precisely, keeps auth and never retries`, async () => {
  const h = await harness()
  h.context.localStorage.setItem('accessToken', 'synthetic-token')
  h.context.localStorage.setItem('workspaceId', 'server-workspace')
  const { default: api } = await h.load('src/api/index.js')
  let count = 0
  api.defaults.adapter = async (config) => {
    count++
    throw new axios.AxiosError('mock failure', 'ERR_BAD_RESPONSE', config, null,
      { status, headers: { 'retry-after': '15' }, data: { error: { code: `E${status}`, customCode, message: 'original', data: 'original detail' } } })
  }
  await assert.rejects(api.post('/synthetic-mutation', {}), error => error.response.data.error.message.includes(message))
  assert.equal(count, 1)
  assert.equal(h.context.localStorage.getItem('accessToken'), 'synthetic-token')
  assert.equal(h.navigations.length, 0)
  assert.equal(h.logs.length, 0)
})

test('generic 403/409/413/429 and mismatched status/customCode keep existing messages', async () => {
  for (const status of [403, 409, 413, 429]) {
    const error = { message: 'original', response: { status, data: { error: { code: `E${status}`, message: 'original' } } } }
    await normalizeResourceError(error)
    assert.equal(error.message, 'original')
  }
  assert.equal(getResourceErrorMessage({ response: { status: 409, data: { error: { customCode: 'DEMO_ACTION_RESTRICTED' } } } }), null)
})

test('Retry-After supports seconds and HTTP-date, rejects absent/invalid/negative/overflow values', () => {
  assert.equal(parseRetryAfter('15'), 15)
  assert.equal(parseRetryAfter('0'), 0)
  const now = Date.parse('Tue, 01 Dec 2026 00:00:00 GMT')
  assert.equal(parseRetryAfter('Tue, 01 Dec 2026 00:00:30 GMT', now), 30)
  for (const value of [null, undefined, '', ' ', '-1', '1.5', 'tomorrow', '999999999999999999999', 'Tue, 01 Dec 2020 00:00:30 GMT']) assert.equal(parseRetryAfter(value, now), null)
  const error = { response: { status: 429, data: { error: { customCode: 'RATE_LIMIT_EXCEEDED' } }, headers: new Headers({ 'Retry-After': '15' }) } }
  assert.ok(getResourceErrorMessage(error).includes('15초'))
  error.response.headers = new Headers()
  assert.ok(!getResourceErrorMessage(error).includes('초 후'))
})

test('JSON blob download errors preserve export limit guidance', async () => {
  const error = { response: { status: 409, data: new Blob([JSON.stringify({ error: { code: 'E409', customCode: 'EXPORT_ROW_LIMIT_EXCEEDED' } })], { type: 'application/json' }) } }
  await normalizeResourceError(error)
  assert.ok(error.message.includes('조회 범위를 줄인 후'))
})

test('pending identical writes coalesce; distinct writes and subsequent intentional attempts stay available', async () => {
  const client = axios.create()
  installMutationDeduplication(client)
  const wait = deferred()
  let count = 0
  client.defaults.adapter = async config => { count++; await wait.promise; return { status: 200, data: {}, headers: {}, config } }
  const requests = [client.post('/write', { value: 1 }), client.post('/write', { value: 1 }), client.post('/write', { value: 2 })]
  await tick()
  assert.equal(count, 2)
  wait.resolve()
  await Promise.all(requests)
  await client.post('/write', { value: 1 })
  assert.equal(count, 3)
})

test('template mutations never fallback/replay after 400, 404, 500 or resource limits', async () => {
  const h = await harness()
  const { default: api } = await h.load('src/api/index.js')
  const { applicationTemplateApi: templates } = await h.load('src/api/applicationTemplate.js')
  for (const status of [400, 404, 500, 409, 429]) {
    let count = 0
    api.defaults.adapter = async config => { count++; throw new axios.AxiosError('synthetic', 'ERR_BAD_RESPONSE', config, null, { status, data: {} }) }
    for (const invoke of [() => templates.createTemplate({}), () => templates.updateTemplate(1, {}), () => templates.updateTemplateStatus(1, true), () => templates.deleteTemplate(1)]) await assert.rejects(invoke())
    assert.equal(count, 4)
  }
})

function streamHarness(fetchStream, { now = Date.now } = {}) {
  let session = { accessToken: 'synthetic-token', workspaceId: 'workspace-a', url: 'https://synthetic.invalid/stream' }
  const timers = new Map(), errors = [], connections = [], chunks = []
  let id = 0
  const stream = createNotificationStream({ getSession: () => session, fetchStream, random: () => 0.5, now,
    onChunk: value => chunks.push(value), onConnected: value => connections.push(value), onError: value => errors.push(value),
    setTimer: (fn, delay) => { timers.set(++id, { fn, delay }); return id }, clearTimer: key => timers.delete(key) })
  return { stream, timers, errors, connections, chunks, changeSession: next => { session = next }, async retry() {
    const [key, timer] = timers.entries().next().value
    timers.delete(key); timer.fn(); await tick(); await tick()
    return timer.delay
  } }
}

test('SSE exponential backoff has jitter and a 60s local cap', () => {
  assert.equal(reconnectDelay(1, () => 0), 2250)
  assert.equal(reconnectDelay(1, () => 1), 3000)
  assert.equal(reconnectDelay(2, () => 1), 6000)
  assert.equal(reconnectDelay(100, () => 1), 60000)
})

test('SSE duplicate starts share one stream; stop aborts it and clears pending reconnects', async () => {
  const wait = deferred(); let count = 0, signal
  const h = streamHarness(async (_, options) => { count++; signal = options.signal; return wait.promise })
  const first = h.stream.start()
  await h.stream.start()
  assert.equal(count, 1)
  h.stream.stop()
  assert.equal(signal.aborted, true)
  wait.resolve(new Response(null, { status: 503 }))
  await first
  assert.equal(h.timers.size, 0)
})

test('SSE 429 honors Retry-After and stops after bounded failures', async () => {
  let count = 0
  const h = streamHarness(async () => { count++; return new Response(JSON.stringify({ error: { customCode: 'SSE_CONNECTION_LIMIT_EXCEEDED' } }), { status: 429, headers: { 'Retry-After': '90' } }) })
  await h.stream.start()
  assert.equal([...h.timers.values()][0].delay, 90000)
  await h.stream.start()
  assert.equal(count, 1)
  for (let i = 0; i < 8; i++) await h.retry()
  assert.equal(h.timers.size, 0)
  assert.equal(count, 9)
  assert.ok(h.errors.at(-1).includes('재연결을 중단'))
})

for (const status of [400, 401, 403, 404]) test(`SSE ${status} is terminal with no automatic reconnect`, async () => {
  const h = streamHarness(async () => new Response(null, { status }))
  await h.stream.start()
  assert.equal(h.timers.size, 0)
  assert.ok(h.errors.at(-1).includes('중단'))
})

test('SSE logout/workspace changes suppress reserved retries; stale abort cannot clear a replacement', async () => {
  const old = deferred(); let count = 0
  const h = streamHarness(async () => { count++; return count === 1 ? old.promise : new Response(null, { status: 503 }) })
  const first = h.stream.start()
  h.stream.stop()
  h.changeSession({ accessToken: 'new-synthetic-token', workspaceId: 'workspace-b', url: 'synthetic' })
  await h.stream.start()
  old.resolve(new Response(null, { status: 503 })); await first
  assert.equal(h.timers.size, 1)
  h.changeSession(null)
  await h.retry()
  assert.equal(count, 2)
  assert.equal(h.timers.size, 0)
})

test('SSE stream that stays open with traffic resets failure count; empty successful EOFs still back off', async () => {
  let count = 0, clock = 0, open
  const h = streamHarness(async () => {
    count++
    if (count === 3) return new Response(new ReadableStream({ start(c) { open = c; c.enqueue(new TextEncoder().encode('event: connected\ndata: {}\n\n')) } }))
    if (count === 4) return new Response(new ReadableStream({ start(c) { c.close() } }))
    return new Response(null, { status: 503 })
  }, { now: () => clock })
  await h.stream.start()
  await h.retry()
  assert.equal([...h.timers.values()][0].delay, 5250)
  await h.retry()
  assert.equal(h.chunks.length, 1)
  assert.ok(h.connections.includes(true))
  assert.equal(h.timers.size, 0)
  clock += STABLE_CONNECTION_MS
  open.close(); await tick(); await tick()
  assert.equal([...h.timers.values()][0].delay, 2625)
  await h.retry()
  assert.equal(count, 4)
  assert.equal([...h.timers.values()][0].delay, 5250)
  h.stream.stop()
  assert.equal(h.timers.size, 0)
})

test('SSE connected-then-immediate-close loops count as failures and stop after the bounded limit', async () => {
  let count = 0
  const h = streamHarness(async () => {
    count++
    return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: connected\ndata: {"event":"connected"}\n\n')); c.close() } }))
  }, { now: () => 0 })
  await h.stream.start()
  const delays = []
  while (h.timers.size && count < 20) delays.push(await h.retry())
  assert.equal(count, 9)
  assert.equal(h.chunks.length, 9)
  assert.equal(h.timers.size, 0)
  assert.deepEqual(delays.slice(0, 3), [2625, 5250, 10500])
  assert.ok(h.errors.at(-1).includes('재연결을 중단'))
})

test('fetchUser resource errors preserve an authenticated session', async () => {
  const h = await harness()
  h.context.localStorage.setItem('accessToken', 'synthetic-token')
  h.context.localStorage.setItem('user', JSON.stringify({ id: 84, role: 'MEMBER' }))
  const { default: api } = await h.load('src/api/index.js')
  api.defaults.adapter = async config => { throw new axios.AxiosError('mock', 'ERR_BAD_RESPONSE', config, null, { status: 429, data: { error: { customCode: 'RATE_LIMIT_EXCEEDED' } } }) }
  const { useAuth } = await h.load('src/composables/useAuth.js')
  await assert.rejects(useAuth().fetchUser())
  assert.equal(h.context.localStorage.getItem('accessToken'), 'synthetic-token')
  assert.equal(h.navigations.length, 0)
})

test('SSE abort releases an active reader and never schedules another connection', async () => {
  let body
  const h = streamHarness(async (_, { signal }) => new Response(body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: connected\ndata: {}\n\n'))
      signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')))
    }
  })))
  const running = h.stream.start()
  await tick()
  assert.equal(h.chunks.length, 1)
  h.stream.stop()
  await running
  assert.equal(h.timers.size, 0)
  assert.equal(h.connections.at(-1), false)
  assert.equal(body.locked, false)
})

test('notification initialization is shared and late responses cannot reopen a stopped layout', async () => {
  const unread = deferred(), list = deferred()
  let unreadCalls = 0, listCalls = 0, streamCalls = 0
  const h = await harness({ extraStubs: {
    pinia: { defineStore: (_, factory) => factory },
    '@/api/notification': { notificationApi: {
      getUnreadCount: () => { unreadCalls++; return unread.promise },
      getUnreadList: () => { listCalls++; return list.promise }
    } },
    '@/utils/notificationStream': { createNotificationStream: () => ({ start() { streamCalls++ }, stop() {} }) }
  } })
  const { useNotificationStore } = await h.load('src/stores/notification.js')
  const store = useNotificationStore()
  const first = store.initialize(), second = store.initialize()
  assert.equal(unreadCalls, 1)
  assert.equal(listCalls, 1)
  store.stopNotificationStream()
  unread.resolve({ data: { data: { unreadCount: 5 } } })
  list.resolve({ data: { data: { contents: [{ id: 1 }], hasNext: false } } })
  await Promise.all([first, second])
  assert.equal(streamCalls, 0)
  assert.equal(store.initialized.value, false)
  assert.equal(store.unreadCount.value, 0)
  assert.equal(store.dropdownNotifications.value.length, 0)
})

test('resource guidance takes precedence over backend detail in the existing format helper', async () => {
  const h = await harness()
  const { getApiError } = await h.load('src/utils/format.js')
  const error = { response: { status: 409, data: { error: { customCode: 'DEMO_QUOTA_EXCEEDED', data: 'original detail', message: 'original message' } } } }
  assert.ok(getApiError(error).includes('데이터 생성 한도'))
  assert.equal(getApiError({ response: { status: 403, data: { error: { data: 'ordinary error' } } } }), 'ordinary error')
})

test('ordinary forbidden/conflict responses retain detail and authentication through the actual client', async () => {
  const h = await harness()
  const { default: api } = await h.load('src/api/index.js')
  h.context.localStorage.setItem('accessToken', 'synthetic-token')
  // BE ErrorMessage: message is the generic English ErrorType text; detail lives in data.
  const generic = { 403: 'Forbidden.', 409: 'Conflicting request.', 413: 'Request body too large.', 429: 'Too many requests.' }
  for (const status of [403, 409, 413, 429]) {
    let count = 0
    api.defaults.adapter = async config => {
      count++
      throw new axios.AxiosError('ordinary error', 'ERR_BAD_RESPONSE', config, null,
        { status, data: { result: 'ERROR', data: null, error: { code: `E${status}`, customCode: 'OTHER_ERROR', message: generic[status], data: 'ordinary detail' } } })
    }
    await assert.rejects(api.patch('/ordinary', {}), error =>
      error.response.data.error.message === generic[status] &&
      error.response.data.error.data === 'ordinary detail' &&
      getApiErrorMessage(error, '기존 안내 문구') === '기존 안내 문구')
    assert.equal(count, 1)
    assert.equal(h.context.localStorage.getItem('accessToken'), 'synthetic-token')
  }
  assert.equal(h.navigations.length, 0)
})

test('screen error helper keeps existing Korean fallbacks for ordinary BE errors and maps only resource limits', () => {
  const be = (status, message, customCode, data) => ({ response: { status, headers: {}, data: { result: 'ERROR', data: null, error: { code: `E${status}`, message, customCode, data } } } })
  for (const error of [
    be(404, 'Resource not found.'), be(400, 'Bad request.', undefined, { message: '서버 상세' }),
    be(500, 'An unexpected error has occurred.'), be(403, 'Forbidden.', 'TENANT_MISMATCH', '서버 상세'),
    be(409, 'Conflicting request.', 'DEMO_ACTION_RESTRICTED'), { message: 'Network Error' }
  ]) assert.equal(getApiErrorMessage(error, '알림 삭제에 실패했습니다.'), '알림 삭제에 실패했습니다.')
  assert.ok(getApiErrorMessage(be(403, 'Forbidden.', 'DEMO_ACTION_RESTRICTED', '서버 상세'), 'fallback').includes('시연 계정'))
})

test('applicant common client shares precise resource errors without clearing either login', async () => {
  const h = await harness()
  h.context.localStorage.setItem('accessToken', 'synthetic-member-token')
  h.context.localStorage.setItem('applicantAccessToken', 'synthetic-applicant-token')
  const { default: client } = await h.load('src/api/applicantClient.js')
  client.defaults.adapter = async config => { throw new axios.AxiosError('mock', 'ERR_BAD_RESPONSE', config, null,
    { status: 413, data: { error: { code: 'E413', customCode: 'REQUEST_BODY_TOO_LARGE' } } }) }
  await assert.rejects(client.post('/synthetic', {}), error => error.message.includes('요청 데이터의 크기'))
  assert.equal(h.context.localStorage.getItem('accessToken'), 'synthetic-member-token')
  assert.equal(h.context.localStorage.getItem('applicantAccessToken'), 'synthetic-applicant-token')
})

test('SSE unavailable or invalid Retry-After falls back to bounded backoff', async () => {
  for (const retry of [null, 'invalid']) {
    const h = streamHarness(async () => new Response(null, { status: 429, headers: retry ? { 'Retry-After': retry } : {} }))
    await h.stream.start()
    assert.equal([...h.timers.values()][0].delay, 2625)
    h.stream.stop()
    assert.equal(h.timers.size, 0)
  }
})


test('applicant Excel export calls only the BE export endpoint once and never falls back', async () => {
  const h = await harness()
  h.context.localStorage.setItem('accessToken', 'synthetic-member-token')
  h.context.localStorage.setItem('workspaceId', 'workspace-a')
  const { default: api } = await h.load('src/api/index.js')
  const { applicantApi } = await h.load('src/api/applicant.js')
  const seen = []
  api.defaults.adapter = async config => {
    seen.push({ url: config.url, method: config.method, responseType: config.responseType, params: config.params, tenant: config.headers['X-Tenant-ID'] })
    return { status: 200, data: new Blob(['xlsx']), headers: {}, config }
  }
  await applicantApi.exportApplications({ search: '김', job: '백엔드', status: '서류 검토' })
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, '/applications/excel')
  assert.equal(seen[0].method, 'get')
  assert.equal(seen[0].responseType, 'blob')
  assert.equal(seen[0].tenant, 'workspace-a')
  assert.equal(seen[0].params.search, '김')
  assert.equal(seen[0].params.job, '백엔드')
  assert.equal(seen[0].params.status, '서류 검토')
  for (const status of [400, 404, 405, 409, 429, 500]) {
    seen.length = 0
    api.defaults.adapter = async config => { seen.push(config.url); throw new axios.AxiosError('synthetic', 'ERR_BAD_RESPONSE', config, null, { status, data: {}, headers: {} }) }
    await assert.rejects(applicantApi.exportApplications({}))
    assert.deepEqual(seen, ['/applications/excel'], `status ${status} must not try another path`)
  }
})

test('applicant list Excel failures show guidance and never build a client-side file', async () => {
  const exportErrors = [
    [{ response: { status: 409, data: { error: { customCode: 'EXPORT_ROW_LIMIT_EXCEEDED' } }, headers: {} } }, '조회 범위를 줄인 후'],
    [{ response: { status: 429, data: { error: { customCode: 'RATE_LIMIT_EXCEEDED' } }, headers: { 'retry-after': '20' } } }, '약 20초 후'],
    [{ response: { status: 404, data: {}, headers: {} } }, '엑셀 파일 다운로드에 실패했습니다.'],
    [{ message: 'Network Error' }, '엑셀 파일 다운로드에 실패했습니다.']
  ]
  for (const [error, expected] of exportErrors) {
    let exportCalls = 0
    const vue = { ref: (value) => ({ value }), computed: (get) => ({ get value() { return get() } }), onMounted: () => {}, watch: () => {} }
    const h = await harness({ extraStubs: { vue,
      '@/api/recruitment': { recruitmentApi: {} }, '@/api/applicationBoard': { applicationBoardApi: {} },
      '@/api/applicant': { applicantApi: { exportApplications: async () => { exportCalls++; throw error } } } } })
    const alerts = []
    h.context.alert = (message) => alerts.push(message)
    let objectUrls = 0
    h.context.window.URL = { createObjectURL: () => { objectUrls++; return 'blob:synthetic' }, revokeObjectURL: () => {} }
    const view = await h.load('src/views/ApplicantListView.vue', ['exportToExcel', 'isExporting'])
    await view.exportToExcel()
    assert.equal(exportCalls, 1)
    assert.equal(alerts.length, 1)
    assert.ok(alerts[0].includes(expected), alerts[0])
    assert.equal(objectUrls, 0, 'no local file download on failure')
    assert.equal(view.isExporting.value, false)
  }
})
