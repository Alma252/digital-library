import { normalizeFa } from '../../utils/normalizeFa.js'
import { getAccessToken } from '../tokens.js'
import { authors, categories, resources, subscriptions, users } from './data.js'

// ───────── ابزارها ─────────

// در تست‌ها تأخیر صفر است تا سریع اجرا شوند
const delay = (ms = 400) =>
  new Promise((resolve) => setTimeout(resolve, import.meta.env.MODE === 'test' ? 0 : ms))

// خطایی با همان شکل خطای axios می‌سازد تا parseApiError بدون تفاوت کار کند.
function apiError(status, body) {
  const error = new Error(body.message || 'خطا')
  error.response = { status, data: body }
  return error
}

const required = 'این فیلد الزامی است.'

function currentUser() {
  const token = getAccessToken() || ''
  const match = token.match(/^mock-access-(\d+)/)
  return match ? users.find((u) => u.id === Number(match[1])) || null : null
}

const isStaff = (user) => user?.role === 'admin' || user?.role === 'librarian'

// mock طرح اشتراک و مجوز اختصاصی ندارد؛ پس subscription برای کاربر واردشده دیده می‌شود
// ولی دسترسی خواندن/دانلود ندارد و restricted/confidential فقط برای کتابدار/مدیر دیده می‌شود.
function canSee(resource, user) {
  if (resource.is_deleted) return false
  if (isStaff(user)) return true
  if (resource.status !== 'published') return false
  const policy = resource.access_policy
  if (policy === 'public') return true
  if (policy === 'registered' || policy === 'subscription') return Boolean(user)
  return false
}

function accessStatus(resource, user) {
  if (isStaff(user)) return 'full'
  const policy = resource.access_policy
  if (policy === 'public') return 'full'
  if (policy === 'registered') return user ? 'full' : 'none'
  return 'none'
}

function permissionsFor(status) {
  if (status === 'full') return { preview: true, read: true, download: true }
  if (status === 'partial') return { preview: true, read: false, download: false }
  return { preview: false, read: false, download: false }
}

function toListItem(resource, user) {
  return {
    id: resource.id,
    title: resource.title,
    authors: resource.authors,
    publication_year: resource.publication_year,
    calendar: resource.calendar,
    language: resource.language,
    categories: resource.categories,
    file_type: resource.file_type,
    status: resource.status,
    access_policy: resource.access_policy,
    access_status: accessStatus(resource, user),
  }
}

function toDetail(resource, user) {
  const status = accessStatus(resource, user)
  const { file_type: _fileType, ...rest } = resource
  return { ...rest, access_status: status, permissions: permissionsFor(status) }
}

// ───────── منابع ─────────

// برای جست‌وجو و مرتب‌سازی: فراداده و متن استخراج‌شده، هر دو نرمال‌شده (بخش ۷ و ۹ قرارداد)
const metadataText = (resource) =>
  normalizeFa(
    [resource.title, ...resource.authors.map((a) => a.name), resource.publisher, resource.keywords, resource.description].join(' '),
  )

const textContent = (resource) => normalizeFa(resource.extracted_text || '')

const byId = (a, b) => String(a.id).localeCompare(String(b.id))

// امتیاز ساده‌ی مرتبط‌بودن: تعداد تکرار هر کلمه در فراداده و متن
function relevanceScore(resource, words) {
  const haystack = `${metadataText(resource)} ${textContent(resource)}`
  return words.reduce((sum, word) => sum + (haystack.split(word).length - 1), 0)
}

function orderResources(list, ordering, words) {
  const sorted = [...list]
  switch (ordering) {
    case 'title':
      return sorted.sort((a, b) => a.title.localeCompare(b.title, 'fa') || byId(a, b))
    case '-title':
      return sorted.sort((a, b) => b.title.localeCompare(a.title, 'fa') || byId(a, b))
    case 'publication_year':
      return sorted.sort((a, b) => (a.publication_year || 0) - (b.publication_year || 0) || byId(a, b))
    case '-publication_year':
      return sorted.sort((a, b) => (b.publication_year || 0) - (a.publication_year || 0) || byId(a, b))
    case 'created_at':
      return sorted.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || byId(a, b))
    case 'relevance':
      return sorted.sort(
        (a, b) =>
          relevanceScore(b, words) - relevanceScore(a, words) ||
          String(b.created_at).localeCompare(String(a.created_at)) ||
          byId(a, b),
      )
    default: // -created_at
      return sorted.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || byId(a, b))
  }
}

