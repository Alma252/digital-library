import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// بخش ۴ قرارداد ۲.۰ (فقط مدیر). فقط خواندنی.
// params: { actor, action, result, target_type, target_id, from, to, page, page_size }
// action نام کامل یا پیشوند با نقطه است (`resource.`)، و from/to تاریخ یا زمان ISO و هر دو شامل‌اند.
export const listActivity = (params) =>
  USE_MOCK ? mock.listActivity(params) : data(client.get('/activity/', { params }))
