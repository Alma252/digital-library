import client from './client.js'
import { API_URL, USE_MOCK } from './config.js'
import { discussionFor } from './discussion.js'
import * as mock from './mock/articles.js'

export const listArticles = (category, page) => USE_MOCK ? mock.list(category, page)
  : client.get('/articles/', { params: { category: category || undefined, page } }).then(r => r.data)

export const getArticle = id => USE_MOCK ? mock.get(id)
  : client.get('/articles/' + id + '/').then(r => r.data)

export function articleImageUrl(path) {
  if (!path || USE_MOCK) return path
  return new URL(path, new URL(API_URL, window.location.origin)).href
}

export async function saveArticle(id, payload) {
  if (USE_MOCK) return mock.save(id, payload)
  let data = payload
  if (payload.image) {
    data = new FormData()
    for (const [field, value] of Object.entries(payload)) data.append(field, value ?? '')
  }
  const response = await (id ? client.patch('/articles/' + id + '/', data) : client.post('/articles/', data))
  return response.data
}

export const deleteArticle = id => USE_MOCK ? mock.remove(id) : client.delete('/articles/' + id + '/')

export const rateArticle = (id, score) => USE_MOCK ? mock.vote(id, score)
  : client.put('/articles/' + id + '/rating/', { score }).then(r => r.data)

export const articleDiscussion = discussionFor('articles', getArticle)
