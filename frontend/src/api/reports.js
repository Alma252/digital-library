import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// بخش ۶ قرارداد ۲.۱: گزارش‌ها (فقط مدیر)
// params: { from, to } — تاریخ یا زمان ISO؛ هر دو شامل
export const getReportOverview = (params) =>
  USE_MOCK ? mock.reportOverview(params) : data(client.get('/reports/overview/', { params }))

// params: { metric, from, to, limit }
// metric الزامی: page_view، read یا download
export const getTopResourcesReport = (params) =>
  USE_MOCK
    ? mock.reportTopResources(params)
    : data(client.get('/reports/top-resources/', { params }))