export async function listResources(params = {}) {
  await delay()

  // برای تست حالت‌های خطا در صفحه فهرست، در کادر جست‌وجو یکی از این‌ها را بنویسید:
  //   __error__      خطای سرور (500)
  //   __forbidden__  نبود مجوز (403)
  //   __offline__    قطع ارتباط با سرور
  if (params.search === '__error__') {
    throw apiError(500, { code: 'server_error', message: 'خطای داخلی سرور.' })
  }
  if (params.search === '__forbidden__') {
    throw apiError(403, { code: 'forbidden', message: 'شما اجازه دیدن این فهرست را ندارید.' })
  }
  if (params.search === '__offline__') {
    throw new Error('Network Error')
  }

  const user = currentUser()
  const page = Math.max(1, Number(params.page) || 1)
  const pageSize = Math.min(50, Math.max(1, Number(params.page_size) || 10))
  const query = normalizeFa(params.search || '')
  const words = query.split(' ').filter(Boolean)
  const wantsText = params.in_text === 'true' || params.in_text === true
  const onlyAccessible = params.accessible === 'true' || params.accessible === true
  const calendar = params.calendar || ''
  const yearFrom = params.year_from ? Number(params.year_from) : null
  const yearTo = params.year_to ? Number(params.year_to) : null
  // category می‌تواند تکرار شود؛ منبعی برمی‌گردد که حداقل یکی از این دسته‌ها را داشته باشد (رابطه «یا»)
  const wantedCategories = [].concat(params.category ?? []).filter((id) => id !== '').map(String)

  // قرارداد بخش ۷: همه کلمه‌ها باید در فراداده یا همه در متن باشند
  const containsAll = (haystack) => words.every((word) => haystack.includes(word))
  const matched = new Map()

  const filtered = resources.filter((r) => {
    if (!canSee(r, user)) return false
    const access = accessStatus(r, user)
    if (onlyAccessible && access === 'none') return false
    if (wantedCategories.length > 0 && !r.categories.some((c) => wantedCategories.includes(String(c.id)))) return false
    if (params.language && r.language !== params.language) return false
    if (params.file_type && r.file_type !== params.file_type) return false
    if (calendar && r.calendar !== calendar) return false
    if (yearFrom !== null && (!calendar || r.calendar !== calendar || r.publication_year < yearFrom)) return false
    if (yearTo !== null && (!calendar || r.calendar !== calendar || r.publication_year > yearTo)) return false
    if (words.length > 0) {
      const inMetadata = containsAll(metadataText(r))
      // متن استخراج‌شده فقط برای منابعی بررسی می‌شود که کاربر مجوز خواندن دارد
      const inText = wantsText && access !== 'none' && containsAll(textContent(r))
      if (!inMetadata && !inText) return false
      matched.set(r.id, [...(inMetadata ? ['metadata'] : []), ...(inText ? ['text'] : [])])
    }
    return true
  })

  // پیش‌فرض: با search بر اساس مرتبط‌بودن، بدون آن جدیدترین اول
  const ordering = params.ordering || (words.length > 0 ? 'relevance' : '-created_at')
  const sorted = orderResources(filtered, ordering, words)

  const count = sorted.length
  const totalPages = Math.ceil(count / pageSize)
  if (page > 1 && page > totalPages) {
    throw apiError(404, { code: 'not_found', message: 'صفحه نامعتبر است.' })
  }

  const link = (target) => {
    const qs = new URLSearchParams()
    for (const [key, value] of Object.entries({ ...params, page: target, page_size: pageSize })) {
      for (const item of [].concat(value)) {
        if (item !== undefined && item !== '') qs.append(key, item)
      }
    }
    return `/api/resources/?${qs.toString()}`
  }

  const start = (page - 1) * pageSize
  return {
    count,
    page,
    page_size: pageSize,
    total_pages: totalPages,
    next: page < totalPages ? link(page + 1) : null,
    previous: page > 1 ? link(page - 1) : null,
    results: sorted
      .slice(start, start + pageSize)
      .map((r) => ({ ...toListItem(r, user), ...(matched.has(r.id) ? { matched_in: matched.get(r.id) } : {}) })),
  }
}

export async function getResource(id) {
  await delay(300)

  // برای تست حالت‌های خطا در صفحه جزئیات، این‌ها را در آدرس بنویسید:
  //   /resources/__error__   /resources/__forbidden__   /resources/__offline__
  if (id === '__error__') throw apiError(500, { code: 'server_error', message: 'خطای داخلی سرور.' })
  if (id === '__forbidden__') throw apiError(403, { code: 'forbidden', message: 'مجوز ندارید.' })
  if (id === '__offline__') throw new Error('Network Error')

  const user = currentUser()
  const resource = resources.find((r) => r.id === id)
  if (!resource || !canSee(resource, user)) {
    throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  }
  return toDetail(resource, user)
}

function requireStaff(user) {
  if (!user) {
    throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  }
  if (!isStaff(user)) {
    throw apiError(403, { code: 'forbidden', message: 'اجازه انجام این عملیات را ندارید.' })
  }
}

