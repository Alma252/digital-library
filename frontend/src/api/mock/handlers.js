import { normalizeFa } from '../../utils/normalizeFa.js'
import { getAccessToken } from '../tokens.js'
import { COMMON_PASSWORDS } from './common-passwords.js'
import { activityLog, authors, categories, grants, groups, librarianScopes, plans, resources, subscriptions, tags, usageEvents, users } from './data.js'
import { buildEpubBlob, buildPdfBlob } from './sampleFiles.js'

// ───────── ابزارها ─────────

// در تست‌ها تأخیر صفر است تا سریع اجرا شوند
const delay = (ms = 400) =>
  new Promise((resolve) => setTimeout(resolve, import.meta.env.MODE === 'test' ? 0 : ms))

// خطایی با همان شکل خطای axios می‌سازد تا parseApiError بدون تفاوت کار کند.
export function apiError(status, body) {
  const error = new Error(body.message || 'خطا')
  error.response = { status, data: body }
  return error
}

// خطای درخواست blob: مثل axios با responseType: "blob" بدنه‌ی خطا هم Blob است.
function blobError(status, body) {
  const error = new Error(body.message || 'خطا')
  error.response = {
    status,
    data: new Blob([JSON.stringify(body)], { type: 'application/json' }),
    headers: { 'content-type': 'application/json' },
  }
  return error
}

const required = 'این فیلد الزامی است.'

const validationError = (errors) =>
  apiError(400, { code: 'validation_error', message: 'ورودی نامعتبر است.', errors })

export function currentUser() {
  const token = getAccessToken() || ''
  const match = token.match(/^mock-access-(\d+)/)
  return match ? users.find((u) => u.id === Number(match[1])) || null : null
}

const isAdmin = (user) => user?.role === 'admin'
const isLibrarian = (user) => user?.role === 'librarian'
const isStaff = (user) => isAdmin(user) || isLibrarian(user)

// محدوده‌ی کتابدار (بخش ۵ قرارداد ۲.۱): null یعنی بدون محدودیت؛ Set شامل خود دسته‌ها و نوادگان.
function scopeRecord(user) {
  return librarianScopes.find((item) => item.user_id === user?.id) || null
}

function scopeCategoryIds(user) {
  if (!isLibrarian(user)) return null
  const record = scopeRecord(user)
  if (!record) return null
  const ids = new Set(record.category_ids)
  const queue = [...ids]
  while (queue.length > 0) {
    const parent = queue.shift()
    for (const category of categories) {
      if (category.parent === parent && !ids.has(category.id)) {
        ids.add(category.id)
        queue.push(category.id)
      }
    }
  }
  return ids
}

const isRestrictedLibrarian = (user) => isLibrarian(user) && scopeCategoryIds(user) !== null

// مدیر و کتابدار بدون محدودیت همه‌چیز را مدیریت می‌کنند.
function isFullStaff(user) {
  if (isAdmin(user)) return true
  return isLibrarian(user) && scopeCategoryIds(user) === null
}

function canManageResource(user, resource) {
  if (!user || !resource || resource.is_deleted) return false
  if (isFullStaff(user)) return true
  if (!isRestrictedLibrarian(user)) return false
  if (resource.created_by?.id === user.id) return true
  const scopeIds = scopeCategoryIds(user)
  return (resource.categories || []).some((category) => scopeIds.has(category.id))
}

function requireManageable(user, resource) {
  if (canManageResource(user, resource)) return
  if (!canSee(resource, user)) {
    throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  }
  throw apiError(403, { code: 'forbidden', message: 'این منبع در محدوده‌ی مدیریت شما نیست.' })
}

// مثل AccessContext بک‌اند: فقط مجوزهای فعال (لغونشده، منقضی یا زمان‌بندی‌نشده) شمرده می‌شوند.
const isActiveGrant = (grant, now) => {
  if (grant.revoked_at) return false
  if (grant.valid_from && new Date(grant.valid_from) > now) return false
  if (grant.valid_until && new Date(grant.valid_until) <= now) return false
  return true
}

function activeGrants(user) {
  if (!user || isFullStaff(user)) return []
  const now = new Date()
  const groupIds = user.group_ids || []
  return grants.filter(
    (grant) =>
      isActiveGrant(grant, now) &&
      (grant.user_id === user.id || (grant.group_id != null && groupIds.includes(grant.group_id))),
  )
}

function grantMatches(grant, resource) {
  if (grant.resource_id === resource.id) return true
  const categoryIds = resource.categories.map((category) => category.id)
  return grant.category_id != null && categoryIds.includes(grant.category_id)
}

function hasGrant(user, resource, operation) {
  return activeGrants(user).some(
    (grant) => grant.operation === operation && grantMatches(grant, resource),
  )
}

function hasAnyGrant(user, resource) {
  return activeGrants(user).some((grant) => grantMatches(grant, resource))
}

// نام و پوشش طرح فقط از plans می‌آید و اشتراک‌ها فقط plan_id دارند.
function planOf(subscription) {
  const plan = plans.find((item) => item.id === subscription.plan_id)
  return plan ? { id: plan.id, name: plan.name } : null
}

// اشتراک فعال فقط وقتی پوشش می‌دهد که طرحش همان منبع یا یکی از دسته‌های منبع را داشته باشد.
function hasSubscription(resource, user) {
  if (!user || isFullStaff(user)) return false
  const now = new Date()
  const planIds = new Set(
    subscriptions
      .filter(
        (sub) =>
          sub.user_id === user.id &&
          sub.status === 'active' &&
          new Date(sub.start_date) <= now &&
          new Date(sub.end_date) > now,
      )
      .map((sub) => sub.plan_id),
  )
  if (planIds.size === 0) return false
  const categoryIds = resource.categories.map((category) => category.id)
  return plans.some(
    (plan) =>
      planIds.has(plan.id) &&
      plan.is_active !== false &&
      ((plan.resource_ids || []).includes(resource.id) ||
        (plan.category_ids || []).some((id) => categoryIds.includes(id))),
  )
}

// دیدن منبع جدا از اجازه‌ی عملیات است: هر grant معتبر، restricted/confidential را قابل دیدن
// می‌کند، ولی فقط عملیات همان grant را باز می‌کند.
function canSee(resource, user) {
  if (resource.is_deleted) return false
  if (isFullStaff(user) || canManageResource(user, resource)) return true
  if (resource.status !== 'published') return false
  const policy = resource.access_policy
  if (policy === 'public') return true
  if (policy === 'registered' || policy === 'subscription') return Boolean(user)
  if (policy === 'restricted' || policy === 'confidential') {
    return Boolean(user) && hasAnyGrant(user, resource)
  }
  return false
}

// قرارداد ۲.۲: هر کس read یا download دارد پیش‌نمایش هم دارد؛ مجوز preview و سیاست subscription هم کافی است.
function allowsPreview(resource, user) {
  return (
    canManageResource(user, resource) ||
    allows(resource, user, 'read') ||
    allows(resource, user, 'download') ||
    hasGrant(user, resource, 'preview') ||
    (resource.access_policy === 'subscription' && Boolean(user))
  )
}

function allows(resource, user, operation) {
  if (!canSee(resource, user)) return false
  if (operation === 'preview') return allowsPreview(resource, user)
  if (canManageResource(user, resource) || isFullStaff(user)) return true
  if (hasGrant(user, resource, operation)) return true
  const policy = resource.access_policy
  if (policy === 'public') return true
  if (policy === 'registered') return Boolean(user)
  if (policy === 'subscription') return Boolean(user) && hasSubscription(resource, user)
  return false
}

function permissionsFor(resource, user) {
  return {
    preview: allows(resource, user, 'preview'),
    read: allows(resource, user, 'read'),
    download: allows(resource, user, 'download'),
  }
}

function statusFromPermissions({ read, download }) {
  if (read && download) return 'full'
  if (read || download) return 'partial'
  return 'none'
}

function accessStatus(resource, user) {
  return statusFromPermissions(permissionsFor(resource, user))
}

// برچسب‌های منبع، مرتب بر اساس نام (مثل ResponseSerializer بک‌اند)
function tagsFor(resource) {
  return [...new Set(resource.tag_ids || [])]
    .map((id) => tags.find((tag) => tag.id === id))
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.id - b.id)
    .map(({ id, name }) => ({ id, name }))
}

function toListItem(resource, user) {
  return {
    id: resource.id,
    title: resource.title,
    cover_image: resource.cover_image ?? null,
    authors: resource.authors,
    publication_year: resource.publication_year,
    calendar: resource.calendar,
    language: resource.language,
    categories: resource.categories,
    tags: tagsFor(resource),
    file_type: resource.file_type,
    status: resource.status,
    access_policy: resource.access_policy,
    access_status: accessStatus(resource, user),
  }
}

