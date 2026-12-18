import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// بخش ۳ قرارداد ۲.۰. پنل کاربران (F5) از همین ماژول استفاده می‌کند.
// params: { search, role, is_active, page, page_size }
export const listUsers = (params) =>
  USE_MOCK ? mock.listUsers(params) : data(client.get('/users/', { params }))

// بدنه: { username, email, password, role: 'librarian' | 'user' }
export const createUser = (payload) =>
  USE_MOCK ? mock.createUser(payload) : data(client.post('/users/', payload))

// بدنه: { role } یا { is_active }؛ تغییر حساب خود مدیر و حساب superuser ۴۰۰ می‌گیرد
export const updateUser = (id, payload) =>
  USE_MOCK ? mock.updateUser(id, payload) : data(client.patch(`/users/${id}/`, payload))

// بخش ۵ قرارداد ۲.۱: حدود اختیار کتابدار (فقط مدیر)
export const getUserScope = (id) =>
  USE_MOCK ? mock.getUserScope(id) : data(client.get(`/users/${id}/scope/`))

// بدنه: { restricted: true | false, category_ids: [id, ...] }
export const updateUserScope = (id, payload) =>
  USE_MOCK ? mock.updateUserScope(id, payload) : data(client.put(`/users/${id}/scope/`, payload))