function findActiveResource(id) {
  const resource = resources.find((item) => item.id === id && !item.is_deleted)
  if (!resource) {
    throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  }
  return resource
}

export async function publishResource(id) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  const resource = findActiveResource(id)

  if (resource.status === 'published') return toDetail(resource, user)

  const errors = {}
  if (!String(resource.title || '').trim()) {
    errors.title = ['عنوان منبع الزامی است.']
  }
  if (!(resource.files || []).some(
    (file) => file.is_current === true && file.processing_status === 'ready',
  )) {
    errors.file = ['برای انتشار، یک فایل جاری لازم است.']
  }
  if (!['public', 'registered', 'subscription', 'restricted', 'confidential'].includes(resource.access_policy)) {
    errors.access_policy = ['سیاست دسترسی معتبر الزامی است.']
  }
  if (Object.keys(errors).length) {
    throw apiError(400, {
      code: 'validation_error',
      message: 'ورودی نامعتبر است.',
      errors,
    })
  }

  resource.status = 'published'
  resource.updated_at = new Date().toISOString()
  return toDetail(resource, user)
}

export async function archiveResource(id) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  const resource = findActiveResource(id)

  if (resource.status !== 'published') {
    const message = 'فقط منبع منتشرشده را می‌شود بایگانی کرد.'
    throw apiError(400, {
      code: 'validation_error',
      message,
      errors: { non_field_errors: [message] },
    })
  }

  resource.status = 'archived'
  resource.updated_at = new Date().toISOString()
  return toDetail(resource, user)
}

export async function deleteResource(id) {
  await delay()
  const user = currentUser()
  if (!user) {
    throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  }
  if (user.role !== 'admin') {
    throw apiError(403, { code: 'forbidden', message: 'فقط مدیر سامانه اجازه حذف منبع را دارد.' })
  }

  const resource = findActiveResource(id)
  resource.is_deleted = true
  resource.deleted_at = new Date().toISOString()
  resource.updated_at = resource.deleted_at
}

export async function listCategories() {
  await delay(150)
  return categories
}

export async function listAuthors(params = {}) {
  await delay(150)
  const query = normalizeFa(params.search || '')
  return authors.filter((a) => !query || normalizeFa(a.name).includes(query))
}


export async function createResource(payload = {}) {
  await delay()
  const user = currentUser()
  if (!isStaff(user)) throw apiError(403, { code: 'forbidden', message: 'اجازه ثبت منبع ندارید.' })
  if (!String(payload.title || '').trim()) {
    throw apiError(400, { code: 'validation_error', message: 'ورودی نامعتبر است.', errors: { title: ['عنوان الزامی است.'] } })
  }
  const resource = {
    id: `00000000-0000-4000-8000-${String(Date.now()).slice(-12).padStart(12, '0')}`,
    title: payload.title.trim(),
    authors: (payload.author_ids || []).map((id) => authors.find((item) => item.id === id)).filter(Boolean),
    publisher: payload.publisher || '',
    publication_year: payload.publication_year || null,
    calendar: payload.calendar || '',
    language: payload.language || 'fa',
    categories: (payload.category_ids || []).map((id) => categories.find((item) => item.id === id)).filter(Boolean),
    keywords: payload.keywords || '', description: payload.description || '', isbn: payload.isbn || '',
    status: 'draft', access_policy: payload.access_policy || 'public', files: [], file_type: null,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }
  resources.unshift(resource)
  return { id: resource.id }
}

export async function updateResource(id, payload = {}) {
  await delay()
  const user = currentUser()
  if (!isStaff(user)) throw apiError(403, { code: 'forbidden', message: 'اجازه ویرایش منبع ندارید.' })
  const resource = resources.find((item) => item.id === id)
  if (!resource) throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  if (payload.title !== undefined) resource.title = payload.title.trim()
  if (payload.publisher !== undefined) resource.publisher = payload.publisher
  if (payload.author_ids !== undefined) resource.authors = payload.author_ids.map((authorId) => authors.find((item) => item.id === authorId)).filter(Boolean)
  if (payload.category_ids !== undefined) resource.categories = payload.category_ids.map((categoryId) => categories.find((item) => item.id === categoryId)).filter(Boolean)
  for (const key of ['publication_year', 'calendar', 'language', 'description', 'keywords', 'isbn', 'access_policy']) {
    if (payload[key] !== undefined) resource[key] = payload[key]
  }
  resource.updated_at = new Date().toISOString()
  return { id: resource.id }
}
export async function uploadResourceFile(id, file) {
  await delay()
  const user = currentUser()
  if (!isStaff(user)) throw apiError(403, { code: 'forbidden', message: 'اجازه بارگذاری فایل ندارید.' })
  const resource = resources.find((item) => item.id === id)
  if (!resource) throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })

  const name = file?.name || ''
  const lower = name.toLowerCase()
  const type = lower.endsWith('.pdf') ? 'pdf' : lower.endsWith('.epub') ? 'epub' : null
  if (!type) {
    throw apiError(415, { code: 'unsupported_file_type', message: 'نوع فایل پشتیبانی نمی‌شود.' })
  }
  if (lower.includes('__big__')) {
    throw apiError(413, { code: 'file_too_large', message: 'حجم فایل زیاد است.', max_size_bytes: 52428800 })
  }
  if (lower.includes('__duplicate__')) {
    const other = resources.find((item) => item.id !== id)
    throw apiError(409, {
      code: 'duplicate_file',
      message: 'این فایل قبلاً در سامانه ثبت شده است.',
      existing_resource_id: other?.id,
    })
  }

  // مثل بک‌اند: یک فایل جاری برای هر قالب (نسخه‌ی قبلی در mock نگه داشته نمی‌شود)
  const uploaded = {
    id: Date.now(),
    original_name: name,
    file_type: type,
    size: file?.size ?? 0,
    processing_status: 'ready',
    is_current: true,
  }
  resource.files = [...(resource.files || []).filter((item) => item.file_type !== type), uploaded]
  resource.file_type = resource.file_type || type
  resource.updated_at = new Date().toISOString()
  return { id: uploaded.id, original_name: name, file_type: type, size: uploaded.size, processing_status: 'ready' }
}