function toDetail(resource, user) {
  const permissions = permissionsFor(resource, user)
  const { file_type: _fileType, created_by: _creator, tag_ids: _tagIds, files, ...rest } = resource
  return {
    ...rest,
    cover_image: resource.cover_image ?? null,
    can_manage: canManageResource(user, resource),
    tags: tagsFor(resource),
    access_status: statusFromPermissions(permissions),
    permissions,
    files: (files || []).filter((file) => file.is_current !== false).map((file) => ({
      ...fileSummary(file),
      processing_status: file.processing_status,
      extraction_error: isStaff(user) ? file.extraction_error ?? '' : null,
      extracted_at: isStaff(user) ? file.extracted_at ?? null : null,
    })),
  }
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
  // category و tag می‌توانند تکرار شوند؛ رابطه «یا» است (قرارداد ۲.۱)
  const wantedCategories = [].concat(params.category ?? []).filter((id) => id !== '').map(String)
  const rawTagValues = [].concat(params.tag ?? []).filter((id) => id !== '' && id != null)
  const invalidTag = rawTagValues.find((id) => !/^\d+$/.test(String(id)))
  if (invalidTag !== undefined) {
    throw validationError({ tag: ['شناسهٔ هر برچسب باید عدد صحیح باشد.'] })
  }
  const wantedTags = rawTagValues.map(String)

  // قرارداد بخش ۷: همه کلمه‌ها باید در فراداده یا همه در متن باشند
  const containsAll = (haystack) => words.every((word) => haystack.includes(word))
  const matched = new Map()

  const filtered = resources.filter((r) => {
    if (!canSee(r, user)) return false
    const access = accessStatus(r, user)
    if (onlyAccessible && access === 'none') return false
    if (wantedCategories.length > 0 && !r.categories.some((c) => wantedCategories.includes(String(c.id)))) return false
    if (wantedTags.length > 0 && !(r.tag_ids || []).some((id) => wantedTags.includes(String(id)))) return false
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

export async function listPopularResources(params = {}) {
  await delay()

  const user = currentUser()
  const counts = new Map()
  for (const event of usageEvents) {
    if (!event.success || (event.kind !== 'read' && event.kind !== 'page_view')) continue
    const row = counts.get(event.resource_id) || { reads: 0, views: 0 }
    if (event.kind === 'read') row.reads += 1
    else row.views += 1
    counts.set(event.resource_id, row)
  }

  const ranked = resources
    .filter((resource) => canSee(resource, user))
    .map((resource) => ({ resource, ...(counts.get(resource.id) || { reads: 0, views: 0 }) }))
    .filter((row) => row.reads > 0 || row.views > 0)
    .sort(
      (left, right) =>
        right.reads - left.reads ||
        right.views - left.views ||
        String(left.resource.id).localeCompare(String(right.resource.id)),
    )
    .map((row) => row.resource)

  const page = paginate(ranked, params, '/resources/popular/')
  return {
    ...page,
    results: page.results.map((resource) => toListItem(resource, user)),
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
  requireManageable(user, resource)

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
  touchResource(resource)
  return toDetail(resource, user)
}

export async function archiveResource(id) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  const resource = findActiveResource(id)
  requireManageable(user, resource)

  if (resource.status !== 'published') {
    const message = 'فقط منبع منتشرشده را می‌شود بایگانی کرد.'
    throw apiError(400, {
      code: 'validation_error',
      message,
      errors: { non_field_errors: [message] },
    })
  }

  resource.status = 'archived'
  touchResource(resource)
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

// بخش ۳ قرارداد ۲.۱: حذف دائمی منبع حذف‌شده (فقط مدیر)
// confirm_title بعد از trim باید دقیقاً با عنوان یکی باشد؛ نتیجه: { id, removed_files, failed_files }
export async function permanentlyDeleteResource(id, confirmTitle) {
  await delay()
  const user = currentUser()
  if (!user) {
    throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  }
  if (!isAdmin(user)) {
    throw apiError(403, { code: 'forbidden', message: 'فقط مدیر سامانه اجازه حذف دائمی منبع را دارد.' })
  }

  const resource = resources.find((item) => item.id === id)
  if (!resource) {
    throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  }
  if (!resource.is_deleted) {
    throw apiError(409, {
      code: 'not_deleted',
      message: 'فقط منبع حذف‌شده را می‌شود دائمی حذف کرد.',
    })
  }
  const title = String(confirmTitle ?? '').trim()
  if (!title) {
    throw validationError({ confirm_title: [required] })
  }
  if (title !== String(resource.title ?? '').trim()) {
    throw validationError({ confirm_title: ['عنوان واردشده با عنوان منبع یکسان نیست.'] })
  }

  const removedFiles = (resource.files || []).length
  resources.splice(resources.indexOf(resource), 1)
  // مجوزها، رویدادهای استفاده و پیوند طرح‌ها هم پاک می‌شوند
  for (let index = grants.length - 1; index >= 0; index -= 1) {
    if (grants[index].resource_id === id) grants.splice(index, 1)
  }
  for (let index = usageEvents.length - 1; index >= 0; index -= 1) {
    if (usageEvents[index].resource_id === id) usageEvents.splice(index, 1)
  }
  for (const plan of plans) {
    if (Array.isArray(plan.resource_ids)) {
      plan.resource_ids = plan.resource_ids.filter((item) => item !== id)
    }
  }
  return { id, removed_files: removedFiles, failed_files: 0 }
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

// GET /tags/?search= ← آرایه‌ی ساده، مرتب بر اساس نام، حداکثر ۵۰ مورد (عمومی)
export async function listTags(params = {}) {
  await delay(150)
  const query = normalizeFa(params.search || '')
  return tags
    .filter((tag) => !query || normalizeFa(tag.name).includes(query))
    .sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.id - b.id)
    .slice(0, 50)
    .map(({ id, name }) => ({ id, name }))
}

// ───────── پیشنهاد عبارت (بخش ۷ قرارداد ۲.۱، عمومی) ─────────

const SUGGEST_WORD_SPLIT = /[\s\u00a0.,;:!?()[\]{}'"«»<>/\\|،؛؟\-–—_]+/
const SUGGEST_KEYWORD_SPLIT = /[،,;؛\n|]+/
const SUGGEST_TYPE_ORDER = { title: 0, author: 1, keyword: 2 }
const SUGGEST_LIMIT_DEFAULT = 5
const SUGGEST_LIMIT_MAX = 10
// mock لازم نیست pg_trgm واقعی را پیاده کند؛ چند غلط ثابت و قابل پیش‌بینی کافی است.
const SUGGEST_CORRECTION_MAP = {
  تاریح: 'تاریخ',
  معاسر: 'معاصر',
}

function suggestWordPairs(text) {
  const pairs = []
  for (const piece of String(text || '').split(SUGGEST_WORD_SPLIT)) {
    if (!piece) continue
    const norm = normalizeFa(piece)
    if (norm && /[\p{L}\p{N}]/u.test(norm)) pairs.push({ display: piece, norm })
  }
  return pairs
}

// GET /resources/suggest/?q=&limit= ← عمومی؛ عبارت واردشده هرگز تغییر نمی‌کند.
export async function suggestResources(params = {}) {
  await delay(150)
  const query = String(params.q ?? '').trim()
  const errors = {}
  let pairs = []
  if (query.length < 2 || query.length > 100) {
    errors.q = ['عبارت باید بین 2 و 100 نویسه باشد.']
  } else {
    pairs = suggestWordPairs(query)
    if (!pairs.length) errors.q = ['عبارت باید حداقل یک کلمه‌ی معتبر داشته باشد.']
  }

  let limit = SUGGEST_LIMIT_DEFAULT
  const rawLimit = String(params.limit ?? '').trim()
  if (rawLimit) {
    if (/^[0-9]+$/.test(rawLimit) && Number(rawLimit) >= 1) limit = Math.min(Number(rawLimit), SUGGEST_LIMIT_MAX)
    else errors.limit = ['مقدار limit باید عدد صحیح مثبت باشد.']
  }
  if (Object.keys(errors).length) throw validationError(errors)

  // فقط منابعی که همین کاربر می‌تواند ببیند (همان قاعده‌ی canSee)
  const user = currentUser()
  const seen = new Set()
  const entities = []
  const addEntity = (text, type) => {
    const clean = String(text || '').trim()
    const entityPairs = suggestWordPairs(clean)
    if (!entityPairs.length) return
    const key = `${type}:${entityPairs.map((pair) => pair.norm).join(' ')}`
    if (seen.has(key)) return
    seen.add(key)
    entities.push({ text: clean, type, pairs: entityPairs })
  }
  for (const resource of resources) {
    if (!canSee(resource, user)) continue
    addEntity(resource.title, 'title')
    for (const author of resource.authors || []) addEntity(author.name, 'author')
    for (const keyword of String(resource.keywords || '').split(SUGGEST_KEYWORD_SPLIT)) addEntity(keyword, 'keyword')
  }

  const norms = pairs.map((pair) => pair.norm)
  const lastNorm = norms[norms.length - 1]
  const related = entities
    .filter((entity) => entity.pairs.some((pair) => pair.norm.startsWith(lastNorm)))
    .map((entity) => ({
      entity,
      matchesAll: norms.every((norm) => entity.pairs.some((pair) => pair.norm.startsWith(norm))),
    }))
    .sort(
      (a, b) =>
        Number(b.matchesAll) - Number(a.matchesAll) ||
        SUGGEST_TYPE_ORDER[a.entity.type] - SUGGEST_TYPE_ORDER[b.entity.type] ||
        a.entity.text.length - b.entity.text.length ||
        a.entity.text.localeCompare(b.entity.text, 'fa'),
    )
    .slice(0, limit)
    .map(({ entity }) => ({ text: entity.text, type: entity.type }))

  const vocab = new Map()
  for (const entity of entities) {
    for (const pair of entity.pairs) {
      const existing = vocab.get(pair.norm)
      if (!existing) vocab.set(pair.norm, { display: pair.display, sources: new Set([entity.type]) })
      else {
        if (pair.display < existing.display) existing.display = pair.display
        existing.sources.add(entity.type)
      }
    }
  }
  const vocabWords = [...vocab.keys()]
  const unmatched = pairs.filter((pair) => !vocabWords.some((word) => word.startsWith(pair.norm)))
  let corrections = []
  if (unmatched.length > 0 && unmatched.length <= 3) {
    const replacements = new Map(unmatched.map((pair) => [pair, SUGGEST_CORRECTION_MAP[pair.norm]]))
    const resolved = unmatched.every((pair) => {
      const replacement = replacements.get(pair)
      return replacement && vocab.has(replacement)
    })
    if (resolved) {
      const text = pairs
        .map((pair) => (replacements.has(pair) ? vocab.get(replacements.get(pair)).display : pair.display))
        .join(' ')
      const firstSources = vocab.get(replacements.get(unmatched[0])).sources
      const source = [...firstSources].sort((a, b) => SUGGEST_TYPE_ORDER[a] - SUGGEST_TYPE_ORDER[b])[0]
      corrections = [{ text, source }]
    }
  }

  return { query, corrections, related }
}


const similarityFields = [
  ['title', /[\s\p{P}]/gu, 500, 'منبعی با عنوان مشابه وجود دارد.'],
  ['isbn', /[\s-]/g, 20, 'منبعی با شابک مشابه وجود دارد.'],
]

function normalizeResourceText(value) {
  return normalizeFa(String(value ?? '').normalize('NFKC')
    .replace(/[أإ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ة/g, 'ه')
    .replace(/[\p{Mn}ـ\u200c\u200d]/gu, ''))
}

function similarResources(params, exclude, user) {
  const candidates = resources
    .filter((resource) => !resource.is_deleted && resource.id !== exclude && canSee(resource, user))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || byId(a, b))
  return Object.fromEntries(similarityFields.map(([field, ignored]) => {
    const key = normalizeResourceText(params[field]).replace(ignored, '')
    const matches = key ? candidates.filter((resource) => normalizeResourceText(resource[field]).replace(ignored, '') === key) : []
    return [`${field}_matches`, matches.slice(0, 5).map(({ id, title, status }) => ({ id, title, status }))]
  }))
}

function resourceWriteResponse(resource, user) {
  const matches = similarResources(resource, resource.id, user)
  const warnings = similarityFields.flatMap(([field, , , message]) => {
    const resource_ids = matches[`${field}_matches`].map(({ id }) => id)
    return resource_ids.length ? [{ code: `similar_${field}`, message, resource_ids }] : []
  })
  return { ...toDetail(resource, user), warnings }
}

export async function listSimilarResources({ title = '', isbn = '', exclude } = {}) {
  await delay()
  requireStaff(currentUser())
  const params = { title: String(title).trim(), isbn: String(isbn).trim() }
  const errors = {}
  for (const [field, , limit] of similarityFields) {
    if (params[field].length > limit) errors[field] = [`حداکثر ${limit} نویسه وارد کنید.`]
  }
  if (exclude !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(exclude)) {
    errors.exclude = ['شناسه نامعتبر است.']
  }
  if (Object.keys(errors).length) throw validationError(errors)
  if (!params.title && !params.isbn) {
    throw validationError({ non_field_errors: ['عنوان یا شابک را وارد کنید.'] })
  }
  return similarResources(params, exclude?.toLowerCase(), currentUser())
}

function touchResource(resource) {
  resource.updated_at = new Date(Math.max(Date.now(), Date.parse(resource.updated_at) + 1)).toISOString()
}

function validateCategoryIds(categoryIds) {
  const ids = (categoryIds || []).map(Number)
  if (ids.some((id) => !categories.some((item) => item.id === id))) {
    throw validationError({ category_ids: ['برخی از شناسه‌های دسته انتخاب‌شده وجود ندارند.'] })
  }
  return ids
}

function validateTagIds(value) {
  if (value === undefined) return []
  const ids = Array.isArray(value) ? value : [value]
  const valid = ids.every((id) => tags.some((tag) => String(tag.id) === String(id)))
  if (!valid) throw validationError({ tag_ids: ['شناسهٔ برچسب نامعتبر است.'] })
  return [...new Set(ids.map(Number))]
}

export async function createResource(payload = {}) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  if (!String(payload.title || '').trim()) {
    throw apiError(400, { code: 'validation_error', message: 'ورودی نامعتبر است.', errors: { title: ['عنوان الزامی است.'] } })
  }
  const categoryIds = validateCategoryIds(payload.category_ids)
  if (isRestrictedLibrarian(user)) {
    const scopeIds = scopeCategoryIds(user)
    if (!categoryIds.every((id) => scopeIds.has(id))) {
      throw validationError({ category_ids: ['دسته‌های انتخاب‌شده خارج از محدوده‌ی مجاز شما هستند.'] })
    }
  }
  const tagIds = validateTagIds(payload.tag_ids)
  const resource = {
    id: crypto.randomUUID(),
    title: payload.title.trim(),
    authors: (payload.author_ids || []).map((id) => authors.find((item) => item.id === id)).filter(Boolean),
    publisher: payload.publisher || '',
    publication_year: payload.publication_year || null,
    calendar: payload.calendar || '',
    language: payload.language || 'fa',
    categories: categoryIds.map((id) => categories.find((item) => item.id === id)).filter(Boolean).map((item) => ({ id: item.id, name: item.name })),
    tag_ids: tagIds,
    keywords: payload.keywords || '', description: payload.description || '', isbn: payload.isbn || '',
    status: 'draft', access_policy: payload.access_policy || 'public', files: [], file_type: null,
    created_by: { id: user.id, username: user.username },
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }
  resources.unshift(resource)
  return resourceWriteResponse(resource, user)
}

export async function updateResource(id, payload = {}) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  const resource = findActiveResource(id)
  requireManageable(user, resource)
  const timestamp = payload.updated_at
  const version = typeof timestamp === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(timestamp)
    ? Date.parse(timestamp) : NaN
  if (timestamp === undefined) throw validationError({ updated_at: [required] })
  if (!Number.isFinite(version)) throw validationError({ updated_at: ['تاریخ و زمان نامعتبر است.'] })
  if (version !== Date.parse(resource.updated_at)) {
    throw apiError(409, {
      code: 'edit_conflict',
      message: 'این منبع بعد از باز کردن فرم تغییر کرده است.',
      current_updated_at: resource.updated_at,
    })
  }
  if (payload.title !== undefined && !String(payload.title || '').trim()) {
    throw validationError({ title: ['عنوان الزامی است.'] })
  }
  const nextTagIds = payload.tag_ids !== undefined ? validateTagIds(payload.tag_ids) : null
  if (payload.title !== undefined) resource.title = payload.title.trim()
  if (payload.publisher !== undefined) resource.publisher = payload.publisher
  if (payload.author_ids !== undefined) resource.authors = payload.author_ids.map((authorId) => authors.find((item) => item.id === authorId)).filter(Boolean)
  if (payload.category_ids !== undefined) {
    const categoryIds = validateCategoryIds(payload.category_ids)
    if (isRestrictedLibrarian(user)) {
      const scopeIds = scopeCategoryIds(user)
      const originalIds = new Set((resource.categories || []).map((category) => category.id))
      // دسته‌ی بیرون از محدوده که از قبل روی منبع بوده می‌ماند؛ فقط افزودن دسته‌ی تازه بیرون از محدوده ممنوع است.
      const allowed = new Set([...scopeIds, ...originalIds])
      if (!categoryIds.every((categoryId) => allowed.has(categoryId))) {
        throw validationError({ category_ids: ['دسته‌های انتخاب‌شده خارج از محدوده‌ی مجاز شما هستند.'] })
      }
      const creatorId = resource.created_by?.id ?? resource.created_by_id
      const stillManageable = creatorId === user.id || categoryIds.some((categoryId) => scopeIds.has(categoryId))
      if (!stillManageable) {
        throw validationError({ category_ids: ['منبع پس از ویرایش باید در محدوده‌ی مجاز شما بماند.'] })
      }
    }
    resource.categories = categoryIds
      .map((categoryId) => categories.find((item) => item.id === categoryId))
      .filter(Boolean)
      .map((item) => ({ id: item.id, name: item.name }))
  }
  if (nextTagIds !== null) resource.tag_ids = nextTagIds
  for (const key of ['publication_year', 'calendar', 'language', 'description', 'keywords', 'isbn', 'access_policy']) {
    if (payload[key] !== undefined) resource[key] = payload[key]
  }
  touchResource(resource)
  return resourceWriteResponse(resource, user)
}
const resourceCovers = new Map()

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function demoCoverBlob(resource) {
  const palettes = [
    ['#3d2d78', '#f4e7c5'],
    ['#1f4f78', '#e7f3ff'],
    ['#1f5a45', '#e7f7ef'],
    ['#7a3d2c', '#ffe8dc'],
    ['#6a2f5c', '#fde7f4'],
    ['#6a5424', '#fff4d6'],
  ]
  let hash = 0
  for (const char of resource.title) hash = (hash * 31 + char.codePointAt(0)) >>> 0
  const [background, ink] = palettes[hash % palettes.length]
  const title = escapeXml(resource.title)
  const author = escapeXml(resource.authors?.[0]?.name || 'نویسنده نامشخص')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
    <rect width="600" height="900" fill="${background}"/>
    <rect x="28" y="0" width="22" height="900" fill="rgb(0 0 0 / 22%)"/>
    <rect x="64" y="48" width="488" height="804" fill="none" stroke="${ink}" stroke-width="3"/>
    <text x="300" y="430" text-anchor="middle" fill="${ink}" font-size="42" font-family="Noto Naskh Arabic, Vazirmatn, sans-serif" direction="rtl">${title}</text>
    <text x="300" y="500" text-anchor="middle" fill="${ink}" font-size="26" font-family="Noto Naskh Arabic, Vazirmatn, sans-serif" direction="rtl">${author}</text>
  </svg>`
  return new Blob([svg], { type: 'image/svg+xml' })
}

export async function getResourceCover(id) {
  await delay(100)
  const resource = findActiveResource(id)
  if (!canSee(resource, currentUser())) {
    throw apiError(404, { code: 'not_found', message: 'تصویر جلد پیدا نشد.' })
  }
  if (resourceCovers.has(id)) return resourceCovers.get(id)
  if (resource.cover_image) return demoCoverBlob(resource)
  throw apiError(404, { code: 'not_found', message: 'تصویر جلد پیدا نشد.' })
}

export async function uploadResourceCover(id, file) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  const resource = findActiveResource(id)
  requireManageable(user, resource)
  if (!file?.size || !/\.(?:jpe?g|png|webp)$/i.test(file.name)) {
    throw validationError({ cover: ['تصویر جلد باید JPG، PNG یا WebP باشد.'] })
  }
  if (file.size > 5 * 1024 * 1024) {
    throw apiError(413, { code: 'file_too_large', message: 'حجم تصویر جلد باید حداکثر ۵ مگابایت باشد.' })
  }
  touchResource(resource)
  resourceCovers.set(id, file)
  resource.cover_image = `/api/resources/${id}/cover/?v=${encodeURIComponent(resource.updated_at)}`
  return { cover_image: resource.cover_image, updated_at: resource.updated_at }
}

let nextFileVersionId = resources.length + 1

export async function uploadResourceFile(id, file) {
  await delay()
  const user = currentUser()
  if (!isStaff(user)) throw apiError(403, { code: 'forbidden', message: 'اجازه بارگذاری فایل ندارید.' })
  const resource = resources.find((item) => item.id === id)
  if (!resource) throw apiError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  requireManageable(user, resource)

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
  const previous = resource.files?.find((item) => item.file_type === type)
  const versionId = nextFileVersionId++
  const uploaded = {
    id: previous?.id ?? versionId,
    version_id: versionId,
    uploaded_at: new Date().toISOString(),
    extraction_status: 'pending',
    extraction_error: '',
    extracted_at: null,
    original_name: name,
    file_type: type,
    size: file?.size ?? 0,
    processing_status: 'ready',
    is_current: true,
  }
  resource.files = [...(resource.files || []).filter((item) => item.file_type !== type), uploaded]
  resource.file_type = type
  touchResource(resource)
  return { id: uploaded.id, original_name: name, file_type: type, size: uploaded.size, processing_status: 'ready' }
}

const EXTRACTION_STALE_MS = 30 * 60 * 1000

// مثل بک‌اند: processing بدون زمان شروع یا کهنه‌تر از ۳۰ دقیقه کهنه است و دوباره در صف می‌رود.
function isStaleExtraction(file, now = Date.now()) {
  const started = Date.parse(file.extraction_started_at ?? '')
  return !Number.isFinite(started) || started < now - EXTRACTION_STALE_MS
}

// POST /resources/{id}/files/{file_id}/extract/ ← 202؛ در حال پردازش تازه ← 409
export async function requestExtraction(resourceId, fileId) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  const resource = findActiveResource(resourceId)
  requireManageable(user, resource)
  const file = (resource.files || []).find(
    (item) => String(item.id) === String(fileId) && item.is_current !== false,
  )
  if (!file) {
    throw apiError(404, { code: 'not_found', message: 'فایل پیدا نشد.' })
  }
  if ((file.extraction_status ?? 'pending') === 'processing' && !isStaleExtraction(file)) {
    throw apiError(409, {
      code: 'already_processing',
      message: 'این فایل همین حالا در حال پردازش است.',
    })
  }
  file.extraction_status = 'pending'
  file.extraction_error = ''
  file.extraction_started_at = null
  file.extracted_at = null
  return { id: file.id, extraction_status: 'pending' }
}

// ───────── دریافت فایل (قرارداد ۲.۱ بخش ۲) ─────────

// توکن نامعتبر حتی برای منبع عمومی 401 است؛ نبودن توکن یعنی مهمان.
async function resourceFileBlob(id, params, operation) {
  await delay()
  const token = getAccessToken() || ''
  const user = currentUser()
  if (token && !user) {
    throw blobError(401, { code: 'unauthorized', message: 'نشست شما منقضی شده است. دوباره وارد شوید.' })
  }

  const resource = resources.find((item) => item.id === id)
  if (!resource || !canSee(resource, user)) {
    throw blobError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  }
  if (!allows(resource, user, operation)) {
    throw blobError(403, {
      code: 'forbidden',
      message: 'شما مجوز این عملیات را ندارید.',
    })
  }

  const currentFiles = (resource.files || []).filter((file) => file.is_current !== false)
  const rawFile = params?.file
  let file
  if (rawFile !== undefined && rawFile !== null) {
    if (!/^\d+$/.test(String(rawFile))) {
      throw blobError(400, {
        code: 'validation_error',
        message: 'ورودی نامعتبر است.',
        errors: { file: ['شناسهٔ فایل باید عدد صحیح باشد.'] },
      })
    }
    file = currentFiles.find((item) => String(item.id) === String(rawFile))
  } else {
    file = [...currentFiles].sort((a, b) => a.id - b.id)[0]
  }
  if (!file) {
    throw blobError(404, { code: 'not_found', message: 'منبع پیدا نشد.' })
  }

  return file.file_type === 'epub' ? buildEpubBlob() : buildPdfBlob()
}

export const readResourceFile = (id, params) => resourceFileBlob(id, params, 'read')
export const downloadResourceFile = (id, params) => resourceFileBlob(id, params, 'download')

// فایل نمونه‌ی PDF فقط یک صفحه دارد؛ EPUB مثل سرور هدر صفحه ندارد.
export async function previewResourceFile(id, params) {
  const blob = await resourceFileBlob(id, params, 'preview')
  const pages = blob.type === 'application/pdf' ? 1 : null
  return { blob, pages, totalPages: pages }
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
  const scope = isLibrarian(user) ? scopeRecord(user) : null
  const scopeCategories = scope
    ? scope.category_ids
        .map((id) => categories.find((category) => category.id === id))
        .filter(Boolean)
        .map((category) => ({ id: category.id, name: category.name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.id - b.id)
    : []
  const mine = subscriptions
    .filter((item) => item.user_id === user.id)
    .map((item) => ({
      id: item.id,
      plan: planOf(item),
      status: item.status === 'cancelled' || new Date(item.end_date) <= new Date() ? (item.status === 'cancelled' ? 'cancelled' : 'expired') : 'active',
      start_date: item.start_date,
      end_date: item.end_date,
    }))
    .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))
    .slice(0, 10)

  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    subscriptions: mine,
    scope_restricted: Boolean(scope),
    scope_categories: scopeCategories,
    display_name: user.display_name || '',
    has_avatar: Boolean(user.avatarBlob),
  }
}

function scopeResponse(user) {
  const scope = scopeRecord(user)
  if (!scope) return { restricted: false, categories: [] }
  const rows = scope.category_ids
    .map((id) => categories.find((category) => category.id === id))
    .filter(Boolean)
    .map((category) => ({ id: category.id, name: category.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.id - b.id)
  return { restricted: true, categories: rows }
}

function findScopeTarget(id) {
  const user = users.find((item) => String(item.id) === String(id))
  if (!user) throw apiError(404, { code: 'not_found', message: 'کاربر پیدا نشد.' })
  if (!isLibrarian(user)) {
    throw validationError({
      non_field_errors: ['محدوده‌ی کتابدار فقط برای کاربر با نقش کتابدار تعریف می‌شود.'],
    })
  }
  return user
}

// GET /users/{id}/scope/ ← ۲۰۰؛ فقط مدیر و فقط برای کتابدار
export async function getUserScope(id) {
  await delay()
  requireAdmin(currentUser())
  return scopeResponse(findScopeTarget(id))
}

// PUT /users/{id}/scope/ ← ۲۰۰ با { restricted, category_ids }
export async function updateUserScope(id, payload = {}) {
  await delay()
  requireAdmin(currentUser())
  const user = findScopeTarget(id)
  const errors = {}
  if (payload.restricted !== true && payload.restricted !== false) {
    errors.restricted = ['مقدار restricted باید true یا false باشد.']
  }
  const rawIds = payload.category_ids === undefined ? [] : payload.category_ids
  if (!Array.isArray(rawIds) || rawIds.some((value) => !Number.isInteger(Number(value)))) {
    errors.category_ids = ['شناسه‌ی هر دسته باید عدد صحیح باشد.']
  }
  if (Object.keys(errors).length) throw validationError(errors)

  const restricted = payload.restricted
  const categoryIds = restricted ? [...new Set(rawIds.map(Number))].sort((a, b) => a - b) : []
  if (restricted && categoryIds.some((categoryId) => !categories.some((category) => category.id === categoryId))) {
    throw validationError({ category_ids: ['برخی از شناسه‌های دسته انتخاب‌شده وجود ندارند.'] })
  }

  const index = librarianScopes.findIndex((item) => item.user_id === user.id)
  if (!restricted) {
    if (index !== -1) librarianScopes.splice(index, 1)
  } else if (index === -1) {
    librarianScopes.push({ user_id: user.id, category_ids: categoryIds })
  } else {
    librarianScopes[index].category_ids = categoryIds
  }
  return scopeResponse(user)
}


// ───────── کاربران و مجوز اختصاصی (بخش‌های ۲ و ۳ قرارداد ۲.۰) ─────────

function requireAdmin(user) {
  if (!user) {
    throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  }
  if (user.role !== 'admin') {
    throw apiError(403, { code: 'forbidden', message: 'این بخش فقط برای مدیر سامانه است.' })
  }
}

// قالب صفحه‌بندی پنل‌ها، مطابق «قواعد عمومی» قرارداد ۲.۰
function paginate(items, params, path) {
  const page = Math.max(1, Number(params.page) || 1)
  const pageSize = Math.min(50, Math.max(1, Number(params.page_size) || 10))
  const totalPages = Math.ceil(items.length / pageSize)
  if (page > 1 && page > totalPages) {
    throw apiError(404, { code: 'not_found', message: 'صفحه نامعتبر است.' })
  }
  const link = (target) => {
    const qs = new URLSearchParams()
    for (const [key, value] of Object.entries({ ...params, page: target, page_size: pageSize })) {
      if (value !== undefined && value !== '' && value !== null) qs.append(key, value)
    }
    return `/api${path}?${qs.toString()}`
  }
  const start = (page - 1) * pageSize
  return {
    count: items.length,
    page,
    page_size: pageSize,
    total_pages: totalPages,
    next: page < totalPages ? link(page + 1) : null,
    previous: page > 1 ? link(page - 1) : null,
    results: items.slice(start, start + pageSize),
  }
}

const extractionStatuses = ['pending', 'processing', 'done', 'failed', 'no_text']

function fileSummary(file) {
  return {
    id: file.id,
    original_name: file.original_name,
    file_type: file.file_type,
    size: file.size,
    extraction_status: file.extraction_status ?? 'pending',
  }
}

function panelResourceRow(resource, files) {
  const { id, title, authors, status, access_policy, created_by = null, created_at, updated_at } = resource
  const newestFirst = [...files].sort((a, b) =>
    Date.parse(b.uploaded_at) - Date.parse(a.uploaded_at) || b.version_id - a.version_id,
  )
  return {
    id, title, authors, status, access_policy, created_by, created_at, updated_at,
    can_manage: true,
    file_type: newestFirst[0]?.file_type ?? null,
    files: newestFirst.sort((a, b) => a.id - b.id).map((file) => ({
      ...fileSummary(file),
      extraction_error: file.extraction_error ?? '',
      extracted_at: file.extracted_at ?? null,
    })),
  }
}

export async function listPanelResources(params = {}) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  if (params.deleted !== undefined && params.deleted !== null && params.deleted !== '' &&
      !['true', 'false'].includes(String(params.deleted))) {
    throw validationError({ deleted: ['مقدار deleted باید true یا false باشد.'] })
  }
  const onlyDeleted = String(params.deleted) === 'true'
  if (onlyDeleted) requireAdmin(user)
  const { status, access_policy, file_type, extraction } = params
  const rawTagValues = [].concat(params.tag ?? []).filter((id) => id !== '' && id != null)
  if (rawTagValues.some((id) => !/^\d+$/.test(String(id)))) {
    throw validationError({ tag: ['شناسهٔ هر برچسب باید عدد صحیح باشد.'] })
  }
  const wantedTags = rawTagValues.map(String)
  const allowed = {
    status: ['draft', 'published', 'archived'],
    access_policy: ['public', 'registered', 'subscription', 'restricted', 'confidential'],
    file_type: ['pdf', 'epub'],
    extraction: [...extractionStatuses, 'no_file'],
  }
  const errors = {}
  for (const [field, choices] of Object.entries(allowed)) {
    if (params[field] && !choices.includes(params[field])) errors[field] = ['مقدار فیلتر نامعتبر است.']
  }
  const search = String(params.search ?? '').trim()
  const words = normalizeResourceText(search).match(/[\p{L}\p{N}_]+/gu) || []
  if (search && (search.length < 2 || search.length > 100)) {
    errors.search = ['عبارت جست‌وجو باید بین 2 و 100 نویسه باشد.']
  } else if (search && !words.length) {
    errors.search = ['عبارت جست‌وجو باید حداقل یک کلمه معتبر داشته باشد.']
  }
  if (Object.keys(errors).length) throw validationError(errors)

  const matches = []
  for (const resource of resources) {
    if (onlyDeleted) {
      if (!resource.is_deleted) continue
    } else {
      if (!canManageResource(user, resource)) continue
      if (resource.is_deleted) continue
    }
    if ((status && resource.status !== status) ||
        (access_policy && resource.access_policy !== access_policy)) continue
    if (wantedTags.length > 0 && !(resource.tag_ids || []).some((id) => wantedTags.includes(String(id)))) continue
    const files = (resource.files || []).filter((file) => file.is_current !== false)
    if (extraction === 'no_file') {
      if (file_type || files.length) continue
    } else if ((file_type || extraction) && !files.some((file) =>
      (!file_type || file.file_type === file_type) &&
      (!extraction || (file.extraction_status ?? 'pending') === extraction)
    )) continue
    if (words.length) {
      const text = normalizeResourceText([resource.title, ...resource.authors.map(({ name }) => name)].join(' '))
      const tokens = text.match(/[\p{L}\p{N}_]+/gu) || []
      if (!words.every((word) => tokens.some((token) => token.startsWith(word)))) continue
    }
    const row = panelResourceRow(resource, files)
    if (onlyDeleted) row.deleted_at = resource.deleted_at ?? null
    matches.push(row)
  }
  matches.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || byId(a, b))
  const page = paginate(matches, params, '/panel/resources/')
  return { ...page, total_pages: Math.max(1, page.total_pages) }
}

const toUser = (user) => ({
  id: user.id,
  username: user.username,
  email: user.email,
  role: user.role,
  is_active: user.is_active !== false,
  date_joined: user.date_joined ?? null,
  last_login: user.last_login ?? null,
  scope_restricted: isLibrarian(user) ? Boolean(scopeRecord(user)) : null,
})

// نقش‌هایی که از مسیر /users/ قابل دادن هستند؛ ارتقا به مدیر از این مسیر ممکن نیست
const USER_ROLES = ['librarian', 'user']

// پیام‌های validate_password جنگو با LANGUAGE_CODE='en-us'، عیناً همان متن سرور
const PASSWORD_MIN_LENGTH = 8
const PASSWORD_TOO_SHORT =
  'This password is too short. It must contain at least 8 characters.'
const PASSWORD_TOO_COMMON = 'This password is too common.'
const PASSWORD_NUMERIC = 'This password is entirely numeric.'

// همان قاعده‌ی سرور: حداقل طول، رمز رایج و رمز تمام‌عددی. همه‌ی پیام‌ها با هم برمی‌گردند.
function passwordProblems(password) {
  const problems = []
  if (password.length < PASSWORD_MIN_LENGTH) problems.push(PASSWORD_TOO_SHORT)
  if (COMMON_PASSWORDS.has(password.toLowerCase())) problems.push(PASSWORD_TOO_COMMON)
  if (/^\d+$/.test(password)) problems.push(PASSWORD_NUMERIC)
  return problems
}

// نقش‌های مجاز فیلتر، مثل بک‌اند (بخش ۳)
const FILTER_ROLES = ['admin', 'librarian', 'user']

// مدیر ارشد در فیلتر admin هم می‌آید و از librarian/user بیرون می‌ماند
export async function listUsers(params = {}) {
  await delay()
  requireAdmin(currentUser())

  if (params.role && !FILTER_ROLES.includes(params.role)) {
    throw validationError({ role: ['نقش باید admin، librarian یا user باشد.'] })
  }

  const rawActive = params.is_active
  const hasActive = rawActive !== undefined && rawActive !== null && rawActive !== ''
  if (hasActive && !['true', 'false'].includes(String(rawActive))) {
    throw validationError({ is_active: ['مقدار is_active باید true یا false باشد.'] })
  }

  const query = normalizeFa(params.search || '')
  const filtered = users.filter((user) => {
    if (query && !normalizeFa(user.username).includes(query) && !normalizeFa(user.email || '').includes(query)) return false
    if (params.role === 'admin') {
      if (user.role !== 'admin' && !user.is_superuser) return false
    } else if (params.role) {
      if (user.role !== params.role || user.is_superuser) return false
    }
    if (hasActive && String(user.is_active !== false) !== String(rawActive)) return false
    return true
  })
  // مثل بک‌اند: -date_joined و بعد -id (تازه‌ترین اول)
  filtered.sort(
    (a, b) => String(b.date_joined || '').localeCompare(String(a.date_joined || '')) || b.id - a.id,
  )
  return paginate(filtered.map(toUser), params, '/users/')
}

// POST /users/ ← ۲۰۱. مدیر از این مسیر ساخته نمی‌شود.
export async function createUser(payload = {}) {
  await delay()
  requireAdmin(currentUser())

  const username = String(payload.username ?? '').trim()
  const email = String(payload.email ?? '').trim()
  const password = String(payload.password ?? '')
  const role = payload.role ?? 'user'
  const errors = {}

  // هم‌قاعده با username در بک‌اند: حداقل ۳ و حداکثر ۱۵۰ نویسه و UnicodeUsernameValidator
  if (!username) errors.username = [required]
  else if (username.length < 3) errors.username = ['نام کاربری باید حداقل ۳ نویسه باشد.']
  else if (username.length > 150) errors.username = ['نام کاربری حداکثر ۱۵۰ نویسه است.']
  else if (!/^[\p{L}\p{N}_.@+-]+$/u.test(username)) {
    errors.username = ['نام کاربری فقط می‌تواند شامل حروف، ارقام و @ . + - _ باشد.']
  } else if (users.some((user) => user.username === username)) {
    errors.username = ['این نام کاربری قبلاً ثبت شده است.']
  }

  if (!email) errors.email = [required]
  else if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = ['ایمیل معتبر وارد کنید.']
  // یکتایی ایمیل به حروف بزرگ و کوچک حساس نیست (iexact)
  else if (users.some((user) => String(user.email || '').toLowerCase() === email.toLowerCase())) {
    errors.email = ['این ایمیل قبلاً ثبت شده است.']
  }

  if (!password) errors.password = [required]
  else if (passwordProblems(password).length) errors.password = passwordProblems(password)

  if (!USER_ROLES.includes(role)) {
    errors.role = ['نقش باید librarian یا user باشد؛ ساخت یا ارتقا به مدیر از این مسیر ممکن نیست.']
  }

  if (Object.keys(errors).length) throw validationError(errors)

  const user = {
    id: users.reduce((max, item) => Math.max(max, item.id), 0) + 1,
    username,
    email,
    password,
    role,
    is_active: true,
    date_joined: new Date().toISOString(),
    last_login: null,
  }
  users.push(user)
  return toUser(user)
}

// PATCH /users/{id}/ ← ۲۰۰. فقط role و is_active تغییرپذیرند.
export async function updateUser(id, payload = {}) {
  await delay()
  const admin = currentUser()
  requireAdmin(admin)

  const user = users.find((item) => String(item.id) === String(id))
  if (!user) {
    throw apiError(404, { code: 'not_found', message: 'کاربر پیدا نشد.' })
  }

  if (payload.role === undefined && payload.is_active === undefined) {
    throw validationError({ non_field_errors: ['حداقل یکی از role یا is_active باید ارسال شود.'] })
  }

  // تغییر حساب خود مدیر از این مسیر ممنوع است
  if (String(user.id) === String(admin.id)) {
    throw validationError({
      non_field_errors: ['مدیر نمی‌تواند نقش یا وضعیت حساب خودش را تغییر دهد.'],
    })
  }

  // حساب superuser با نقش admin دیده می‌شود ولی اینجا تغییرپذیر نیست
  if (user.is_superuser) {
    throw validationError({ non_field_errors: ['حساب مدیر ارشد از این مسیر قابل تغییر نیست.'] })
  }

  if (payload.role !== undefined && !USER_ROLES.includes(payload.role)) {
    throw validationError({
      role: ['نقش باید librarian یا user باشد؛ ساخت یا ارتقا به مدیر از این مسیر ممکن نیست.'],
    })
  }

  // is_active از فرم رشته می‌آید؛ DRF '»false«' را false می‌گیرد و مقدار دیگر را ۴۰۰ می‌دهد
  let nextActive
  if (payload.is_active !== undefined) {
    if (payload.is_active === true || payload.is_active === 'true') nextActive = true
    else if (payload.is_active === false || payload.is_active === 'false') nextActive = false
    else {
      throw validationError({ is_active: ['مقدار is_active باید true یا false باشد.'] })
    }
  }

  const roleChanges = payload.role !== undefined && payload.role !== user.role
  const deactivates = nextActive === false && user.is_active !== false
  // مدیر ارشد هم در شمارش مدیران فعال می‌آید، مثل active_admin_count بک‌اند
  const otherActiveAdmins = users.filter(
    (item) =>
      (item.role === 'admin' || item.is_superuser) &&
      item.is_active !== false &&
      item.id !== user.id,
  )

  // تغییر نقش یا غیرفعال‌کردن آخرین مدیر فعال ← ۴۰۹ last_admin، با پیام بک‌اند
  const lastAdmin =
    otherActiveAdmins.length === 0 && (user.role === 'admin' || user.is_superuser)
  if (lastAdmin && (roleChanges || deactivates)) {
    throw apiError(409, {
      code: 'last_admin',
      message: 'آخرین مدیر فعال را نمی‌شود تنزل داد یا غیرفعال کرد.',
    })
  }

  if (payload.role !== undefined) user.role = payload.role
  if (nextActive !== undefined) user.is_active = nextActive
  if (user.role !== 'librarian') {
    const scopeIndex = librarianScopes.findIndex((item) => item.user_id === user.id)
    if (scopeIndex !== -1) librarianScopes.splice(scopeIndex, 1)
  }
  return toUser(user)
}

// وضعیت مؤثر مجوز، با همان ترتیب بک‌اند: revoked، expired، scheduled، active
function grantState(grant) {
  const now = new Date()
  if (grant.revoked_at) return 'revoked'
  if (grant.valid_until && new Date(grant.valid_until) <= now) return 'expired'
  if (grant.valid_from && new Date(grant.valid_from) > now) return 'scheduled'
  return 'active'
}

function granteeOf(grant) {
  const user = users.find((item) => item.id === grant.user_id)
  if (user) return { type: 'user', id: user.id, name: user.username }
  const group = groups.find((item) => item.id === grant.group_id)
  return { type: 'group', id: group?.id ?? grant.group_id ?? null, name: group?.name ?? '' }
}

function targetOf(grant) {
  const resource = resources.find((item) => item.id === grant.resource_id)
  if (resource) return { type: 'resource', id: resource.id, name: resource.title }
  const category = categories.find((item) => item.id === grant.category_id)
  return { type: 'category', id: category?.id ?? grant.category_id ?? null, name: category?.name ?? '' }
}

// شکل پاسخ عین قرارداد: grantee و target آبجکت خوانا هستند، شناسه‌ها تخت می‌مانند.
function toGrant(grant) {
  const actor = users.find((item) => item.id === grant.granted_by)
  return {
    id: grant.id,
    grantee: granteeOf(grant),
    target: targetOf(grant),
    operation: grant.operation,
    valid_from: grant.valid_from,
    valid_until: grant.valid_until,
    revoked_at: grant.revoked_at,
    state: grantState(grant),
    granted_by: actor ? { id: actor.id, username: actor.username } : null,
    created_at: grant.created_at,
  }
}

const GRANT_OPERATIONS = ['view_info', 'preview', 'read', 'download']
const GRANT_STATE_VALUES = ['active', 'scheduled', 'expired', 'revoked']

// لغونشده = revoked_at خالی؛ مجوز یکسان یعنی همان گیرنده، همان هدف و همان عملیات
export async function listGrants(params = {}) {
  await delay()
  requireAdmin(currentUser())

  // مقدار نامعتبر فیلتر ۴۰۰ می‌گیرد، مثل بک‌اند
  if (params.state && !GRANT_STATE_VALUES.includes(params.state)) {
    throw validationError({ state: ['وضعیت باید active، scheduled، expired یا revoked باشد.'] })
  }
  if (params.operation && !GRANT_OPERATIONS.includes(params.operation)) {
    throw validationError({ operation: ['عملیات باید view_info، preview، read یا download باشد.'] })
  }

  // فیلترهای شناسه هم مثل _int_param بک‌اند سنجیده می‌شوند: عدد نامعتبر ← ۴۰۰ زیر همان کلید
  const intFilter = (name, label) => {
    const raw = params[name]
    if (raw === undefined || raw === null || raw === '') return null
    if (!/^\d+$/.test(String(raw))) {
      throw validationError({ [name]: [`شناسه ${label} باید عدد صحیح باشد.`] })
    }
    return String(raw)
  }
  const userFilter = intFilter('user', 'کاربر')
  const groupFilter = intFilter('group', 'گروه')
  const categoryFilter = intFilter('category', 'دسته')

  const rawResource = params.resource
  if (rawResource && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(rawResource))) {
    throw validationError({ resource: ['شناسه منبع نامعتبر است.'] })
  }

  const filtered = grants.filter((grant) => {
    if (userFilter && String(grant.user_id) !== userFilter) return false
    if (groupFilter && String(grant.group_id) !== groupFilter) return false
    if (rawResource && String(grant.resource_id) !== String(rawResource)) return false
    if (categoryFilter && String(grant.category_id) !== categoryFilter) return false
    if (params.operation && grant.operation !== params.operation) return false
    if (params.state && grantState(grant) !== params.state) return false
    return true
  })

  // تازه‌ترین اول، بعد id (ترتیب پایدار)
  filtered.sort(
    (a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id,
  )
  return paginate(filtered.map(toGrant), params, '/grants/')
}

export async function createGrant(payload = {}) {
  await delay()
  const admin = currentUser()
  requireAdmin(admin)

  const errors = {}
  const hasUser = payload.user_id !== undefined && payload.user_id !== null && payload.user_id !== ''
  const hasGroup = payload.group_id !== undefined && payload.group_id !== null && payload.group_id !== ''
  const hasResource = payload.resource_id !== undefined && payload.resource_id !== null && payload.resource_id !== ''
  const hasCategory = payload.category_id !== undefined && payload.category_id !== null && payload.category_id !== ''

  // قاعده‌ی «دقیقاً یکی از کاربر یا گروه» و «دقیقاً یکی از منبع یا دسته»
  if (hasUser === hasGroup) {
    errors.non_field_errors = ['دقیقاً یکی از کاربر یا گروه را انتخاب کنید.']
  }
  if (hasResource === hasCategory) {
    errors.non_field_errors = [
      ...(errors.non_field_errors || []),
      'دقیقاً یکی از منبع یا دسته را انتخاب کنید.',
    ]
  }

  if (!GRANT_OPERATIONS.includes(payload.operation)) {
    errors.operation = ['نوع عملیات معتبر نیست.']
  }

  const granteeUser = hasUser ? users.find((item) => String(item.id) === String(payload.user_id)) : null
  if (hasUser && !granteeUser) errors.user_id = ['کاربر پیدا نشد.']
  const group = hasGroup ? groups.find((item) => String(item.id) === String(payload.group_id)) : null
  if (hasGroup && !group) errors.group_id = ['گروه پیدا نشد.']

  const resource = hasResource ? resources.find((item) => item.id === payload.resource_id && !item.is_deleted) : null
  if (hasResource && !resource) errors.resource_id = ['منبع پیدا نشد.']
  const category = hasCategory ? categories.find((item) => String(item.id) === String(payload.category_id)) : null
  if (hasCategory && !category) errors.category_id = ['دسته پیدا نشد.']

  const from = payload.valid_from ? new Date(payload.valid_from) : null
  const until = payload.valid_until ? new Date(payload.valid_until) : null
  if (from && Number.isNaN(from.getTime())) errors.valid_from = ['شروع اعتبار معتبر نیست.']
  if (until && Number.isNaN(until.getTime())) {
    errors.valid_until = ['پایان اعتبار معتبر نیست.']
  } else if (until && !errors.valid_until) {
    if (from && until <= from) errors.valid_until = ['پایان اعتبار باید بعد از شروع باشد.']
    else if (until <= new Date()) errors.valid_until = ['پایان اعتبار باید در آینده باشد.']
  }

  if (Object.keys(errors).length) throw validationError(errors)

  // مجوز یکسان لغونشده ← 409 already_exists با grant_id
  const duplicate = grants.find(
    (grant) =>
      !grant.revoked_at &&
      grant.operation === payload.operation &&
      String(grant.user_id ?? '') === String(hasUser ? payload.user_id : '') &&
      String(grant.group_id ?? '') === String(hasGroup ? payload.group_id : '') &&
      String(grant.resource_id ?? '') === String(hasResource ? payload.resource_id : '') &&
      String(grant.category_id ?? '') === String(hasCategory ? payload.category_id : ''),
  )
  if (duplicate) {
    throw apiError(409, {
      code: 'already_exists',
      message: 'مجوز یکسان لغونشده از قبل وجود دارد؛ ابتدا آن را لغو کنید.',
      grant_id: String(duplicate.id),
    })
  }

  const grant = {
    id: grants.reduce((max, item) => Math.max(max, item.id), 0) + 1,
    user_id: hasUser ? Number(payload.user_id) : null,
    group_id: hasGroup ? Number(payload.group_id) : null,
    resource_id: hasResource ? payload.resource_id : null,
    category_id: hasCategory ? Number(payload.category_id) : null,
    operation: payload.operation,
    valid_from: from ? from.toISOString() : null,
    valid_until: until ? until.toISOString() : null,
    revoked_at: null,
    granted_by: admin.id,
    created_at: new Date().toISOString(),
  }
  grants.unshift(grant)
  return toGrant(grant)
}

// ───────── سابقه‌ی عملیات (بخش ۴ قرارداد ۲.۰) ─────────

const ACTIVITY_RESULTS = ['success', 'failure']
// مثل ACTION_RE در بک‌اند: حرف کوچک لاتین، بعد حرف/رقم/_/. تا ۱۰۰ نویسه
const ACTIVITY_ACTION_RE = /^[a-z][a-z0-9_.]{0,99}$/
const ACTIVITY_BIGINT_MAX = 9223372036854775807n // هم‌اندازه‌ی BIGINT_MAX بک‌اند؛ BigInt تا دقت از دست نرود
const BAD_ACTIVITY_ACTOR = 'شناسه عامل باید عدد صحیح باشد.'

// مثل _parse_actor بک‌اند: فقط رقم ascii، حداکثر ۱۹ نویسه و در دامنه‌ی bigint
function parseActivityActor(raw) {
  const text = String(raw)
  if (!/^\d{1,19}$/.test(text) || BigInt(text) > ACTIVITY_BIGINT_MAX) {
    throw validationError({ actor: [BAD_ACTIVITY_ACTOR] })
  }
  return Number(text)
}

// مقدار تاریخ یا زمان ISO را می‌خواند؛ date-only برای «تا» تا پایان روز حساب می‌شود.
function activityBound(raw, endOfDay) {
  const text = String(raw).trim()
  if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(text)) return null
  const iso = text.length === 10 ? `${text}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : text
  const time = new Date(iso).getTime()
  return Number.isNaN(time) ? null : time
}

function toActivity(entry) {
  const actor = users.find((user) => user.id === entry.actor_id)
  return {
    id: entry.id,
    created_at: entry.created_at,
    // actor: null یعنی عملیات خودکار سیستم (مثلاً worker استخراج متن)
    actor: actor ? { id: actor.id, username: actor.username } : null,
    action: entry.action,
    target_type: entry.target_type,
    target_id: entry.target_id,
    result: entry.result,
    note: entry.note,
  }
}

// GET /activity/ ← فقط مدیر، فقط خواندنی، تازه‌ترین اول
export async function listActivity(params = {}) {
  await delay()
  requireAdmin(currentUser())

  const action = String(params.action ?? '').trim()
  if (action && !ACTIVITY_ACTION_RE.test(action)) {
    throw validationError({
      action: ['نام عملیات نامعتبر است؛ مثلاً resource.publish یا پیشوند resource. .'],
    })
  }

  if (params.result && !ACTIVITY_RESULTS.includes(params.result)) {
    throw validationError({ result: ['نتیجه باید success یا failure باشد.'] })
  }

  const actorRaw = params.actor
  const hasActor = actorRaw !== undefined && actorRaw !== null && actorRaw !== ''
  const actorId = hasActor ? parseActivityActor(actorRaw) : null

  // مثل بک‌اند: سقف طول نوع هدف و شناسه هدف زیر همان کلید ۴۰۰ می‌دهد
  const targetType = String(params.target_type ?? '').trim()
  if (targetType.length > 50) {
    throw validationError({ target_type: ['نوع هدف حداکثر ۵۰ نویسه است.'] })
  }
  const targetId = String(params.target_id ?? '').trim()
  if (targetId.length > 64) {
    throw validationError({ target_id: ['شناسه هدف حداکثر ۶۴ نویسه است.'] })
  }

  const from = params.from ? activityBound(params.from, false) : null
  const to = params.to ? activityBound(params.to, true) : null
  if (params.from && from === null) {
    throw validationError({ from: ['تاریخ شروع معتبر نیست.'] })
  }
  if (params.to && to === null) {
    throw validationError({ to: ['تاریخ پایان معتبر نیست.'] })
  }
  // بازه‌ی برعکس ← ۴۰۰ زیر to، عین قرارداد
  if (from !== null && to !== null && from > to) {
    throw validationError({ to: ['بازه‌ی زمانی برعکس است؛ پایان باید بعد از شروع باشد.'] })
  }

  const filtered = activityLog.filter((entry) => {
    if (hasActor && entry.actor_id !== actorId) return false
    if (action) {
      // نام کامل یا پیشوند با نقطه؛ مثلاً resource. همه‌ی resource.* را می‌دهد
      if (action.endsWith('.')) {
        if (!entry.action.startsWith(action)) return false
      } else if (entry.action !== action) {
        return false
      }
    }
    if (params.result && entry.result !== params.result) return false
    if (targetType && entry.target_type !== targetType) return false
    if (targetId && String(entry.target_id) !== targetId) return false
    const time = new Date(entry.created_at).getTime()
    if (from !== null && time < from) return false
    if (to !== null && time > to) return false
    return true
  })

  // تازه‌ترین اول، بعد id (ترتیب پایدار)
  filtered.sort(
    (a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id,
  )
  return paginate(filtered.map(toActivity), params, '/activity/')
}

export async function revokeGrant(id) {
  await delay()
  requireAdmin(currentUser())

  const grant = grants.find((item) => String(item.id) === String(id))
  if (!grant) {
    throw apiError(404, { code: 'not_found', message: 'مجوز پیدا نشد.' })
  }
  // لغوی که قبلاً لغو شده، بدون تغییر 200 می‌دهد
  if (!grant.revoked_at) grant.revoked_at = new Date().toISOString()
  return toGrant(grant)
}

// ───────── دسته‌بندی و برچسب (بخش ۱ قرارداد ۲.۱) ─────────

// مثل normalize_fa بک‌اند: نیم‌فاصله حذف می‌شود، نه فاصله
function normalizeTaxonomyText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/[أإ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/[ـ\u200c\u200d]/g, '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const TAXONOMY_NAME_MAX = 100
const TAXONOMY_NAME_TAKEN =
  'این نام قبلاً ثبت شده است (فاصله، نیم‌فاصله و املای «ی/ي» و «ک/ك» تفاوتی ایجاد نمی‌کند).'
const TAXONOMY_NAME_INVALID = 'نام باید حداقل یک حرف یا رقم معتبر داشته باشد.'

function validTaxonomyName(raw) {
  if (raw === undefined || raw === null) throw validationError({ name: [required] })
  if (typeof raw !== 'string') throw validationError({ name: ['نام باید متن باشد.'] })
  const name = raw.trim()
  if (!name) throw validationError({ name: [required] })
  if (name.length > TAXONOMY_NAME_MAX) {
    throw validationError({ name: [`نام حداکثر ${TAXONOMY_NAME_MAX} نویسه می‌تواند باشد.`] })
  }
  if (!normalizeTaxonomyText(name)) throw validationError({ name: [TAXONOMY_NAME_INVALID] })
  return name
}

function ensureUniqueTaxonomyName(items, name, excludeId = null) {
  const key = normalizeTaxonomyText(name)
  if (items.some((item) => item.id !== excludeId && normalizeTaxonomyText(item.name) === key)) {
    throw apiError(400, {
      code: 'validation_error',
      message: 'ورودی نامعتبر است.',
      errors: { name: [TAXONOMY_NAME_TAKEN] },
    })
  }
}

function byTaxonomyName(a, b) {
  return a.name.localeCompare(b.name, 'fa') || a.id - b.id
}

function categoryRow(category) {
  const parent = categories.find((item) => item.id === category.parent) || null
  return {
    id: category.id,
    name: category.name,
    parent: parent ? { id: parent.id, name: parent.name } : null,
    children_count: categories.filter((item) => item.parent === category.id).length,
    resources_count: resources.filter(
      (resource) => !resource.is_deleted && resource.categories.some((item) => item.id === category.id),
    ).length,
  }
}

function tagRow(tag) {
  return {
    id: tag.id,
    name: tag.name,
    resources_count: resources.filter(
      (resource) => !resource.is_deleted && (resource.tag_ids || []).includes(tag.id),
    ).length,
  }
}

function parseParentId(raw) {
  if (raw === null || raw === '') return null
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return Number(raw)
  throw apiError(400, {
    code: 'validation_error',
    message: 'ورودی نامعتبر است.',
    errors: { parent_id: ['شناسه‌ی والد نامعتبر است.'] },
  })
}

function categoryDepth(id) {
  let depth = 0
  let current = categories.find((item) => item.id === id)
  const seen = new Set()
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    depth += 1
    current = categories.find((item) => item.id === current.parent)
  }
  return depth
}

function categoryHeight(id) {
  const children = categories.filter((item) => item.parent === id)
  return 1 + Math.max(0, ...children.map((child) => categoryHeight(child.id)))
}

function validateCategoryParent(parentId, selfId = null) {
  if (parentId === null) return null
  const parent = categories.find((item) => item.id === parentId)
  if (!parent) {
    throw apiError(400, {
      code: 'validation_error',
      message: 'ورودی نامعتبر است.',
      errors: { parent_id: ['دسته‌ی والد پیدا نشد.'] },
    })
  }
  if (selfId !== null) {
    let walker = parent
    const seen = new Set()
    while (walker && !seen.has(walker.id)) {
      if (walker.id === selfId) {
        throw apiError(400, {
          code: 'validation_error',
          message: 'ورودی نامعتبر است.',
          errors: { parent_id: ['دسته نمی‌تواند والد خودش یا یکی از زیردسته‌هایش باشد.'] },
        })
      }
      seen.add(walker.id)
      walker = categories.find((item) => item.id === walker.parent)
    }
  }
  const deepest = categoryDepth(parent.id) + (selfId !== null ? categoryHeight(selfId) : 1)
  if (deepest > 3) {
    throw apiError(400, {
      code: 'validation_error',
      message: 'ورودی نامعتبر است.',
      errors: { parent_id: ['درخت دسته‌ها حداکثر 3 سطح می‌تواند باشد.'] },
    })
  }
  return parent.id
}

function findCategory(id) {
  const category = categories.find((item) => String(item.id) === String(id))
  if (!category) throw apiError(404, { code: 'not_found', message: 'دسته‌بندی پیدا نشد.' })
  return category
}

function findTag(id) {
  const tag = tags.find((item) => String(item.id) === String(id))
  if (!tag) throw apiError(404, { code: 'not_found', message: 'برچسب پیدا نشد.' })
  return tag
}

export async function listPanelCategories(params = {}) {
  await delay()
  requireAdmin(currentUser())
  const query = normalizeFa(params.search || '')
  const rows = categories
    .filter((item) => !query || normalizeFa(item.name).includes(query))
    .sort(byTaxonomyName)
    .map(categoryRow)
  return paginate(rows, params, '/panel/categories/')
}

export async function createPanelCategory(payload = {}) {
  await delay()
  requireAdmin(currentUser())
  const name = validTaxonomyName(payload.name)
  ensureUniqueTaxonomyName(categories, name)
  const parentId = payload.parent_id === undefined ? null : validateCategoryParent(parseParentId(payload.parent_id))
  const category = { id: Math.max(0, ...categories.map((item) => item.id)) + 1, name, parent: parentId }
  categories.push(category)
  return categoryRow(category)
}

export async function updatePanelCategory(id, payload = {}) {
  await delay()
  requireAdmin(currentUser())
  const category = findCategory(id)
  const next = { ...category }
  if (payload.name !== undefined) {
    const name = validTaxonomyName(payload.name)
    ensureUniqueTaxonomyName(categories, name, category.id)
    next.name = name
  }
  if ('parent_id' in payload) {
    const requested = parseParentId(payload.parent_id)
    if (requested === category.id) {
      throw apiError(400, {
        code: 'validation_error',
        message: 'ورودی نامعتبر است.',
        errors: { parent_id: ['دسته نمی‌تواند والد خودش یا یکی از زیردسته‌هایش باشد.'] },
      })
    }
    next.parent = validateCategoryParent(requested, category.id)
  }
  Object.assign(category, next)
  return categoryRow(category)
}

function categoryUsage(category) {
  return {
    children: categories.filter((item) => item.parent === category.id).length,
    resources: resources.filter(
      (resource) => !resource.is_deleted && resource.categories.some((item) => item.id === category.id),
    ).length,
    plans: plans.filter((plan) => (plan.category_ids || []).includes(category.id)).length,
    // مجوز لغوشده مانع نیست
    grants: grants.filter((grant) => grant.category_id === category.id && !grant.revoked_at).length,
    // محدوده‌ی کتابدار فعلاً همیشه صفر است (بخش ۱ قرارداد ۲.۱)
    librarians: 0,
  }
}

export async function deletePanelCategory(id) {
  await delay()
  requireAdmin(currentUser())
  const category = findCategory(id)
  const usage = categoryUsage(category)
  if (Object.values(usage).some((count) => count > 0)) {
    throw apiError(409, {
      code: 'in_use',
      message: 'دسته در حال استفاده است؛ ابتدا وابستگی‌های آن را بردارید.',
      usage,
    })
  }
  for (const resource of resources) {
    resource.categories = resource.categories.filter((item) => item.id !== category.id)
  }
  // مثل آبشار بک‌اند: مجوزهای لغوشده هم پاک می‌شوند
  for (let index = grants.length - 1; index >= 0; index -= 1) {
    if (grants[index].category_id === category.id) grants.splice(index, 1)
  }
  categories.splice(categories.indexOf(category), 1)
}

export async function listPanelTags(params = {}) {
  await delay()
  requireAdmin(currentUser())
  const query = normalizeFa(params.search || '')
  const rows = tags
    .filter((item) => !query || normalizeFa(item.name).includes(query))
    .sort(byTaxonomyName)
    .map(tagRow)
  return paginate(rows, params, '/panel/tags/')
}

export async function createPanelTag(payload = {}) {
  await delay()
  requireAdmin(currentUser())
  const name = validTaxonomyName(payload.name)
  ensureUniqueTaxonomyName(tags, name)
  const tag = { id: Math.max(0, ...tags.map((item) => item.id)) + 1, name }
  tags.push(tag)
  return tagRow(tag)
}

export async function updatePanelTag(id, payload = {}) {
  await delay()
  requireAdmin(currentUser())
  const tag = findTag(id)
  if (payload.name !== undefined) {
    const name = validTaxonomyName(payload.name)
    ensureUniqueTaxonomyName(tags, name, tag.id)
    tag.name = name
  }
  return tagRow(tag)
}

export async function deletePanelTag(id) {
  await delay()
  requireAdmin(currentUser())
  const tag = findTag(id)
  // پیوند برچسب از همه‌ی منابع (حتی حذف‌شده‌ها) برداشته می‌شود
  for (const resource of resources) {
    if (resource.tag_ids) resource.tag_ids = resource.tag_ids.filter((tagId) => tagId !== tag.id)
  }
  tags.splice(tags.indexOf(tag), 1)
}

// ───────── گزارش‌ها (بخش ۶ قرارداد ۲.۱) ─────────

const REPORT_DEFAULT_DAYS = 30
const REPORT_MAX_DAYS = 366
const REPORT_LIMIT_DEFAULT = 10
const REPORT_LIMIT_MAX = 50
const REPORT_BAD_TIME = 'مقدار باید تاریخ (مثل 2026-12-09) یا زمان ISO (مثل 2026-12-09T10:30:00Z) باشد.'

// متن تعریف‌ها همان متن فارسی سرور است؛ فرانت آن را کنار شاخص نشان می‌دهد.
const REPORT_DEFINITIONS = {
  page_views: 'تعداد دفعاتی که صفحه‌ی یک منبع با موفقیت بارگذاری شده است. این عدد به دریافت فایل ربطی ندارد.',
  reads: 'تعداد مطالعه‌های آنلاین موفق (فایل واقعاً تحویل داده شده است).',
  downloads: 'تعداد دانلودهای موفق؛ فقط وقتی فایل واقعاً تحویل داده شده. دیدن صفحه‌ی منبع دانلود حساب نمی‌شود.',
  failed_reads: 'درخواست‌هایی که مجوز داشتند ولی فایل خوانده نشد (مثلاً فایل روی سرور نبود).',
  failed_downloads: 'درخواست‌هایی که مجوز داشتند ولی فایل خوانده نشد (مثلاً فایل روی سرور نبود).',
  active_users: 'تعداد کاربران واردشده‌ای که در بازه دست‌کم یک مشاهده، مطالعه یا دانلود موفق داشته‌اند.',
}

const REPORT_METRIC_DEFINITIONS = {
  page_view: 'page_views',
  read: 'reads',
  download: 'downloads',
}

const reportIso = (ms) => `${new Date(ms).toISOString().slice(0, 19)}Z`

// مثل _parse_bound بک‌اند: تاریخ بدون ساعت برای «تا» تا پایان همان روز UTC است.
function parseReportBound(raw, key, isEnd) {
  const text = String(raw ?? '').trim()
  const fail = () => {
    throw validationError({ [key]: [REPORT_BAD_TIME] })
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const start = Date.parse(`${text}T00:00:00.000Z`)
    if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== text) fail()
    return isEnd
      ? { value: start + 24 * 60 * 60 * 1000, exclusive: true }
      : { value: start, exclusive: false }
  }
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) fail()
  let normalized = text.replace(' ', 'T')
  // زمان بدون منطقه‌ی زمانی UTC حساب می‌شود.
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) normalized += 'Z'
  const value = Date.parse(normalized)
  if (Number.isNaN(value)) fail()
  return { value, exclusive: false }
}

// کلید خطا: to اگر آمده باشد، وگرنه from؛ مثل resolve_range بک‌اند.
function resolveReportRange(params = {}) {
  const rawFrom = String(params.from ?? '').trim()
  const rawTo = String(params.to ?? '').trim()
  const key = rawTo ? 'to' : 'from'
  let upper
  let exclusive
  if (rawTo) {
    const parsed = parseReportBound(rawTo, 'to', true)
    upper = parsed.value
    exclusive = parsed.exclusive
  } else {
    upper = Date.now()
    exclusive = false
  }
  const lower = rawFrom
    ? parseReportBound(rawFrom, 'from', false).value
    : upper - REPORT_DEFAULT_DAYS * 24 * 60 * 60 * 1000

  if (lower > upper || (exclusive && lower >= upper)) {
    throw validationError({ [key]: ['پایان بازه نباید قبل از شروع آن باشد.'] })
  }
  if (upper - lower > REPORT_MAX_DAYS * 24 * 60 * 60 * 1000) {
    throw validationError({ [key]: [`بازه نباید بیشتر از ${REPORT_MAX_DAYS} روز باشد.`] })
  }
  const shownUpper = exclusive ? upper - 1000 : upper
  return { lower, upper, exclusive, shown: { from: reportIso(lower), to: reportIso(shownUpper) } }
}

function reportInRange(iso, range) {
  const time = Date.parse(iso)
  if (time < range.lower) return false
  return range.exclusive ? time < range.upper : time <= range.upper
}

// GET /reports/overview/ ← فقط مدیر؛ منابع و کاربران وضعیت همین لحظه‌اند.
export async function reportOverview(params = {}) {
  await delay()
  requireAdmin(currentUser())
  const range = resolveReportRange(params)
  const now = Date.now()

  const live = resources.filter((resource) => !resource.is_deleted)
  const byStatus = { draft: 0, published: 0, archived: 0 }
  for (const resource of live) byStatus[resource.status] = (byStatus[resource.status] || 0) + 1

  const byRole = {
    admin: users.filter((user) => user.role === 'admin' || user.is_superuser).length,
    librarian: users.filter((user) => user.role === 'librarian' && !user.is_superuser).length,
    user: users.filter((user) => user.role === 'user' && !user.is_superuser).length,
  }

  const usage = {
    page_views: 0,
    reads: 0,
    downloads: 0,
    failed_reads: 0,
    failed_downloads: 0,
    active_users: 0,
  }
  const activeUsers = new Set()
  for (const event of usageEvents) {
    if (!reportInRange(event.created_at, range)) continue
    if (event.kind === 'page_view' && event.success) usage.page_views += 1
    if (event.kind === 'read') {
      if (event.success) usage.reads += 1
      else usage.failed_reads += 1
    }
    if (event.kind === 'download') {
      if (event.success) usage.downloads += 1
      else usage.failed_downloads += 1
    }
    if (event.success && event.user_id != null) activeUsers.add(event.user_id)
  }
  usage.active_users = activeUsers.size

  return {
    range: range.shown,
    resources: {
      total: live.length,
      by_status: byStatus,
      created_in_range: live.filter((resource) => reportInRange(resource.created_at, range)).length,
    },
    users: {
      total: users.length,
      active: users.filter((user) => user.is_active).length,
      by_role: byRole,
    },
    subscriptions: {
      active_now: subscriptions.filter(
        (sub) => sub.status === 'active' && Date.parse(sub.start_date) <= now && Date.parse(sub.end_date) > now,
      ).length,
    },
    usage,
    definitions: { ...REPORT_DEFINITIONS },
  }
}

function reportLimit(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return REPORT_LIMIT_DEFAULT
  if (!/^[0-9]+$/.test(text) || Number(text) < 1) {
    throw validationError({ limit: ['مقدار limit باید عدد صحیح مثبت باشد.'] })
  }
  return Math.min(Number(text), REPORT_LIMIT_MAX)
}

// GET /reports/top-resources/ ← فقط مدیر؛ فقط رویدادهای موفق و منابع حذف‌نشده.
export async function reportTopResources(params = {}) {
  await delay()
  requireAdmin(currentUser())
  const metric = String(params.metric ?? '').trim()
  if (!Object.hasOwn(REPORT_METRIC_DEFINITIONS, metric)) {
    throw validationError({ metric: ['metric الزامی است و باید page_view، read یا download باشد.'] })
  }
  const limit = reportLimit(params.limit)
  const range = resolveReportRange(params)
  const definitionKey = REPORT_METRIC_DEFINITIONS[metric]

  const counts = new Map()
  for (const event of usageEvents) {
    if (event.kind !== metric || !event.success || !reportInRange(event.created_at, range)) continue
    const resource = resources.find((item) => item.id === event.resource_id && !item.is_deleted)
    if (!resource) continue
    counts.set(resource, (counts.get(resource) || 0) + 1)
  }

  const results = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0].id < b[0].id ? -1 : 1))
    .slice(0, limit)
    .map(([resource, count]) => ({
      id: resource.id,
      title: resource.title,
      status: resource.status,
      count,
    }))

  return {
    metric,
    range: range.shown,
    results,
    definitions: { [definitionKey]: REPORT_DEFINITIONS[definitionKey] },
  }
}

