import client from './client.js'
import { USE_MOCK } from './config.js'
import * as mock from './mock/handlers.js'

const data = (request) => request.then((response) => response.data)

export const getDashboard = () =>
  USE_MOCK ? mock.getDashboard() : data(client.get('/me/dashboard/'))

export const listFavorites = (params) =>
  USE_MOCK ? mock.listFavorites(params) : data(client.get('/me/favorites/', { params }))

export const addFavorite = (resourceId) =>
  USE_MOCK ? mock.addFavorite(resourceId) : data(client.put(`/me/favorites/${resourceId}/`))

export const removeFavorite = (resourceId) =>
  USE_MOCK ? mock.removeFavorite(resourceId) : client.delete(`/me/favorites/${resourceId}/`).then(() => undefined)

export const listReading = (params) =>
  USE_MOCK ? mock.listReading(params) : data(client.get('/me/reading/', { params }))

export const setReading = (resourceId, status) =>
  USE_MOCK ? mock.setReading(resourceId, status) : data(client.put(`/me/reading/${resourceId}/`, { status }))

export const clearReading = (resourceId) =>
  USE_MOCK ? mock.clearReading(resourceId) : client.delete(`/me/reading/${resourceId}/`).then(() => undefined)

export const listPersonalLists = (params) =>
  USE_MOCK ? mock.listPersonalLists(params) : data(client.get('/me/lists/', { params }))

export const createPersonalList = (name) =>
  USE_MOCK ? mock.createPersonalList(name) : data(client.post('/me/lists/', { name }))

export const deletePersonalList = (id) =>
  USE_MOCK ? mock.deletePersonalList(id) : client.delete(`/me/lists/${id}/`).then(() => undefined)

export const listPersonalListResources = (id, params) =>
  USE_MOCK ? mock.listPersonalListResources(id, params) : data(client.get(`/me/lists/${id}/resources/`, { params }))

export const addListResource = (listId, resourceId) =>
  USE_MOCK ? mock.addListResource(listId, resourceId) : data(client.put(`/me/lists/${listId}/resources/${resourceId}/`))

export const removeListResource = (listId, resourceId) =>
  USE_MOCK
    ? mock.removeListResource(listId, resourceId)
    : client.delete(`/me/lists/${listId}/resources/${resourceId}/`).then(() => undefined)

export const getReadStats = () =>
  USE_MOCK ? mock.getReadStats() : data(client.get('/me/stats/reads/'))

export const listMyActivity = (params) =>
  USE_MOCK ? mock.listMyActivity(params) : data(client.get('/me/activity/', { params }))

export const listSavedSearches = (params) =>
  USE_MOCK ? mock.listSavedSearches(params) : data(client.get('/me/saved-searches/', { params }))

export const createSavedSearch = (body) =>
  USE_MOCK ? mock.createSavedSearch(body) : data(client.post('/me/saved-searches/', body))

export const deleteSavedSearch = (id) =>
  USE_MOCK ? mock.deleteSavedSearch(id) : client.delete(`/me/saved-searches/${id}/`).then(() => undefined)

export const runSavedSearch = (id, params) =>
  USE_MOCK ? mock.runSavedSearch(id, params) : data(client.get(`/me/saved-searches/${id}/run/`, { params }))