// ───────── احراز هویت ─────────

// برای تست خطای 429: بعد از ۵ ورود اشتباه پشت‌سرهم با یک نام کاربری
const failedLogins = {}

export async function login({ username, password } = {}) {
  await delay()

  const errors = {}
  if (!username) errors.username = [required]
  if (!password) errors.password = [required]
  if (Object.keys(errors).length) {
    throw apiError(400, { code: 'validation_error', message: 'ورودی نامعتبر است.', errors })
  }

  if ((failedLogins[username] || 0) >= 5) {
    throw apiError(429, {
      code: 'throttled',
      message: 'تعداد درخواست‌ها زیاد است. کمی بعد تلاش کنید.',
      retry_after: 30,
    })
  }

  const user = users.find((u) => u.username === username && u.password === password)
  if (!user) {
    failedLogins[username] = (failedLogins[username] || 0) + 1
    throw apiError(400, {
      code: 'validation_error',
      message: 'ورود ناموفق بود.',
      errors: { non_field_errors: ['نام کاربری یا رمز عبور اشتباه است.'] },
    })
  }

  failedLogins[username] = 0
  return {
    access: `mock-access-${user.id}-${Date.now()}`,
    refresh: `mock-refresh-${user.id}`,
    user: { id: user.id, username: user.username, role: user.role },
  }
}

export async function register({ username, email, password } = {}) {
  await delay()

  const errors = {}
  if (!username) errors.username = [required]
  else if (users.some((u) => u.username === username)) errors.username = ['این نام کاربری قبلاً ثبت شده است.']

  if (!email) errors.email = [required]
  else if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = ['ایمیل معتبر وارد کنید.']
  else if (users.some((u) => u.email === email)) errors.email = ['این ایمیل قبلاً ثبت شده است.']

  if (!password) errors.password = [required]
  else if (password.length < 8) errors.password = ['رمز عبور باید حداقل ۸ نویسه باشد.']

  if (Object.keys(errors).length) {
    throw apiError(400, { code: 'validation_error', message: 'ورودی نامعتبر است.', errors })
  }

  const user = { id: users.length + 1, username, email, password, role: 'user' }
  users.push(user) // فقط تا رفرش صفحه می‌ماند
  return { id: user.id, username, email, role: 'user' }
}

export async function refresh({ refresh: token } = {}) {
  await delay(150)
  const match = String(token || '').match(/^mock-refresh-(\d+)$/)
  if (!match) {
    throw apiError(401, { code: 'unauthorized', message: 'نشست شما منقضی شده است. دوباره وارد شوید.' })
  }
  return { access: `mock-access-${match[1]}-${Date.now()}` }
}

export async function logout() {
  await delay(100)
}

export async function me() {
  await delay(200)
  const user = currentUser()
  if (!user) {
    throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  }
  // قرارداد بخش ۱: فقط اشتراک‌های خود کاربر، تازه‌ترین اول، حداکثر ۱۰، با وضعیت مؤثر
  const mine = subscriptions
    .filter((item) => item.user_id === user.id)
    .map((item) => ({
      id: item.id,
      plan: item.plan,
      status: item.status === 'cancelled' || new Date(item.end_date) <= new Date() ? (item.status === 'cancelled' ? 'cancelled' : 'expired') : 'active',
      start_date: item.start_date,
      end_date: item.end_date,
    }))
    .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))
    .slice(0, 10)

  return { id: user.id, username: user.username, email: user.email, role: user.role, subscriptions: mine }
}