// ───────── ثبت گروهی منابع (B10، بخش ۴ قرارداد ۲.۱) ─────────

export const BULK_COLUMNS = [
  'title', 'authors', 'categories', 'tags', 'publisher', 'publication_year',
  'calendar', 'language', 'description', 'keywords', 'isbn', 'access_policy',
]
const BULK_MAX_BYTES = 1024 * 1024
const BULK_MAX_ROWS = 200
const BULK_ACCESS_POLICIES = ['public', 'registered', 'subscription', 'restricted', 'confidential']
const BULK_CALENDARS = ['shamsi', 'gregorian']

// GET /resources/bulk/template/ ← قالب CSV با UTF-8 BOM برای مدیر و کتابدار
export async function bulkTemplate() {
  await delay(150)
  requireStaff(currentUser())
  return new Blob([`\ufeff${BULK_COLUMNS.join(',')}\r\n`], {
    type: 'text/csv; charset=utf-8',
  })
}

// خواننده‌ی ساده‌ی CSV: فیلدهای داخل "..." و "" تکراری را می‌فهمد؛ null یعنی ساختار خراب.
function parseCsvRecords(text) {
  const records = []
  let row = []
  let cell = ''
  let inQuotes = false
  let wasQuoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += char
      }
    } else if (char === '"' && cell === '') {
      inQuotes = true
      wasQuoted = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(cell)
      records.push({ cells: row, line: records.length + 1 })
      row = []
      cell = ''
      wasQuoted = false
    } else {
      cell += char
    }
  }
  if (inQuotes) return null
  if (cell !== '' || row.length > 0 || wasQuoted) {
    row.push(cell)
    records.push({ cells: row, line: records.length + 1 })
  }
  return records
}

