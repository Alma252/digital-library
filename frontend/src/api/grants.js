import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// بخش ۲ قرارداد ۲.۰ (فقط مدیر).
// params: { user, group, resource, category, operation, state, page }
export const listGrants = (params) =>
  USE_MOCK ? mock.listGrants(params) : data(client.get('/grants/', { params }))

// بدنه تخت است: user_id یا group_id، و resource_id یا category_id
export const createGrant = (payload) =>
  USE_MOCK ? mock.createGrant(payload) : data(client.post('/grants/', payload))

export const revokeGrant = (id) =>
  USE_MOCK ? mock.revokeGrant(id) : data(client.post(`/grants/${id}/revoke/`))
