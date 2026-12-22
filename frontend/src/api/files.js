import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

function fileParams(fileId) {
  return fileId === undefined || fileId === null ? {} : { file: fileId }
}

// GET /resources/{id}/read/?file= ← 200 blob (قرارداد ۲.۱ بخش ۲)
export const readResourceFile = (id, fileId) => {
  if (USE_MOCK) return mock.readResourceFile(id, fileParams(fileId))
  return client
    .get(`/resources/${id}/read/`, { params: fileParams(fileId), responseType: 'blob' })
    .then((response) => response.data)
}

// GET /resources/{id}/download/?file= ← 200 blob
export const downloadResourceFile = (id, fileId) => {
  if (USE_MOCK) return mock.downloadResourceFile(id, fileParams(fileId))
  return client
    .get(`/resources/${id}/download/`, { params: fileParams(fileId), responseType: 'blob' })
    .then((response) => response.data)
}

// GET /resources/{id}/preview/?file= ← 200 blob؛ تعداد صفحه‌ها فقط برای PDF در هدر می‌آید (قرارداد ۲.۲)
export const previewResourceFile = (id, fileId) => {
  if (USE_MOCK) return mock.previewResourceFile(id, fileParams(fileId))
  return client
    .get(`/resources/${id}/preview/`, { params: fileParams(fileId), responseType: 'blob' })
    .then((response) => ({
      blob: response.data,
      pages: Number(response.headers['x-preview-pages']) || null,
      totalPages: Number(response.headers['x-preview-total-pages']) || null,
    }))
}

// توکن هرگز در آدرس نمی‌آید؛ فایل از object URL ذخیره می‌شود.
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  // کمی صبر می‌کنیم تا مرورگر دانلود را شروع کند و لغو نشود.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