async function readBulkFile(file) {
  if (!file) throw validationError({ file: ['ارسال فایل الزامی است.'] })
  if (!/\.csv$/i.test(file.name || '')) {
    throw apiError(415, { code: 'unsupported_file_type', message: 'فقط فایل CSV پذیرفته می‌شود.' })
  }
  if (file.size > BULK_MAX_BYTES) {
    throw apiError(413, {
      code: 'file_too_large',
      message: 'حجم فایل CSV بیش از یک مگابایت است.',
      max_size_bytes: BULK_MAX_BYTES,
    })
  }
  const bytes = await readFileBytes(file)
  try {
    return decodeUtf8(bytes).replace(/^\ufeff/, '')
  } catch {
    throw validationError({ file: ['کدگذاری فایل باید UTF-8 باشد.'] })
  }
}

async function readFileBytes(file) {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer())
  if (typeof FileReader !== 'undefined') {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(new Uint8Array(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(file)
    })
  }
  // آخرین راه در محیط‌های بدون FileReader (مثل بعضی محیط‌های تست)
  const binary = await file.text()
  return Uint8Array.from(binary, (char) => char.codePointAt(0) & 0xff)
}

function decodeUtf8(bytes) {
  if (typeof TextDecoder === 'function') {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return decodeURIComponent(escape(binary))
}

// مثل split_names بک‌اند: نام‌ها با | جدا و خالی‌ها حذف می‌شوند.
const splitBulkNames = (value) =>
  String(value || '')
    .split('|')
    .map((name) => name.trim())
    .filter(Boolean)

const bulkDigits = (value) =>
  String(value)
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))

