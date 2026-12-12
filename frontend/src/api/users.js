import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// بخش ۳ قرارداد ۲.۰. فعلاً فقط خواندن؛ پنل کاربران (F5) از همین ماژول استفاده می‌کند.
// params: { search, role, is_active, page, page_size }
export const listUsers = (params) =>
  USE_MOCK ? mock.listUsers(params) : data(client.get('/users/', { params }))
