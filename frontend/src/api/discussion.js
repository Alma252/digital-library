import client from './client.js'
import { USE_MOCK } from './config.js'
import { apiError, currentUser, getResource } from './mock/handlers.js'

export function discussionFor(collection, lookup) {
  const mockThreads = new Map()
  let sequence = 0
  return async (id, page, payload) => {
    const url = '/' + collection + '/' + id + '/comments/'
    if (!USE_MOCK) {
      return (await (payload ? client.post(url, payload) : client.get(url, { params: { page } }))).data
    }

    const target = await lookup(id)
    if (!target || (target.status && target.status !== 'published')) throw apiError(404, {})
    const threads = mockThreads.get(id) || []
    if (!payload) {
      return { results: threads.slice((page - 1) * 10, page * 10), count: threads.length,
        page, total_pages: Math.max(1, Math.ceil(threads.length / 10)) }
    }
    const user = currentUser()
    if (!user) throw apiError(401, {})
    const body = payload.body?.trim()
    if (!body || body.length > 1500) throw apiError(400, {})
    const comment = { id: ++sequence, body, author: user.username, is_admin: user.role === 'admin',
      parent: payload.parent ?? null, replies: [], created_at: new Date().toISOString() }
    if (comment.parent != null) {
      if (!comment.is_admin) throw apiError(403, {})
      const parent = threads.find((item) => item.id === comment.parent)
      if (!parent) throw apiError(404, {})
      parent.replies.push(comment)
    } else {
      mockThreads.set(id, [comment, ...threads])
    }
    return comment
  }
}

export const bookDiscussion = discussionFor('resources', getResource)