function bulkNameMap(list) {
  const map = new Map()
  for (const item of [...list].sort((a, b) => a.id - b.id)) map.set(normalizeFa(item.name), item.id)
  return map
}

function ensureBulkAuthor(name) {
  const key = normalizeFa(name)
  const existing = authors.find((author) => normalizeFa(author.name) === key)
  if (existing) return existing
  const created = { id: Math.max(0, ...authors.map((author) => author.id)) + 1, name }
  authors.push(created)
  return created
}

function bulkSimilarWarnings(fields, user) {
  const matches = similarResources({ title: fields.title, isbn: fields.isbn || '' }, null, user)
  return similarityFields.flatMap(([field, , , message]) => {
    const resource_ids = matches[`${field}_matches`].map(({ id }) => id)
    return resource_ids.length ? [{ code: `similar_${field}`, message, resource_ids }] : []
  })
}

function parseBulkRow(user, fields, maps) {
  const errors = {}
  if (!fields.title) errors.title = [required]
  else if (fields.title.length > 500) errors.title = ['حداکثر ۵۰۰ نویسه مجاز است.']

  const authorNames = splitBulkNames(fields.authors)
  if (authorNames.some((name) => name.length > 255 || !normalizeFa(name) || name.includes('\0'))) {
    errors.authors = ['یک یا چند نام نویسنده نامعتبر است.']
  }

  const categoryNames = splitBulkNames(fields.categories)
  const missingCategories = categoryNames.filter((name) => !maps.categories.has(normalizeFa(name)))
  const categoryIds = categoryNames.map((name) => maps.categories.get(normalizeFa(name)))
  if (missingCategories.length) {
    errors.categories = missingCategories.map((name) => `نام یافت نشد: ${name}`)
  } else if (isRestrictedLibrarian(user)) {
    const scopeIds = scopeCategoryIds(user)
    if (!categoryIds.every((id) => scopeIds.has(id))) {
      errors.categories = ['دسته‌های انتخاب‌شده خارج از محدوده‌ی مجاز شما هستند.']
    }
  }

  const tagNames = splitBulkNames(fields.tags)
  const missingTags = tagNames.filter((name) => !maps.tags.has(normalizeFa(name)))
  const tagIds = tagNames.map((name) => maps.tags.get(normalizeFa(name)))
  if (missingTags.length) {
    errors.tags = missingTags.map((name) => `نام یافت نشد: ${name}`)
  }

  const rawYear = bulkDigits(fields.publication_year.trim())
  if (rawYear) {
    if (!/^[0-9]+$/.test(rawYear) || Number(rawYear) < 1 || Number(rawYear) > 2200) {
      errors.publication_year = ['سال انتشار نامعتبر است.']
    } else if (!fields.calendar) {
      errors.calendar = ['با وارد کردن سال انتشار، نوع تقویم الزامی است.']
    }
  }
  if (fields.calendar && !BULK_CALENDARS.includes(fields.calendar)) {
    errors.calendar = ['تقویم باید shamsi یا gregorian باشد.']
  }
  if (fields.access_policy && !BULK_ACCESS_POLICIES.includes(fields.access_policy)) {
    errors.access_policy = ['مقدار access_policy نامعتبر است.']
  }
  if (fields.isbn.length > 20) errors.isbn = ['حداکثر ۲۰ نویسه مجاز است.']

  return { errors, authorNames, categoryIds, tagIds, year: rawYear ? Number(rawYear) : null }
}

