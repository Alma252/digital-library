import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// params: { page, page_size, search, in_text, category, language, file_type, calendar, year_from, year_to, accessible, ordering }
export const listResources = (params) =>
  USE_MOCK ? mock.listResources(params) : data(client.get('/resources/', { params }))

// params: { page, page_size } — ترتیب: مطالعهٔ موفق، سپس مشاهدهٔ صفحه، سپس id
export const listPopularResources = (params) =>
  USE_MOCK ? mock.listPopularResources(params) : data(client.get('/resources/popular/', { params }))

// params: { search, status, access_policy, file_type, extraction, deleted, page, page_size }
// deleted=true فقط برای مدیر است و منابع حذف‌شده را با deleted_at برمی‌گرداند (بخش ۳ قرارداد ۲.۱).
export const listPanelResources = (params) =>
  USE_MOCK ? mock.listPanelResources(params) : data(client.get('/panel/resources/', { params }))

export const getResource = (id) => (USE_MOCK ? mock.getResource(id) : data(client.get(`/resources/${id}/`)))

export const listCategories = () => (USE_MOCK ? mock.listCategories() : data(client.get('/categories/')))

// بخش ۷ قرارداد ۲.۱: پیشنهاد عبارت (عمومی)
// params: { q, limit } — لغو درخواست قبلی با AbortSignal
// نتیجه: { query, corrections: [{ text, source }], related: [{ text, type }] }
export const suggestResources = (params, signal) =>
  USE_MOCK ? mock.suggestResources(params) : data(client.get('/resources/suggest/', { params, signal }))

// بخش ۱ قرارداد ۲.۱: جست‌وجوی عمومی برچسب برای فرم منبع (آرایه‌ی ساده)
// params: { search }
export const listTags = (params) =>
  USE_MOCK ? mock.listTags(params) : data(client.get('/tags/', { params }))

export const listAuthors = (params) =>
  USE_MOCK ? mock.listAuthors(params) : data(client.get('/authors/', { params }))

export const createResource = (payload) =>
  USE_MOCK ? mock.createResource(payload) : data(client.post('/resources/', payload))

export const updateResource = (id, payload) =>
  USE_MOCK ? mock.updateResource(id, payload) : data(client.patch(`/resources/${id}/`, payload))

export const listSimilarResources = (params) =>
  USE_MOCK ? mock.listSimilarResources(params) : data(client.get('/resources/similar/', { params }))

export const getResourceCover = (id, signal) =>
  USE_MOCK ? mock.getResourceCover(id) : data(client.get(`/resources/${id}/cover/`, {
    responseType: 'blob', signal,
  }))

export function uploadResourceCover(id, file) {
  if (USE_MOCK) return mock.uploadResourceCover(id, file)
  const body = new FormData()
  body.append('cover', file)
  return data(client.put(`/resources/${id}/cover/`, body))
}

export const uploadResourceFile = (id, file) => {
  if (USE_MOCK) return mock.uploadResourceFile(id, file)
  const body = new FormData()
  body.append('file', file)
  // Content-Type را دستی نگذار؛ مرورگر multipart و boundary را خودش می‌سازد
  return data(client.post(`/resources/${id}/files/`, body))
}

export const requestExtraction = (id, fileId) =>
  USE_MOCK
    ? mock.requestExtraction(id, fileId)
    : data(client.post(`/resources/${id}/files/${fileId}/extract/`))

export const publishResource = (id) =>
  USE_MOCK ? mock.publishResource(id) : data(client.post(`/resources/${id}/publish/`))

export const archiveResource = (id) =>
  USE_MOCK ? mock.archiveResource(id) : data(client.post(`/resources/${id}/archive/`))

export const deleteResource = (id) =>
  USE_MOCK ? mock.deleteResource(id) : client.delete(`/resources/${id}/`)

// بخش ۳ قرارداد ۲.۱: حذف دائمی منبع حذف‌شده (فقط مدیر)
// نتیجه: { id, removed_files, failed_files }
export const permanentlyDeleteResource = (id, confirmTitle) =>
  USE_MOCK
    ? mock.permanentlyDeleteResource(id, confirmTitle)
    : data(client.delete(`/resources/${id}/permanent/`, { data: { confirm_title: confirmTitle } }))

// بخش ۴ قرارداد ۲.۱: ثبت گروهی منابع (کتابدار و مدیر)
// قالب CSV با UTF-8 BOM — نتیجه: Blob
export const downloadBulkTemplate = () =>
  USE_MOCK
    ? mock.bulkTemplate()
    : data(client.get('/resources/bulk/template/', { responseType: 'blob' }))

// فیلدهای multipart: file و allow_similar (رشته‌ی true/false)
// نتیجه: { total, created, skipped, rejected, rows: [{ row, title, status, resource_id, errors, warnings }] }
export const bulkImportResources = ({ file, allowSimilar = false }) => {
  if (USE_MOCK) return mock.bulkImportResources({ file, allowSimilar })
  const body = new FormData()
  body.append('file', file)
  body.append('allow_similar', allowSimilar ? 'true' : 'false')
  // Content-Type را دستی نگذار؛ مرورگر multipart و boundary را خودش می‌سازد
  return data(client.post('/resources/bulk/', body))
}
