import axios from 'axios'

// Share only simultaneously pending, identical JSON writes. Never replay a request.
// The keys live in memory until completion and are never logged or persisted.
export const installMutationDeduplication = (client) => {
  const pending = new Map()
  client.interceptors.request.use((config) => {
    if (!['post', 'put', 'patch', 'delete'].includes(config.method)) return config
    if (config.data != null && Object.prototype.toString.call(config.data) !== '[object Object]') return config
    const adapter = axios.getAdapter(config.adapter)
    config.adapter = (request) => {
      const key = JSON.stringify([request.method, request.baseURL, request.url, request.params,
        request.headers?.Authorization, request.headers?.['X-Tenant-ID'], request.data])
      if (!pending.has(key)) {
        const operation = Promise.resolve().then(() => adapter(request)).finally(() => pending.delete(key))
        pending.set(key, operation)
      }
      return pending.get(key)
    }
    return config
  })
}