function createBulkResource(user, fields, parsed) {
  const resource = {
    id: crypto.randomUUID(),
    title: fields.title,
    authors: parsed.authorNames.map(ensureBulkAuthor),
    publisher: fields.publisher || '',
    publication_year: parsed.year,
    calendar: fields.calendar || '',
    language: fields.language || 'fa',
    categories: parsed.categoryIds
      .map((id) => categories.find((item) => item.id === id))
      .filter(Boolean)
      .map((item) => ({ id: item.id, name: item.name })),
    tag_ids: [...new Set(parsed.tagIds)],
    keywords: fields.keywords || '',
    description: fields.description || '',
    isbn: fields.isbn || '',
    status: 'draft',
    access_policy: fields.access_policy || 'public',
    files: [],
    file_type: null,
    created_by: { id: user.id, username: user.username },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  resources.unshift(resource)
  return resource
}

// POST /resources/bulk/ ← فیلد file و allow_similar (true/false، پیش‌فرض false)
export async function bulkImportResources({ file, allowSimilar = false } = {}) {
  await delay()
  const user = currentUser()
  requireStaff(user)
  if (![true, false, 'true', 'false'].includes(allowSimilar)) {
    throw validationError({ allow_similar: ['مقدار باید true یا false باشد.'] })
  }
  const allow = allowSimilar === true || allowSimilar === 'true'

  const text = await readBulkFile(file)
  const records = parseCsvRecords(text)
  if (!records || records.length === 0) {
    throw validationError({ file: ['ستون title الزامی است و ستون ناشناخته یا تکراری مجاز نیست.'] })
  }
  const header = records[0].cells.map((cell) => cell.trim())
  const headerValid =
    header.includes('title') &&
    new Set(header).size === header.length &&
    header.every((column) => BULK_COLUMNS.includes(column))
  if (!headerValid) {
    throw validationError({ file: ['ستون title الزامی است و ستون ناشناخته یا تکراری مجاز نیست.'] })
  }

  const dataRows = records
    .slice(1)
    .filter((record) => record.cells.some((cell) => cell.trim()))
  if (dataRows.length > BULK_MAX_ROWS) {
    throw validationError({ file: ['فایل حداکثر می‌تواند ۲۰۰ ردیف داده داشته باشد.'] })
  }

  const maps = {
    categories: bulkNameMap(categories),
    tags: bulkNameMap(tags),
  }
  const counts = { created: 0, skipped: 0, rejected: 0 }
  const rows = []

  for (const record of dataRows) {
    const cells = record.cells.map((cell) => cell.trim())
    const fields = Object.fromEntries(header.map((column, index) => [column, cells[index] ?? '']))
    for (const column of BULK_COLUMNS) fields[column] ??= ''
    let resourceId = null
    let errors = null
    let warnings = []
    let status

    if (record.cells.length !== header.length) {
      errors = { non_field_errors: ['تعداد ستون‌های ردیف با سرستون برابر نیست.'] }
      status = 'rejected'
    } else {
      const parsed = parseBulkRow(user, fields, maps)
      if (Object.keys(parsed.errors).length > 0) {
        errors = parsed.errors
        status = 'rejected'
      } else {
        warnings = bulkSimilarWarnings(fields, user)
        if (warnings.length > 0 && !allow) {
          status = 'skipped'
        } else {
          resourceId = createBulkResource(user, fields, parsed).id
          status = 'created'
        }
      }
    }

    counts[status] += 1
    rows.push({
      row: record.line,
      title: fields.title || '',
      status,
      resource_id: resourceId,
      errors,
      warnings,
    })
  }

  return { total: dataRows.length, ...counts, rows }
}

// ───────── حساب شخصی (قرارداد ۲.۳) ─────────

const MAX_LISTS = 50
const MAX_LIST_ITEMS = 200
const MAX_SAVED_SEARCHES = 20
const QUERY_KEYS = new Set([
  'search', 'category', 'tag', 'language', 'file_type', 'in_text',
  'calendar', 'year_from', 'year_to', 'accessible', 'ordering',
])

const favorites = []
const readingRows = []
const personalLists = []
const personalListItems = []
const savedSearches = []
let nextListId = 1
let nextSearchId = 1

function seedAccount() {
  const now = Date.now()
  const rid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  favorites.push(
    { user_id: 3, resource_id: rid(1), created_at: new Date(now - 3600_000).toISOString() },
    { user_id: 3, resource_id: rid(2), created_at: new Date(now - 7200_000).toISOString() },
  )
  readingRows.push(
    { user_id: 3, resource_id: rid(1), status: 'reading', updated_at: new Date(now - 1800_000).toISOString() },
    { user_id: 3, resource_id: rid(2), status: 'completed', updated_at: new Date(now - 5400_000).toISOString() },
  )
  personalLists.push({ id: nextListId, user_id: 3, name: 'منابع دانشگاهی', name_key: normalizeFa('منابع دانشگاهی') })
  personalListItems.push({ list_id: nextListId, resource_id: rid(1), created_at: new Date(now - 900_000).toISOString() })
  nextListId += 1
  savedSearches.push({
    id: nextSearchId,
    user_id: 3,
    name: 'کتاب‌های تاریخ',
    name_key: normalizeFa('کتاب‌های تاریخ'),
    query: { search: 'تاریخ' },
    created_at: new Date(now - 600_000).toISOString(),
  })
  nextSearchId += 1
}
seedAccount()

function requireLogin() {
  const user = currentUser()
  if (!user) throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  if (user.is_active === false) throw apiError(401, { code: 'unauthorized', message: 'برای ادامه باید وارد شوید.' })
  return user
}

function notFound() {
  throw apiError(404, { code: 'not_found', message: 'مورد درخواستی پیدا نشد.' })
}

function visibleResource(id, user) {
  const resource = resources.find((item) => item.id === id && !item.is_deleted)
  if (!resource || !canSee(resource, user)) notFound()
  return resource
}

function visibleItems(user, rows, timeKey) {
  return rows
    .map((row) => ({ row, resource: resources.find((item) => item.id === row.resource_id) }))
    .filter(({ resource }) => resource && !resource.is_deleted && canSee(resource, user))
    .sort((a, b) => String(b.row[timeKey]).localeCompare(String(a.row[timeKey])) || String(a.resource.id).localeCompare(String(b.resource.id)))
    .map(({ resource }) => toListItem(resource, user))
}

function utcDayStart(date) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

function successfulReads(user) {
  return usageEvents.filter((event) => {
    if (event.user_id !== user.id || event.kind !== 'read' || !event.success) return false
    const resource = resources.find((item) => item.id === event.resource_id)
    return Boolean(resource && !resource.is_deleted && canSee(resource, user))
  })
}

function cleanAccountName(raw, emptyMessage) {
  if (typeof raw !== 'string') throw validationError({ name: ['نام باید متن باشد.'] })
  const name = raw.trim()
  if (!name || name.length > 100 || !normalizeFa(name)) throw validationError({ name: [emptyMessage] })
  return { name, name_key: normalizeFa(name) }
}

function cleanSavedQuery(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError({ query: ['پارامترهای جست‌وجو باید یک شیء باشد.'] })
  }
  const unknown = Object.keys(raw).filter((key) => !QUERY_KEYS.has(key)).sort()
  if (unknown.length > 0) throw validationError({ query: [`کلید ناشناخته: ${unknown.join('، ')}`] })
  const query = {}
  if (raw.search !== undefined && raw.search !== null && raw.search !== '') {
    if (typeof raw.search !== 'string') throw validationError({ search: ['عبارت جست‌وجو باید متن باشد.'] })
    query.search = raw.search.trim()
  }
  for (const field of ['category', 'tag']) {
    if (raw[field] !== undefined && raw[field] !== null && !(Array.isArray(raw[field]) && raw[field].length === 0)) {
      if (!Array.isArray(raw[field]) || raw[field].length === 0) throw validationError({ [field]: ['باید آرایه‌ای از شناسه باشد.'] })
      query[field] = raw[field].map((item) => {
        if (typeof item !== 'number' || !Number.isInteger(item)) throw validationError({ [field]: ['شناسه باید عدد صحیح باشد.'] })
        return item
      })
    }
  }
  for (const field of ['language', 'file_type', 'calendar', 'ordering']) {
    if (raw[field] !== undefined && raw[field] !== null && raw[field] !== '') {
      if (typeof raw[field] !== 'string') throw validationError({ [field]: ['مقدار باید متن باشد.'] })
      query[field] = raw[field].trim()
    }
  }
  if (query.file_type && query.file_type !== 'pdf' && query.file_type !== 'epub') {
    throw validationError({ file_type: ['نوع فایل باید pdf یا epub باشد.'] })
  }
  for (const field of ['year_from', 'year_to']) {
    if (raw[field] !== undefined && raw[field] !== null && raw[field] !== '') {
      if (typeof raw[field] !== 'number' || !Number.isInteger(raw[field])) throw validationError({ [field]: ['سال باید عدد صحیح باشد.'] })
      query[field] = raw[field]
    }
  }
  for (const field of ['in_text', 'accessible']) {
    if (raw[field] !== undefined && raw[field] !== null && raw[field] !== '') {
      if (raw[field] !== true && raw[field] !== false && raw[field] !== 'true' && raw[field] !== 'false') {
        throw validationError({ [field]: ['مقدار باید true یا false باشد.'] })
      }
      query[field] = raw[field] === true || raw[field] === 'true'
    }
  }
  const meaningful = ['search', 'category', 'tag', 'language', 'file_type', 'calendar', 'year_from', 'year_to']
    .some((key) => query[key]) || query.in_text === true || query.accessible === true
  if (!meaningful) throw validationError({ query: ['دست‌کم یک فیلتر جست‌وجو لازم است.'] })
  return query
}

