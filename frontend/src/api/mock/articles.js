import { categories } from './data.js'
import { currentUser, apiError } from './handlers.js'

let nextId = 1
const rows = new Map()
function admin() {
  const user = currentUser()
  if (user?.role !== 'admin') throw apiError(user ? 403 : 401, {})
  return user
}

function lookup(id) {
  const row = rows.get(Number(id))
  if (!row) throw apiError(404, {})
  return row
}

function summary({ ratings, body, ...fields }) {
  const scores = [...ratings.values()]
  return {
    ...fields, excerpt: body.slice(0, 180),
    category_name: categories.find(c => c.id === fields.category)?.name ?? null,
    votes: scores.length, average: scores.length ? scores.reduce((a, b) => a + b) / scores.length : null,
  }
}

export async function list(category, page) {
  const all = [...rows.values()].reverse().filter(row => !category || row.category === Number(category))
  return { count: all.length, page, total_pages: Math.max(1, Math.ceil(all.length / 10)),
    results: all.slice((page - 1) * 10, page * 10).map(summary) }
}

export async function get(id) {
  const row = lookup(id)
  return { ...summary(row), body: row.body, my_score: row.ratings.get(currentUser()?.id) ?? null }
}

export async function save(id, payload) {
  const user = admin()
  const previous = id ? lookup(id) : {}
  const { title, body, category = null } = { ...previous, ...payload }
  if (!title?.trim() || !body?.trim() || title.length > 180 || body.length > 50000 ||
    (category !== null && !categories.some(c => c.id === category))) throw apiError(400, {})
  const { image, remove_image: removeImage } = payload
  if (image && (removeImage || !['image/png', 'image/jpeg', 'image/webp'].includes(image.type) ||
    !image.size || image.size > 5 * 1024 * 1024)) throw apiError(400, {})
  let imageUrl = previous.image_url || null
  if (image || removeImage) {
    imageUrl = image ? URL.createObjectURL(image) : null
    if (previous.image_url) URL.revokeObjectURL(previous.image_url)
  }
  const now = new Date().toISOString()
  const row = id ? previous : { id: nextId++, author: user.username, created_at: now, ratings: new Map() }
  rows.set(row.id, { ...row, title: title.trim(), body: body.trim(), category, image_url: imageUrl, thumbnail_url: imageUrl, updated_at: now })
  return get(row.id)
}

export async function vote(id, score) {
  const user = currentUser()
  if (!user) throw apiError(401, {})
  if (!Number.isInteger(score) || score < 1 || score > 5) throw apiError(400, {})
  lookup(id).ratings.set(user.id, score)
  return get(id)
}

export async function remove(id) {
  admin()
  const row = lookup(id)
  if (row.image_url) URL.revokeObjectURL(row.image_url)
  rows.delete(row.id)
}
