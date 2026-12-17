import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

// بخش ۱ قرارداد ۲.۱: مدیریت دسته‌بندی و برچسب (فقط مدیر)
// params: { search, page, page_size }
export const listPanelCategories = (params) =>
  USE_MOCK ? mock.listPanelCategories(params) : data(client.get('/panel/categories/', { params }))

// بدنه: { name, parent_id } (parent_id اختیاری یا null)
export const createPanelCategory = (payload) =>
  USE_MOCK ? mock.createPanelCategory(payload) : data(client.post('/panel/categories/', payload))

export const updatePanelCategory = (id, payload) =>
  USE_MOCK ? mock.updatePanelCategory(id, payload) : data(client.patch(`/panel/categories/${id}/`, payload))

export const deletePanelCategory = (id) =>
  USE_MOCK ? mock.deletePanelCategory(id) : client.delete(`/panel/categories/${id}/`)

export const listPanelTags = (params) =>
  USE_MOCK ? mock.listPanelTags(params) : data(client.get('/panel/tags/', { params }))

// بدنه: { name }
export const createPanelTag = (payload) =>
  USE_MOCK ? mock.createPanelTag(payload) : data(client.post('/panel/tags/', payload))

export const updatePanelTag = (id, payload) =>
  USE_MOCK ? mock.updatePanelTag(id, payload) : data(client.patch(`/panel/tags/${id}/`, payload))

export const deletePanelTag = (id) =>
  USE_MOCK ? mock.deletePanelTag(id) : client.delete(`/panel/tags/${id}/`)