function ownList(user, id) {
  const item = personalLists.find((row) => row.id === Number(id) && row.user_id === user.id)
  if (!item) notFound()
  return item
}

function listPayload(item, user) {
  const count = personalListItems.filter((row) => {
    if (row.list_id !== item.id) return false
    const resource = resources.find((entry) => entry.id === row.resource_id)
    return Boolean(resource && !resource.is_deleted && canSee(resource, user))
  }).length
  return { id: item.id, name: item.name, resources_count: count }
}

function searchPayload(item) {
  return { id: item.id, name: item.name, query: item.query, created_at: item.created_at }
}

export async function updateMe(body = {}) {
  await delay(200)
  const user = requireLogin()
  if ('display_name' in body) {
    if (typeof body.display_name !== 'string' || body.display_name.length > 50) {
      throw validationError({ display_name: ['نام نمایشی باید متنی حداکثر ۵۰ نویسه باشد.'] })
    }
    user.display_name = body.display_name
  }
  return me()
}

export async function getAvatar() {
  await delay(100)
  const user = requireLogin()
  if (!user.avatarBlob) throw blobError(404, { code: 'not_found', message: 'مورد درخواستی پیدا نشد.' })
  return user.avatarBlob
}

async function avatarKind(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  return ''
}

export async function uploadAvatar(file) {
  await delay(200)
  const user = requireLogin()
  if (!file) throw validationError({ avatar: ['فایل عکس لازم است.'] })
  if (file.size > 2 * 1024 * 1024) {
    throw apiError(413, { code: 'file_too_large', message: 'حجم عکس پروفایل باید حداکثر ۲ مگابایت باشد.', max_size_bytes: 2 * 1024 * 1024 })
  }
  const kind = await avatarKind(file)
  if (!kind) throw validationError({ avatar: ['فقط تصویر سالم JPG، PNG یا WebP پذیرفته می‌شود.'] })
  user.avatarBlob = file
  return { has_avatar: true }
}

export async function deleteAvatar() {
  await delay(100)
  const user = requireLogin()
  user.avatarBlob = null
}

export async function getDashboard() {
  await delay(200)
  const user = requireLogin()
  const weekStart = utcDayStart(new Date()) - 6 * 86400_000
  return {
    favorites_count: visibleItems(user, favorites.filter((row) => row.user_id === user.id), 'created_at').length,
    lists_count: personalLists.filter((row) => row.user_id === user.id).length,
    reading_count: visibleItems(user, readingRows.filter((row) => row.user_id === user.id && row.status === 'reading'), 'updated_at').length,
    completed_count: visibleItems(user, readingRows.filter((row) => row.user_id === user.id && row.status === 'completed'), 'updated_at').length,
    reads_this_week: successfulReads(user).filter((event) => new Date(event.created_at).getTime() >= weekStart).length,
  }
}

export async function listFavorites(params = {}) {
  await delay(200)
  const user = requireLogin()
  return paginate(visibleItems(user, favorites.filter((row) => row.user_id === user.id), 'created_at'), params, '/me/favorites/')
}

export async function addFavorite(resourceId) {
  await delay(150)
  const user = requireLogin()
  visibleResource(resourceId, user)
  if (!favorites.some((row) => row.user_id === user.id && row.resource_id === resourceId)) {
    favorites.push({ user_id: user.id, resource_id: resourceId, created_at: new Date().toISOString() })
  }
  return { favorite: true }
}

export async function removeFavorite(resourceId) {
  await delay(150)
  const user = requireLogin()
  visibleResource(resourceId, user)
  const index = favorites.findIndex((row) => row.user_id === user.id && row.resource_id === resourceId)
  if (index >= 0) favorites.splice(index, 1)
}

export async function listReading(params = {}) {
  await delay(200)
  const user = requireLogin()
  if (params.status !== 'reading' && params.status !== 'completed') {
    throw validationError({ status: ['وضعیت باید reading یا completed باشد.'] })
  }
  const rows = readingRows.filter((row) => row.user_id === user.id && row.status === params.status)
  return paginate(visibleItems(user, rows, 'updated_at'), params, '/me/reading/')
}

export async function setReading(resourceId, status) {
  await delay(150)
  const user = requireLogin()
  visibleResource(resourceId, user)
  if (status !== 'reading' && status !== 'completed') {
    throw validationError({ status: ['وضعیت باید reading یا completed باشد.'] })
  }
  const existing = readingRows.find((row) => row.user_id === user.id && row.resource_id === resourceId)
  if (existing) {
    existing.status = status
    existing.updated_at = new Date().toISOString()
  } else {
    readingRows.push({ user_id: user.id, resource_id: resourceId, status, updated_at: new Date().toISOString() })
  }
  return { status }
}

export async function clearReading(resourceId) {
  await delay(150)
  const user = requireLogin()
  visibleResource(resourceId, user)
  const index = readingRows.findIndex((row) => row.user_id === user.id && row.resource_id === resourceId)
  if (index >= 0) readingRows.splice(index, 1)
}

export async function listPersonalLists(params = {}) {
  await delay(200)
  const user = requireLogin()
  const rows = personalLists
    .filter((row) => row.user_id === user.id)
    .sort((a, b) => a.name.localeCompare(b.name, 'fa') || a.id - b.id)
    .map((row) => listPayload(row, user))
  return paginate(rows, params, '/me/lists/')
}

export async function createPersonalList(name) {
  await delay(150)
  const user = requireLogin()
  if (personalLists.filter((row) => row.user_id === user.id).length >= MAX_LISTS) {
    throw validationError({ non_field_errors: ['تعداد فهرست‌های شخصی به سقف رسیده است.'] })
  }
  const cleaned = cleanAccountName(name, 'نام فهرست باید ۱ تا ۱۰۰ نویسه باشد.')
  if (personalLists.some((row) => row.user_id === user.id && row.name_key === cleaned.name_key)) {
    throw validationError({ name: ['فهرستی با این نام از قبل دارید.'] })
  }
  const item = { id: nextListId, user_id: user.id, name: cleaned.name, name_key: cleaned.name_key }
  nextListId += 1
  personalLists.push(item)
  return listPayload(item, user)
}

export async function deletePersonalList(id) {
  await delay(150)
  const user = requireLogin()
  const item = ownList(user, id)
  personalLists.splice(personalLists.indexOf(item), 1)
  for (let index = personalListItems.length - 1; index >= 0; index -= 1) {
    if (personalListItems[index].list_id === item.id) personalListItems.splice(index, 1)
  }
}

export async function listPersonalListResources(id, params = {}) {
  await delay(200)
  const user = requireLogin()
  const item = ownList(user, id)
  const rows = personalListItems.filter((row) => row.list_id === item.id)
  return paginate(visibleItems(user, rows, 'created_at'), params, `/me/lists/${item.id}/resources/`)
}

export async function addListResource(listId, resourceId) {
  await delay(150)
  const user = requireLogin()
  const item = ownList(user, listId)
  visibleResource(resourceId, user)
  if (!personalListItems.some((row) => row.list_id === item.id && row.resource_id === resourceId)) {
    const visibleCount = listPayload(item, user).resources_count
    if (visibleCount >= MAX_LIST_ITEMS) {
      throw validationError({ non_field_errors: ['این فهرست به سقف تعداد منبع رسیده است.'] })
    }
    personalListItems.push({ list_id: item.id, resource_id: resourceId, created_at: new Date().toISOString() })
  }
  return { id: item.id, resource_id: resourceId }
}

export async function removeListResource(listId, resourceId) {
  await delay(150)
  const user = requireLogin()
  const item = ownList(user, listId)
  visibleResource(resourceId, user)
  const index = personalListItems.findIndex((row) => row.list_id === item.id && row.resource_id === resourceId)
  if (index >= 0) personalListItems.splice(index, 1)
}

export async function getReadStats() {
  await delay(200)
  const user = requireLogin()
  const reads = successfulReads(user)
  const today = utcDayStart(new Date())
  const days = []
  for (let offset = 6; offset >= 0; offset -= 1) {
    const start = today - offset * 86400_000
    const end = start + 86400_000
    const date = new Date(start).toISOString().slice(0, 10)
    days.push({
      date,
      reads: reads.filter((event) => {
        const time = new Date(event.created_at).getTime()
        return time >= start && time < end
      }).length,
    })
  }
  return { days }
}

export async function listMyActivity(params = {}) {
  await delay(200)
  const user = requireLogin()
  const rows = usageEvents
    .filter((event) => {
      if (event.user_id !== user.id || !event.success) return false
      const resource = resources.find((item) => item.id === event.resource_id)
      return Boolean(resource && !resource.is_deleted && canSee(resource, user))
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id)
    .map((event) => {
      const resource = resources.find((item) => item.id === event.resource_id)
      return {
        id: event.id,
        kind: event.kind,
        resource: { id: resource.id, title: resource.title },
        created_at: event.created_at,
      }
    })
  return paginate(rows, params, '/me/activity/')
}

export async function listSavedSearches(params = {}) {
  await delay(200)
  const user = requireLogin()
  const rows = savedSearches
    .filter((row) => row.user_id === user.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id)
    .map(searchPayload)
  return paginate(rows, params, '/me/saved-searches/')
}

export async function createSavedSearch(body = {}) {
  await delay(150)
  const user = requireLogin()
  if (savedSearches.filter((row) => row.user_id === user.id).length >= MAX_SAVED_SEARCHES) {
    throw validationError({ non_field_errors: ['تعداد جست‌وجوهای ذخیره‌شده به سقف رسیده است.'] })
  }
  const cleaned = cleanAccountName(body.name, 'نام جست‌وجو باید ۱ تا ۱۰۰ نویسه باشد.')
  if (savedSearches.some((row) => row.user_id === user.id && row.name_key === cleaned.name_key)) {
    throw validationError({ name: ['جست‌وجویی با این نام از قبل دارید.'] })
  }
  const query = cleanSavedQuery(body.query)
  const item = {
    id: nextSearchId,
    user_id: user.id,
    name: cleaned.name,
    name_key: cleaned.name_key,
    query,
    created_at: new Date().toISOString(),
  }
  nextSearchId += 1
  savedSearches.push(item)
  return searchPayload(item)
}

export async function deleteSavedSearch(id) {
  await delay(150)
  const user = requireLogin()
  const item = savedSearches.find((row) => row.id === Number(id) && row.user_id === user.id)
  if (!item) notFound()
  savedSearches.splice(savedSearches.indexOf(item), 1)
}

export async function runSavedSearch(id, params = {}) {
  const user = requireLogin()
  const item = savedSearches.find((row) => row.id === Number(id) && row.user_id === user.id)
  if (!item) notFound()
  return listResources({ ...item.query, page: params.page, page_size: params.page_size })
}
