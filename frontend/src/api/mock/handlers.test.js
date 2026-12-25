import { beforeEach, describe, expect, it } from 'vitest'
import { parseApiError } from '../../utils/errors.js'
import { clearTokens, setTokens } from '../tokens.js'
import * as mock from './handlers.js'
import { librarianScopes, resources, subscriptions, tags, usageEvents, users, categories, grants, plans } from './data.js'

const failure = async (run) => {
  try {
    await run()
  } catch (error) {
    return parseApiError(error)
  }
  throw new Error('انتظار خطا داشتیم ولی خطایی نیامد')
}

async function loginAs(username, password) {
  const data = await mock.login({ username, password })
  setTokens(data)
  return data
}

// وضعیت اولیه‌ی حذف نرم منابع seed (منبع نمونه‌ی حذف‌شده) برای بازگردانی بین تست‌ها
const seededDeletion = new Map(resources.map((resource) => [
  resource.id,
  { is_deleted: Boolean(resource.is_deleted), deleted_at: resource.deleted_at },
]))

// تست‌های قبلی ممکن است منابع را حذف‌نرم‌شده رها کرده باشند؛ فقط منبع نمونه‌ی حذف‌شده باید حذف‌شده بماند.
function resetDeletions() {
  for (const resource of resources) {
    const state = seededDeletion.get(resource.id)
    resource.is_deleted = state ? state.is_deleted : false
    if (state?.deleted_at) resource.deleted_at = state.deleted_at
    else delete resource.deleted_at
  }
}

describe('mock: فهرست منابع (مطابق قرارداد)', () => {
  it('شکل پاسخ: صفحه‌بندی و فیلدهای هر آیتم', async () => {
    const data = await mock.listResources({})
    expect(data).toMatchObject({ page: 1, page_size: 10, total_pages: 2, previous: null })
    expect(data.next).toContain('page=2')
    expect(data.results).toHaveLength(10)
    expect(Object.keys(data.results[0]).sort()).toEqual(
      ['access_policy', 'access_status', 'authors', 'calendar', 'categories', 'cover_image', 'file_type', 'id', 'language', 'publication_year', 'status', 'tags', 'title'].sort(),
    )
    expect(data.results[0].cover_image).toContain('/cover/')
    const cover = await mock.getResourceCover(data.results[0].id)
    expect(cover.size).toBeGreaterThan(100)
  })

  it('هر منبع آرایه categories دارد و category قدیمی حذف شده', async () => {
    const { results } = await mock.listResources({})
    expect(results.every((item) => Array.isArray(item.categories) && item.categories.length > 0)).toBe(true)
    expect(results.some((item) => 'category' in item)).toBe(false)
    expect(results.some((item) => item.categories.length > 1)).toBe(true)
  })

  it('کاربر ناشناس فقط منابع عمومی منتشرشده را می‌بیند (۱۶ از ۲۶)', async () => {
    const data = await mock.listResources({})
    expect(data.count).toBe(16)
    expect(data.results.every((item) => item.status === 'published')).toBe(true)
    expect(data.results.every((item) => ['public'].includes(item.access_policy))).toBe(true)
  })

  it('کتابدار همه ۲۶ منبع را می‌بیند', async () => {
    await loginAs('librarian', 'lib12345')
    expect((await mock.listResources({})).count).toBe(26)
    clearTokens()
  })

  it('صفحه آخر ۶ آیتم دارد و next خالی است', async () => {
    const data = await mock.listResources({ page: 2 })
    expect(data.results).toHaveLength(6)
    expect(data.next).toBeNull()
    expect(data.previous).toContain('page=1')
  })

  it('صفحه فراتر از آخر: 404 (SRCH-13)', async () => {
    expect((await failure(() => mock.listResources({ page: 4 }))).status).toBe(404)
  })

  it('محبوب‌ها اول با مطالعه موفق و بعد با مشاهده صفحه مرتب می‌شوند', async () => {
    const data = await mock.listPopularResources({ page_size: 50 })
    expect(data.results.map((item) => item.title)).toEqual([
      'تاریخ معاصر ایران',
      'فلسفه علم برای همه',
      'مبانی مهندسی نرم‌افزار',
      'شعر و جامعه در قرن بیستم',
    ])
    expect(data.results.every((item) => item.access_policy === 'public' && item.status === 'published')).toBe(true)
    expect(data.results.some((item) => item.title === 'نقد ادبی معاصر')).toBe(false)
    expect(Object.keys(data.results[0]).sort()).toEqual(
      ['access_policy', 'access_status', 'authors', 'calendar', 'categories', 'cover_image', 'file_type', 'id', 'language', 'publication_year', 'status', 'tags', 'title'].sort(),
    )
  })

  it('کاربر واردشده منبع ثبت‌نامی و اشتراکی دیدنی را هم در محبوب‌ها می‌بیند', async () => {
    await loginAs('user', 'user1234')
    const titles = (await mock.listPopularResources({ page_size: 50 })).results.map((item) => item.title)
    expect(titles[0]).toBe('تاریخ معاصر ایران')
    expect(titles).toContain('پایگاه داده‌ها: از صفر تا صد')
    expect(titles).toContain('ریاضیات گسسته')
    expect(titles).not.toContain('نقد ادبی معاصر')
    clearTokens()
  })

  it('صفحه نامعتبر محبوب‌ها 404 است', async () => {
    expect((await failure(() => mock.listPopularResources({ page: 9 }))).status).toBe(404)
  })

  it('page_size پیش‌فرض ۱۰ و حداکثر ۵۰ است', async () => {
    expect((await mock.listResources({ page_size: 500 })).page_size).toBe(50)
    expect((await mock.listResources({ page_size: 5 })).results).toHaveLength(5)
  })

  it('جست‌وجو «ي/ي» و «ك/ک» را یکی می‌گیرد (SRCH-10)', async () => {
    const data = await mock.listResources({ search: 'تاريخ' })
    expect(data.results.map((item) => item.title)).toContain('تاریخ معاصر ایران')
  })

  it('جست‌وجو در نام نویسنده هم انجام می‌شود', async () => {
    const data = await mock.listResources({ search: 'سارا' })
    expect(data.count).toBeGreaterThan(0)
    expect(data.results.every((item) => item.authors.some((author) => author.name.includes('سارا')))).toBe(true)
  })

  it('فیلتر دسته‌بندی: منبعی که این دسته را دارد (حتی اگر چند دسته داشته باشد)', async () => {
    // «فلسفه علم برای همه» هم در فلسفه (۴) و هم علوم پایه (۵) است
    const data = await mock.listResources({ category: 5, page_size: 50 })
    expect(data.results.length).toBeGreaterThan(0)
    expect(data.results.every((item) => item.categories.some((category) => category.id === 5))).toBe(true)
    expect(data.results.some((item) => item.title.startsWith('فلسفه علم'))).toBe(true)
  })

  it('category چندمقداری: رابطه «یا» — اجتماع نتیجه‌های هر دسته', async () => {
    const only = async (category) => (await mock.listResources({ category, page_size: 50 })).results.map((item) => item.id)
    const [history, philosophy] = [await only(2), await only(4)]
    const both = (await mock.listResources({ category: ['2', '4'], page_size: 50 })).results.map((item) => item.id)
    expect(new Set(both)).toEqual(new Set([...history, ...philosophy]))
    expect(both.length).toBeGreaterThan(history.length)
  })

  it('category چندمقداری در لینک next هم تکرار می‌شود', async () => {
    const data = await mock.listResources({ category: ['1', '2', '3'], page_size: 2 })
    expect(data.next).toContain('category=1&category=2&category=3')
  })

  it('فیلترهای مختلف با «و» ترکیب می‌شوند (SRCH-06)', async () => {
    const data = await mock.listResources({ language: 'fa', file_type: 'epub', category: 1, page_size: 50 })
    expect(data.results.length).toBeGreaterThan(0)
    expect(
      data.results.every(
        (item) => item.language === 'fa' && item.file_type === 'epub' && item.categories.some((category) => category.id === 1),
      ),
    ).toBe(true)
  })

  it('نتیجه خالی: count صفر و total_pages صفر (نه خطا)', async () => {
    const data = await mock.listResources({ search: 'zzzz' })
    expect(data).toMatchObject({ count: 0, total_pages: 0, results: [], next: null })
  })

  it('next فیلترها را نگه می‌دارد', async () => {
    const data = await mock.listResources({ search: 'کتاب', page_size: 1 })
    if (data.next) expect(data.next).toContain('search=')
  })

  it('کلیدهای تست خطا: 500، 403 و قطع ارتباط', async () => {
    expect((await failure(() => mock.listResources({ search: '__error__' }))).status).toBe(500)
    expect((await failure(() => mock.listResources({ search: '__forbidden__' }))).status).toBe(403)
    expect((await failure(() => mock.listResources({ search: '__offline__' }))).code).toBe('network_error')
  })
})

describe('mock: وضعیت دسترسی (SRCH-12، ACL)', () => {
  it('ناشناس: فقط منابع عمومی را با دسترسی کامل می‌بیند', async () => {
    const { results } = await mock.listResources({ page_size: 50 })
    const status = (policy) => new Set(results.filter((item) => item.access_policy === policy).map((item) => item.access_status))
    expect(status('public')).toEqual(new Set(['full']))
    expect(status('registered')).toEqual(new Set())
    expect(status('subscription')).toEqual(new Set())
    expect(status('restricted')).toEqual(new Set())
    expect(status('confidential')).toEqual(new Set())
  })

  it('کاربر واردشده: registered ← full، subscription ← none و restricted با grant ← partial', async () => {
    await loginAs('user', 'user1234')
    const { results } = await mock.listResources({ page_size: 50 })
    const status = (policy) => new Set(results.filter((item) => item.access_policy === policy).map((item) => item.access_status))
    expect(status('registered')).toEqual(new Set(['full']))
    expect(status('subscription')).toEqual(new Set(['none']))
    expect(status('restricted')).toEqual(new Set(['partial']))
    expect(status('confidential')).toEqual(new Set())
    clearTokens()
  })

  it('subscriber_demo: منبع اشتراکی full و منبع محرمانه با view_info دیده می‌شود ولی none', async () => {
    await loginAs('subscriber_demo', 'demo1234')
    const { results } = await mock.listResources({ page_size: 50 })
    const find = (id) => results.find((item) => item.id === id)
    expect(find('00000000-0000-4000-8000-000000000007')).toMatchObject({ access_status: 'full' })
    expect(find('00000000-0000-4000-8000-000000000012')).toMatchObject({ access_status: 'none' })
    clearTokens()
  })

  it('فیلتر accessible فقط منابعی را نگه می‌دارد که read یا download دارند', async () => {
    await loginAs('subscriber_demo', 'demo1234')
    const { results } = await mock.listResources({ page_size: 50, accessible: 'true' })
    const ids = results.map((item) => item.id)
    expect(ids).toContain('00000000-0000-4000-8000-000000000007')
    expect(ids).not.toContain('00000000-0000-4000-8000-000000000012')
    clearTokens()
  })

  it('کتابدار به همه سیاست‌ها دسترسی کامل دارد', async () => {
    await loginAs('librarian', 'lib12345')
    const { results } = await mock.listResources({ page_size: 50 })
    expect(results.every((item) => item.access_status === 'full')).toBe(true)
    clearTokens()
  })
})

describe('mock: جزئیات منبع', () => {
  it('شکل پاسخ شامل permissions، files و categories است', async () => {
    const { results } = await mock.listResources({})
    const detail = await mock.getResource(results[0].id)
    expect(detail.permissions).toEqual({ preview: true, read: true, download: true })
    expect(detail.files[0]).toMatchObject({ processing_status: 'ready' })
    expect(Array.isArray(detail.categories)).toBe(true)
    expect(detail).not.toHaveProperty('category')
  })

  it('منبع پیش‌نویس برای ناشناس 404 است (وجودش فاش نمی‌شود)', async () => {
    expect((await failure(() => mock.getResource('00000000-0000-4000-8000-000000000009'))).status).toBe(404)
  })

  it('شناسه ناموجود 404 است', async () => {
    expect((await failure(() => mock.getResource('nope'))).status).toBe(404)
  })

  it('restricted با grant فقط read دیده می‌شود ولی دانلود ندارد', async () => {
    await loginAs('user', 'user1234')
    const detail = await mock.getResource('00000000-0000-4000-8000-000000000010')
    expect(detail.access_status).toBe('partial')
    expect(detail.permissions).toEqual({ preview: true, read: true, download: false })
    clearTokens()
  })

  it('confidential بدون grant معتبر برای کاربر عادی 404 است', async () => {
    await loginAs('user', 'user1234')
    expect((await failure(() => mock.getResource('00000000-0000-4000-8000-000000000012'))).status).toBe(404)
    clearTokens()
  })

  it('منبع subscription برای کاربر عادی دیده می‌شود ولی read/download ندارد', async () => {
    await loginAs('user', 'user1234')
    const detail = await mock.getResource('00000000-0000-4000-8000-000000000007')
    expect(detail.access_status).toBe('none')
    expect(detail.permissions).toEqual({ preview: true, read: false, download: false })
    clearTokens()
  })

  it('منبع subscription برای مهمان 404 است', async () => {
    expect((await failure(() => mock.getResource('00000000-0000-4000-8000-000000000007'))).status).toBe(404)
  })
})


describe('mock: چرخه عمر منبع', () => {
  const resourceId = '00000000-0000-4000-8000-000000000001'

  it('کتابدار می‌تواند منبع منتشرشده را بایگانی کند', async () => {
    await loginAs('librarian', 'lib12345')
    const result = await mock.archiveResource(resourceId)
    expect(result.status).toBe('archived')

    // بازگرداندن وضعیت مشترک Mock برای مستقل ماندن تست‌های بعدی
    await mock.publishResource(resourceId)
    clearTokens()
  })

  it('کتابدار می‌تواند منبع بایگانی‌شده را دوباره منتشر کند', async () => {
    await loginAs('librarian', 'lib12345')
    await mock.archiveResource(resourceId)
    const result = await mock.publishResource(resourceId)
    expect(result.status).toBe('published')
    clearTokens()
  })

  it('انتشار مجدد منبع منتشرشده موفق است', async () => {
    await loginAs('librarian', 'lib12345')
    const result = await mock.publishResource(resourceId)
    expect(result.status).toBe('published')
    clearTokens()
  })

  it('ناشناس اجازه انتشار و بایگانی ندارد', async () => {
    expect((await failure(() => mock.publishResource(resourceId))).status).toBe(401)
    expect((await failure(() => mock.archiveResource(resourceId))).status).toBe(401)
  })

  it('کاربر عادی اجازه انتشار، بایگانی و حذف ندارد', async () => {
    await loginAs('user', 'user1234')
    expect((await failure(() => mock.publishResource(resourceId))).status).toBe(403)
    expect((await failure(() => mock.archiveResource(resourceId))).status).toBe(403)
    expect((await failure(() => mock.deleteResource(resourceId))).status).toBe(403)
    clearTokens()
  })

  it('کتابدار اجازه حذف ندارد', async () => {
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.deleteResource(resourceId))).status).toBe(403)
    clearTokens()
  })

  it('فایل غیرجاری به‌تنهایی برای انتشار کافی نیست', async () => {
    const resource = resources.find(
      (item) => item.id === '00000000-0000-4000-8000-000000000009',
    )
    const originalFiles = resource.files

    try {
      resource.files = originalFiles.map((file) => ({
        ...file,
        is_current: false,
      }))

      await loginAs('librarian', 'lib12345')
      const error = await failure(() => mock.publishResource(resource.id))

      expect(error.status).toBe(400)
      expect(error.fieldErrors.file).toBe('برای انتشار، یک فایل جاری لازم است.')
    } finally {
      resource.files = originalFiles
      clearTokens()
    }
  })

  it('بایگانی منبع پیش‌نویس خطای اعتبارسنجی می‌دهد', async () => {
    await loginAs('librarian', 'lib12345')
    const error = await failure(() => mock.archiveResource(
      '00000000-0000-4000-8000-000000000009',
    ))
    expect(error.status).toBe(400)
    clearTokens()
  })

  it('حذف مدیر نرم است و منبع از دسترس خارج می‌شود', async () => {
    await loginAs('admin', 'admin1234')
    await mock.deleteResource(resourceId)
    expect((await failure(() => mock.getResource(resourceId))).status).toBe(404)
    expect((await mock.listResources({ page_size: 50 })).results.some(
      (item) => item.id === resourceId,
    )).toBe(false)
    clearTokens()
  })
})

describe('mock: جست‌وجوی پیشرفته و حساب (F2/F3)', () => {
  it('in_text متن استخراج‌شده را هم می‌گردد و matched_in می‌دهد', async () => {
    expect((await mock.listResources({ search: 'شناخت' })).count).toBe(0)

    const data = await mock.listResources({ search: 'شناخت', in_text: 'true' })
    expect(data.count).toBe(1)
    expect(data.results[0].matched_in).toEqual(['text'])
  })

  it('بدون in_text فیلد matched_in در آیتم‌ها نیست', async () => {
    const { results } = await mock.listResources({})
    expect(results.every((item) => !('matched_in' in item))).toBe(true)
  })

  it('جست‌وجو در ناشر و توضیحات هم انجام می‌شود (فراداده)', async () => {
    const data = await mock.listResources({ search: 'انتشارات' })
    expect(data.count).toBeGreaterThan(0)
    expect(data.results[0].matched_in).toEqual(['metadata'])
  })

  it('accessible فقط منابعی را می‌دهد که کاربر مجوز خواندن دارد', async () => {
    await loginAs('user', 'user1234')
    const all = await mock.listResources({ page_size: 50 })
    const accessible = await mock.listResources({ accessible: 'true', page_size: 50 })
    expect(accessible.count).toBeLessThan(all.count)
    expect(accessible.results.every((item) => item.access_status !== 'none')).toBe(true)
    clearTokens()
  })

  it('بازه سال فقط منابع همان تقویم را می‌دهد', async () => {
    const data = await mock.listResources({ calendar: 'shamsi', year_from: 1400, year_to: 1402, page_size: 50 })
    expect(data.results.length).toBeGreaterThan(0)
    expect(
      data.results.every(
        (item) => item.calendar === 'shamsi' && item.publication_year >= 1400 && item.publication_year <= 1402,
      ),
    ).toBe(true)
  })

  it('ترتیب عنوان الفبایی است', async () => {
    const data = await mock.listResources({ ordering: 'title', page_size: 50 })
    const titles = data.results.map((item) => item.title)
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b, 'fa')))
  })

  it('me اشتراک‌های کاربر را با وضعیت مؤثر و تازه‌ترین اول می‌دهد', async () => {
    await loginAs('user', 'user1234')
    const profile = await mock.me()
    expect(profile.email).toBe('user@example.com')
    expect(profile.subscriptions.map((item) => item.status)).toEqual(['active', 'expired'])
    expect(profile.subscriptions[0]).toMatchObject({ plan: { id: 1, name: 'طرح ماهانه' } })
    clearTokens()
  })
})

describe('mock: احراز هویت', () => {
  it('ورود با فیلد خالی: خطای هر فیلد', async () => {
    const error = await failure(() => mock.login({}))
    expect(error.status).toBe(400)
    expect(Object.keys(error.fieldErrors).sort()).toEqual(['password', 'username'])
  })

  it('رمز اشتباه: 400 با non_field_errors', async () => {
    const error = await failure(() => mock.login({ username: 'user', password: 'bad' }))
    expect(error.status).toBe(400)
    expect(error.formErrors).toEqual(['نام کاربری یا رمز عبور اشتباه است.'])
  })

  it('بعد از ۵ ورود اشتباه، 429 با retry_after (AUTH-06)', async () => {
    for (let i = 0; i < 5; i += 1) await failure(() => mock.login({ username: 'ali', password: `x${i}` }))
    const error = await failure(() => mock.login({ username: 'ali', password: 'y' }))
    expect(error).toMatchObject({ status: 429, code: 'throttled', retryAfter: 30 })
  })

  it('ورود موفق: access، refresh و کاربر (بدون رمز)', async () => {
    const data = await mock.login({ username: 'librarian', password: 'lib12345' })
    expect(data.access).toBeTruthy()
    expect(data.refresh).toBeTruthy()
    expect(data.user).toEqual({ id: 2, username: 'librarian', role: 'librarian' })
  })

  it('me: با توکن کاربر را می‌دهد و بدون توکن 401', async () => {
    expect((await failure(() => mock.me())).status).toBe(401)
    await loginAs('user', 'user1234')
    expect(await mock.me()).toMatchObject({ username: 'user', role: 'user' })
    clearTokens()
  })

  it('refresh: توکن معتبر access تازه می‌دهد، نامعتبر 401', async () => {
    const { refresh } = await mock.login({ username: 'user', password: 'user1234' })
    expect((await mock.refresh({ refresh })).access).toMatch(/^mock-access-3-/)
    expect((await failure(() => mock.refresh({ refresh: 'bad' }))).status).toBe(401)
  })

  it('ثبت‌نام: خطای هر فیلد (تکراری، ایمیل، رمز کوتاه)', async () => {
    const error = await failure(() => mock.register({ username: 'user', email: 'bad', password: '123' }))
    expect(Object.keys(error.fieldErrors).sort()).toEqual(['email', 'password', 'username'])
  })

  it('ثبت‌نام موفق: 201 با نقش user و بدون رمز', async () => {
    const data = await mock.register({ username: 'newbie', email: 'n@example.com', password: 'abcdefgh' })
    expect(data).toMatchObject({ username: 'newbie', email: 'n@example.com', role: 'user' })
    expect(data).not.toHaveProperty('password')
  })
})

describe('mock: مجوز اختصاصی (بخش ۲ قرارداد ۲.۰)', () => {
  const restrictedId = '00000000-0000-4000-8000-000000000010'

  it('شکل پاسخ عین قرارداد است و هر چهار state دیده می‌شود', async () => {
    await loginAs('admin', 'admin1234')
    const data = await mock.listGrants({})

    expect(data).toMatchObject({ count: 9, page: 1, page_size: 10, total_pages: 1 })
    expect(Object.keys(data.results[0]).sort()).toEqual(
      ['created_at', 'granted_by', 'grantee', 'id', 'operation', 'revoked_at', 'state', 'target', 'valid_from', 'valid_until'].sort(),
    )
    expect(data.results[0].grantee).toMatchObject({ type: 'user', id: 3, name: 'user' })
    expect(data.results[0].target).toMatchObject({ type: 'resource', id: restrictedId, name: 'مقدمه‌ای بر منطق' })
    expect([...new Set(data.results.map((item) => item.state))].sort()).toEqual(
      ['active', 'expired', 'revoked', 'scheduled'],
    )
    clearTokens()
  })

  it('فقط مدیر: کتابدار ۴۰۳ و مهمان ۴۰۱ می‌گیرد', async () => {
    expect((await failure(() => mock.listGrants({}))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.listGrants({}))).status).toBe(403)
    clearTokens()
  })

  it('قاعده «یکی از کاربر یا گروه، یکی از منبع یا دسته» ← 400', async () => {
    await loginAs('admin', 'admin1234')
    const bothGrantee = await failure(() =>
      mock.createGrant({ user_id: 3, group_id: 1, resource_id: restrictedId, operation: 'read' }),
    )
    expect(bothGrantee.status).toBe(400)
    expect(bothGrantee.formErrors.join(' ')).toContain('کاربر یا گروه')

    const bothTarget = await failure(() =>
      mock.createGrant({ user_id: 3, resource_id: restrictedId, category_id: 1, operation: 'read' }),
    )
    expect(bothTarget.formErrors.join(' ')).toContain('منبع یا دسته')
    clearTokens()
  })

  it('فیلتر شناسه نامعتبر ← 400 زیر همان کلید، مثل _int_param بک‌اند', async () => {
    await loginAs('admin', 'admin1234')

    const badUser = await failure(() => mock.listGrants({ user: 'abc' }))
    expect(badUser).toMatchObject({ status: 400, code: 'validation_error' })
    expect(badUser.fieldErrors.user).toBeTruthy()

    const badCategory = await failure(() => mock.listGrants({ category: '1.5' }))
    expect(badCategory.fieldErrors.category).toBeTruthy()

    const badResource = await failure(() => mock.listGrants({ resource: 'not-a-uuid' }))
    expect(badResource.fieldErrors.resource).toBeTruthy()

    // شناسه معتبر فیلتر می‌کند
    const ok = await mock.listGrants({ user: '3' })
    expect(ok.results.every((item) => item.grantee.id === 3)).toBe(true)
    clearTokens()
  })

  it('پایان اعتبار گذشته و عملیات نامعتبر ← 400 زیر همان کلید', async () => {
    await loginAs('admin', 'admin1234')
    const past = await failure(() =>
      mock.createGrant({ user_id: 3, resource_id: restrictedId, operation: 'read', valid_until: '2020-01-01T00:00:00Z' }),
    )
    expect(past.fieldErrors.valid_until).toBeTruthy()

    const badOperation = await failure(() =>
      mock.createGrant({ user_id: 3, resource_id: restrictedId, operation: 'write' }),
    )
    expect(badOperation.fieldErrors.operation).toBeTruthy()
    clearTokens()
  })

  it('مجوز یکسان لغونشده ← 409 already_exists با grant_id', async () => {
    await loginAs('admin', 'admin1234')
    const error = await failure(() =>
      mock.createGrant({ user_id: 3, resource_id: restrictedId, operation: 'read' }),
    )
    // بک‌اند شناسه را رشته می‌فرستد
    expect(error).toMatchObject({ status: 409, code: 'already_exists', data: { grant_id: '3' } })
    clearTokens()
  })

  it('اعطا و لغو: ۲۰۱ با state فعال، سپس revoke که دوباره هم ۲۰۰ می‌دهد', async () => {
    await loginAs('admin', 'admin1234')
    const otherResource = '00000000-0000-4000-8000-000000000011'
    const created = await mock.createGrant({
      user_id: 3,
      resource_id: otherResource,
      operation: 'download',
      // تاریخ نسبت به حالا، تا تست با گذشت زمان نشکند
      valid_until: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    })
    expect(created).toMatchObject({ operation: 'download', state: 'active', revoked_at: null })
    expect(created.grantee).toMatchObject({ type: 'user', name: 'user' })
    expect(created.target).toMatchObject({ type: 'resource' })

    const revoked = await mock.revokeGrant(created.id)
    expect(revoked.state).toBe('revoked')
    expect(revoked.revoked_at).toBeTruthy()
    expect((await mock.revokeGrant(created.id)).state).toBe('revoked')

    const listed = await mock.listGrants({ state: 'revoked' })
    expect(listed.results.some((item) => item.id === created.id)).toBe(true)
    clearTokens()
  })

  it('لغو مجوز ناموجود ← 404', async () => {
    await loginAs('admin', 'admin1234')
    expect((await failure(() => mock.revokeGrant(9999))).status).toBe(404)
    clearTokens()
  })
})

describe('mock: فهرست کاربران (بخش ۳ قرارداد ۲.۰)', () => {
  it('فقط مدیر، با شکل فیلدهای قرارداد', async () => {
    expect((await failure(() => mock.listUsers({}))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.listUsers({}))).status).toBe(403)

    await loginAs('admin', 'admin1234')
    const data = await mock.listUsers({})
    expect(Object.keys(data.results[0]).sort()).toEqual(
      ['date_joined', 'email', 'id', 'is_active', 'last_login', 'role', 'scope_restricted', 'username'].sort(),
    )
    // تست‌های پیشین ممکن است کاربر تازه‌ای ثبت کرده باشند
    expect(data.results.map((item) => item.username)).toEqual(
      expect.arrayContaining(['admin', 'librarian', 'user']),
    )
    clearTokens()
  })

  it('ترتیب مثل بک‌اند است: -date_joined و بعد -id', async () => {
    await loginAs('admin', 'admin1234')
    const data = await mock.listUsers({ page_size: 50 })
    const dates = data.results.map((item) => item.date_joined)
    const defined = dates.filter(Boolean)
    expect(defined).toEqual([...defined].sort().reverse())
    // کاربر بدون تاریخ عضویت آخر می‌آید
    const firstNull = dates.indexOf(null)
    if (firstNull !== -1) expect(dates.slice(firstNull).every((value) => value === null)).toBe(true)
    const ids = data.results.map((item) => item.id)
    for (let i = 1; i < ids.length; i += 1) {
      if (dates[i] && dates[i] === dates[i - 1]) expect(ids[i]).toBeLessThan(ids[i - 1])
    }
    // قدیمی‌ترین عضو آخر می‌آید (حساب superuser)، پیش از کاربرهای بدون تاریخ
    expect(data.results.map((item) => item.username)).toContain('superadmin')
    clearTokens()
  })

  it('فیلتر role و is_active نامعتبر ← ۴۰۰ زیر همان کلید', async () => {
    await loginAs('admin', 'admin1234')
    const role = await failure(() => mock.listUsers({ role: 'boss' }))
    expect(role.status).toBe(400)
    expect(role.fieldErrors.role).toBeTruthy()

    const active = await failure(() => mock.listUsers({ is_active: 'maybe' }))
    expect(active.status).toBe(400)
    expect(active.fieldErrors.is_active).toBeTruthy()
    clearTokens()
  })
})

describe('mock: ساخت و تغییر کاربر (بخش ۳ قرارداد ۲.۰)', () => {
  it('ساخت: ۲۰۱ با فیلدهای قرارداد و بدون رمز', async () => {
    await loginAs('admin', 'admin1234')
    const created = await mock.createUser({
      username: 'cataloger',
      email: 'cataloger@example.com',
      password: 'catalog123',
      role: 'librarian',
    })
    expect(created).toMatchObject({ username: 'cataloger', role: 'librarian', is_active: true })
    expect(Object.keys(created).sort()).toEqual(
      ['date_joined', 'email', 'id', 'is_active', 'last_login', 'role', 'scope_restricted', 'username'].sort(),
    )
    expect(created).not.toHaveProperty('password')
    clearTokens()
  })

  it('ساخت مدیر و ورودی نامعتبر ← ۴۰۰', async () => {
    await loginAs('admin', 'admin1234')
    const asAdmin = await failure(() =>
      mock.createUser({ username: 'boss', email: 'boss@example.com', password: 'password12', role: 'admin' }),
    )
    expect(asAdmin.status).toBe(400)
    expect(asAdmin.fieldErrors.role).toBeTruthy()

    const duplicate = await failure(() =>
      mock.createUser({ username: 'librarian', email: 'other@example.com', password: 'password12', role: 'user' }),
    )
    expect(duplicate.fieldErrors.username).toBeTruthy()
    clearTokens()
  })

  it('تغییر حساب خود مدیر و حساب superuser ← ۴۰۰', async () => {
    await loginAs('admin', 'admin1234')

    const self = await failure(() => mock.updateUser(1, { is_active: false }))
    expect(self.status).toBe(400)
    expect(self.formErrors.join(' ')).toContain('حساب خودش')

    // شناسه‌ی ثابت نه: داده‌های نمونه عوض می‌شوند؛ حساب را با نام کاربری پیدا می‌کنیم
    const superuserId = users.find((item) => item.username === 'superadmin').id
    const superuser = await failure(() => mock.updateUser(superuserId, { role: 'librarian' }))
    expect(superuser.status).toBe(400)
    expect(superuser.formErrors.join(' ')).toContain('مدیر ارشد')
    clearTokens()
  })

  it('تغییر نقش و غیرفعال/فعال‌کردن: ۲۰۰ با همان شکل پاسخ', async () => {
    await loginAs('admin', 'admin1234')

    const demoted = await mock.updateUser(2, { role: 'user' })
    expect(demoted).toMatchObject({ id: 2, role: 'user', is_active: true })

    const inactive = await mock.updateUser(2, { is_active: false })
    expect(inactive.is_active).toBe(false)

    const listed = await mock.listUsers({ is_active: 'false' })
    expect(listed.results.map((item) => item.username)).toContain('librarian')

    const active = await mock.updateUser(2, { role: 'librarian', is_active: true })
    expect(active).toMatchObject({ role: 'librarian', is_active: true })
    clearTokens()
  })

  it('is_active متنی مثل DRF خوانده می‌شود و مقدار نامعتبر ۴۰۰ زیر is_active می‌دهد', async () => {
    await loginAs('admin', 'admin1234')

    const byString = await mock.updateUser(3, { is_active: 'false' })
    expect(byString.is_active).toBe(false)
    const back = await mock.updateUser(3, { is_active: 'true' })
    expect(back.is_active).toBe(true)

    const invalid = await failure(() => mock.updateUser(3, { is_active: 'maybe' }))
    expect(invalid.status).toBe(400)
    expect(invalid.fieldErrors.is_active).toBeTruthy()
    clearTokens()
  })

  it('قواعد نام کاربری و ایمیل مثل بک‌اند: طول، نویسه‌های مجاز و iexact', async () => {
    await loginAs('admin', 'admin1234')

    const short = await failure(() =>
      mock.createUser({ username: 'ab', email: 'ab@example.com', password: 'password12', role: 'user' }),
    )
    expect(short.fieldErrors.username).toBeTruthy()

    const badChars = await failure(() =>
      mock.createUser({ username: 'bad name', email: 'bad@example.com', password: 'password12', role: 'user' }),
    )
    expect(badChars.fieldErrors.username).toBeTruthy()

    const upperEmail = await failure(() =>
      mock.createUser({ username: 'fresh1', email: 'ADMIN@EXAMPLE.COM', password: 'password12', role: 'user' }),
    )
    expect(upperEmail.fieldErrors.email).toBe('این ایمیل قبلاً ثبت شده است.')

    const pacman = await mock.createUser({
      username: 'کاربر.تازه', email: 'taze@example.com', password: 'catalog123', role: 'user',
    })
    expect(pacman.username).toBe('کاربر.تازه')
    clearTokens()
  })

  it('رمز با قواعد validate_password بک‌اند بررسی می‌شود و پیام انگلیسی است', async () => {
    await loginAs('admin', 'admin1234')

    const short = await failure(() =>
      mock.createUser({ username: 'shortpw', email: 'shortpw@example.com', password: 'abc123', role: 'user' }),
    )
    expect(short.fieldErrors.password).toBe(
      'This password is too short. It must contain at least 8 characters.',
    )

    // رمز تمام‌عددى که در فهرست رایج جنگو نیست
    const numeric = await failure(() =>
      mock.createUser({ username: 'numpw', email: 'numpw@example.com', password: '84213755', role: 'user' }),
    )
    expect(numeric.fieldErrors.password).toBe('This password is entirely numeric.')

    const common = await failure(() =>
      mock.createUser({ username: 'commonpw', email: 'commonpw@example.com', password: 'password12', role: 'user' }),
    )
    expect(common.fieldErrors.password).toBe('This password is too common.')

    const strong = await mock.createUser({
      username: 'strongpw', email: 'strongpw@example.com', password: 'catalog123', role: 'user',
    })
    expect(strong.username).toBe('strongpw')
    clearTokens()
  })

  it('بدنه‌ی خالی پیام بک‌اند را می‌دهد', async () => {
    await loginAs('admin', 'admin1234')
    const empty = await failure(() => mock.updateUser(2, {}))
    expect(empty.status).toBe(400)
    expect(empty.formErrors.join(' ')).toContain('حداقل یکی از role یا is_active')
    clearTokens()
  })

  it('کاربر ناموجود ← ۴۰۴ و کتابدار ۴۰۳', async () => {
    await loginAs('admin', 'admin1234')
    expect((await failure(() => mock.updateUser(9999, { role: 'user' }))).status).toBe(404)
    clearTokens()

    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.createUser({ username: 'x', email: 'x@example.com', password: 'password12', role: 'user' }))).status).toBe(403)
    clearTokens()
  })
})

describe('mock: شبیه‌سازی مجوز و اشتراک برای access_status', () => {
  const subscriptionId = '00000000-0000-4000-8000-000000000007'
  const confidentialId = '00000000-0000-4000-8000-000000000012'

  it('subscriber_demo با اشتراک فعال پوشش‌دهنده: full', async () => {
    await loginAs('subscriber_demo', 'demo1234')
    const detail = await mock.getResource(subscriptionId)
    expect(detail.access_status).toBe('full')
    expect(detail.permissions).toEqual({ preview: true, read: true, download: true })
    clearTokens()
  })

  it('subscriber_demo با grant فقط view_info: دیده می‌شود ولی none', async () => {
    await loginAs('subscriber_demo', 'demo1234')
    const detail = await mock.getResource(confidentialId)
    expect(detail.access_status).toBe('none')
    expect(detail.permissions).toEqual({ preview: false, read: false, download: false })
    clearTokens()
  })

  it('restricted_demo با grant فقط read: partial', async () => {
    await loginAs('restricted_demo', 'demo1234')
    const detail = await mock.getResource(confidentialId)
    expect(detail.access_status).toBe('partial')
    expect(detail.permissions).toEqual({ preview: true, read: true, download: false })
    clearTokens()
  })

  it('restricted_demo بدون اشتراک پوشش‌دهنده: subscription دیده می‌شود ولی none', async () => {
    await loginAs('restricted_demo', 'demo1234')
    const detail = await mock.getResource(subscriptionId)
    expect(detail.access_status).toBe('none')
    expect(detail.permissions).toEqual({ preview: true, read: false, download: false })
    clearTokens()
  })

  it('restricted_demo با دو grant جدا read و download روی یک منبع محرمانه: full', async () => {
    await loginAs('restricted_demo', 'demo1234')
    const detail = await mock.getResource('00000000-0000-4000-8000-000000000025')
    expect(detail.access_status).toBe('full')
    expect(detail.permissions).toEqual({ preview: true, read: true, download: true })
    clearTokens()
  })

  it('اشتراک فعال، منبع محرمانه بدون grant را باز نمی‌کند: 404', async () => {
    await loginAs('subscriber_demo', 'demo1234')
    expect((await failure(() => mock.getResource('00000000-0000-4000-8000-000000000025'))).status).toBe(404)
    clearTokens()
  })

  it('مجوز گروهی روی یک دسته، منبع restricted همان دسته را برای عضو گروه باز می‌کند', async () => {
    // subscriber_demo عضو گروه «پژوهشگران» (id 1) است و مجوز ۴ برای همین گروه روی دسته ۴ (فلسفه) است
    await loginAs('subscriber_demo', 'demo1234')
    const detail = await mock.getResource('00000000-0000-4000-8000-000000000010')
    expect(detail.access_status).toBe('partial')
    expect(detail.permissions).toEqual({ preview: true, read: true, download: false })
    clearTokens()

    // کاربری که عضو آن گروه نیست، همان منبع را نمی‌بیند
    await loginAs('restricted_demo', 'demo1234')
    expect((await failure(() => mock.getResource('00000000-0000-4000-8000-000000000010'))).status).toBe(404)
    clearTokens()
  })

  it('مرز انقضا: اشتراکی که پایانش دقیقاً «الان» است دیگر پوشش نمی‌دهد', async () => {
    const now = new Date().toISOString()
    const expired = {
      id: 999,
      user_id: 5,
      plan_id: 3,
      status: 'active',
      start_date: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
      end_date: now,
    }
    subscriptions.push(expired)
    try {
      await loginAs('restricted_demo', 'demo1234')
      // منبع اشتراکی دیده می‌شود ولی چون اشتراک پوشش‌دهنده منقضی است، دسترسی none می‌شود
      const detail = await mock.getResource('00000000-0000-4000-8000-000000000007')
      expect(detail.access_status).toBe('none')
      expect(detail.permissions).toEqual({ preview: true, read: false, download: false })
    } finally {
      subscriptions.splice(subscriptions.indexOf(expired), 1)
      clearTokens()
    }
  })
})

describe('mock: سابقه عملیات (بخش ۴ قرارداد ۲.۰)', () => {
  it('فقط مدیر: مهمان ۴۰۱ و کتابدار ۴۰۳', async () => {
    expect((await failure(() => mock.listActivity({}))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.listActivity({}))).status).toBe(403)
    clearTokens()
  })

  it('شکل پاسخ و ترتیب تازه‌ترین اول است؛ actor خالی null می‌ماند', async () => {
    await loginAs('admin', 'admin1234')
    const data = await mock.listActivity({ page_size: 50 })

    expect(Object.keys(data.results[0]).sort()).toEqual(
      ['action', 'actor', 'created_at', 'id', 'note', 'result', 'target_id', 'target_type'].sort(),
    )
    expect(data.results[0].created_at).toBe('2026-12-13T09:20:00Z')
    expect(data.results[0].actor).toMatchObject({ id: 1, username: 'admin' })

    const times = data.results.map((item) => item.created_at)
    expect(times).toEqual([...times].sort().reverse())

    const system = data.results.find((item) => item.action === 'file.extract')
    expect(system.actor).toBeNull()
    clearTokens()
  })

  it('action نام کامل یا پیشوند با نقطه را می‌پذیرد', async () => {
    await loginAs('admin', 'admin1234')
    expect((await mock.listActivity({ action: 'resource.publish' })).count).toBe(2)
    expect((await mock.listActivity({ action: 'resource.' })).count).toBe(5)
    // پیشوند بدون نقطه، نام کامل حساب می‌شود
    expect((await mock.listActivity({ action: 'resource' })).count).toBe(0)
    clearTokens()
  })

  it('فیلتر actor، result و بازه‌ی from/to (هر دو شامل)', async () => {
    await loginAs('admin', 'admin1234')

    expect((await mock.listActivity({ result: 'failure' })).count).toBe(2)
    expect((await mock.listActivity({ actor: '2' })).count).toBe(3)

    const day = await mock.listActivity({ from: '2026-12-12', to: '2026-12-12' })
    expect(day.count).toBe(4)
    expect(day.results.every((item) => item.created_at.startsWith('2026-12-12'))).toBe(true)

    const untilOnly = await mock.listActivity({ to: '2026-12-07' })
    expect(untilOnly.count).toBe(3)
    expect(
      untilOnly.results.every((item) => new Date(item.created_at) <= new Date('2026-12-07T23:59:59.999Z')),
    ).toBe(true)
    clearTokens()
  })

  it('بازه‌ی برعکس و مقدار نامعتبر ۴۰۰ زیر همان کلید می‌دهد', async () => {
    await loginAs('admin', 'admin1234')

    const reversed = await failure(() =>
      mock.listActivity({ from: '2026-12-13', to: '2026-12-01' }),
    )
    expect(reversed.status).toBe(400)
    expect(reversed.fieldErrors.to).toBeTruthy()

    expect((await failure(() => mock.listActivity({ result: 'ok' }))).fieldErrors.result).toBeTruthy()
    expect((await failure(() => mock.listActivity({ actor: 'admin' }))).fieldErrors.actor).toBeTruthy()
    expect((await failure(() => mock.listActivity({ from: 'bad-date' }))).fieldErrors.from).toBeTruthy()
    clearTokens()
  })

  it('action با قالب نادرست ۴۰۰ زیر action می‌دهد، مثل بک‌اند', async () => {
    await loginAs('admin', 'admin1234')

    const upper = await failure(() => mock.listActivity({ action: 'RESOURCE' }))
    expect(upper.status).toBe(400)
    expect(upper.fieldErrors.action).toBeTruthy()

    expect((await failure(() => mock.listActivity({ action: 'resource publish' }))).fieldErrors.action).toBeTruthy()
    expect((await failure(() => mock.listActivity({ action: '1resource' }))).fieldErrors.action).toBeTruthy()
    expect((await failure(() => mock.listActivity({ action: 'a'.repeat(101) }))).fieldErrors.action).toBeTruthy()
    clearTokens()
  })

  it('فیلتر target_type و target_id با «و» کار می‌کند، مثل بک‌اند', async () => {
    await loginAs('admin', 'admin1234')

    expect((await mock.listActivity({ target_type: 'user' })).count).toBe(4)
    expect((await mock.listActivity({ target_type: 'user', target_id: '3' })).count).toBe(3)
    expect((await mock.listActivity({ target_id: '3' })).count).toBe(3)
    expect((await mock.listActivity({ target_type: 'resource', target_id: '3' })).count).toBe(0)
    expect((await mock.listActivity({ target_id: '999' })).count).toBe(0)
    clearTokens()
  })

  it('actor و طول target_type/target_id خارج از دامنه ۴۰۰ زیر همان کلید می‌دهد', async () => {
    await loginAs('admin', 'admin1234')

    // ۲۰ نویسه، بیشتر از سقف ۱۹ نویسه‌ی bigint در بک‌اند
    expect((await failure(() => mock.listActivity({ actor: '9'.repeat(20) }))).fieldErrors.actor).toBeTruthy()
    // ۱۹ نویسه ولی بزرگ‌تر از BIGINT_MAX
    expect((await failure(() => mock.listActivity({ actor: '9999999999999999999' }))).fieldErrors.actor).toBeTruthy()
    expect((await failure(() => mock.listActivity({ actor: '-1' }))).fieldErrors.actor).toBeTruthy()

    expect((await failure(() =>
      mock.listActivity({ target_type: 'a'.repeat(51) }),
    )).fieldErrors.target_type).toBeTruthy()
    expect((await failure(() =>
      mock.listActivity({ target_id: 'a'.repeat(65) }),
    )).fieldErrors.target_id).toBeTruthy()
    clearTokens()
  })
})

describe('mock: تشخیص منبع مشابه و تعارض ویرایش', () => {
  it('enforces access, validates the timestamp and rejects a stale write after publishing', async () => {
    expect((await failure(() => mock.listSimilarResources({ title: 'منبع' }))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    const initialResources = [...resources]

    try {
      expect((await failure(() => mock.listSimilarResources())).status).toBe(400)
      const created = await mock.createResource({ title: 'منبع آزمون تعارض ۴۶' })
      expect(created).toMatchObject({ warnings: [], status: 'draft' })
      expect((await failure(() => mock.updateResource(created.id, { title: 'ویرایش' }))).fieldErrors.updated_at).toBeTruthy()
      expect((await failure(() => mock.updateResource(created.id, { updated_at: 'invalid' }))).fieldErrors.updated_at).toBeTruthy()

      await mock.uploadResourceFile(created.id, { name: 'sample.pdf' })
      const beforePublish = await mock.getResource(created.id)
      await mock.publishResource(created.id)
      const published = await mock.getResource(created.id)
      const stale = await failure(() => mock.updateResource(created.id, {
        title: 'عنوان ردشده',
        updated_at: beforePublish.updated_at,
      }))
      expect(stale).toMatchObject({
        status: 409, code: 'edit_conflict', data: { current_updated_at: published.updated_at },
      })
      expect((await mock.getResource(created.id)).title).toBe(created.title)
      const updated = await mock.updateResource(created.id, { updated_at: published.updated_at, title: 'عنوان تازه' })
      expect(updated).toMatchObject({ title: 'عنوان تازه', warnings: [] })
      expect(updated.updated_at).not.toBe(published.updated_at)
    } finally {
      resources.splice(0, resources.length, ...initialResources)
      clearTokens()
    }
  })

  it('uses the same normalized matches for the endpoint and write warnings', async () => {
    await loginAs('librarian', 'lib12345')
    const initialResources = [...resources]
    try {
      const first = await mock.createResource({ title: 'كِتاب—آزمون', isbn: '۱۲۳-۴۵۶' })
      const second = await mock.createResource({ title: 'کتاب آزمون', isbn: '123 456' })
      const matches = await mock.listSimilarResources({ title: second.title, isbn: second.isbn, exclude: second.id })
      const match = { id: first.id, title: first.title, status: 'draft' }
      expect(matches).toEqual({ title_matches: [match], isbn_matches: [match] })
      expect(second.warnings).toMatchObject([
        { code: 'similar_title', resource_ids: [first.id] },
        { code: 'similar_isbn', resource_ids: [first.id] },
      ])
      const updated = await mock.updateResource(second.id, { title: 'عنوان دیگر', updated_at: second.updated_at })
      expect(updated.warnings).toMatchObject([{ code: 'similar_isbn', resource_ids: [first.id] }])
    } finally {
      resources.splice(0, resources.length, ...initialResources)
      clearTokens()
    }
  })
})

describe('mock: فهرست منابع پنل', () => {
  it('includes the mock creator and seeded extraction metadata', async () => {
    await loginAs('librarian', 'lib12345')
    try {
      const { results } = await mock.listPanelResources({ extraction: 'done' })
      expect(results).toEqual([expect.objectContaining({
        created_by: { id: 2, username: 'librarian' },
        file_type: 'epub',
        files: [expect.objectContaining({ extraction_status: 'done', extracted_at: expect.any(String) })],
      })])
    } finally {
      clearTokens()
    }
  })

  it('matches normalized title and authors and applies both file filters to a current version', async () => {
    expect((await failure(() => mock.listPanelResources())).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    const initialResources = [...resources]

    try {
      const row = {
        created_at: '2026-12-09T10:00:00Z',
        updated_at: '2026-12-09T10:00:00Z',
        id: '00000000-0000-4000-8000-000000000046',
        title: 'كِتاب‌هاى آزمایش ۱۴۰۳',
        authors: [{ id: 1, name: 'علي رضايى' }],
        status: 'archived',
        access_policy: 'restricted',
        files: [
          { id: 1, version_id: 20, uploaded_at: '2026-12-09T12:00:00Z', file_type: 'pdf', extraction_status: 'pending', is_current: false },
          { id: 3, version_id: 10, uploaded_at: '2026-12-09T11:00:00Z', file_type: 'epub', extraction_status: 'pending', is_current: true },
          { id: 2, version_id: 15, uploaded_at: '2026-12-09T10:00:00Z', file_type: 'pdf', extraction_status: 'done', is_current: true },
        ],
      }
      const noCurrent = { ...row, id: '00000000-0000-4000-8000-000000000047', files: row.files.slice(0, 1) }
      resources.push(row, noCurrent, { ...row, id: 'deleted-panel-resource', is_deleted: true })
      const filters = { search: 'کتابهای 1403 رضا', status: 'archived', access_policy: 'restricted' }
      const matches = await mock.listPanelResources({ ...filters, file_type: 'pdf', extraction: 'done' })
      expect(matches).toMatchObject({
        count: 1,
        results: [{ id: row.id, file_type: 'epub', files: [{ id: 2, extraction_status: 'done' }, { id: 3 }] }],
      })
      // In a timestamp tie, compare version ids rather than file ids or array position.
      row.files[2].uploaded_at = row.files[1].uploaded_at
      row.files.reverse()
      const tied = await mock.listPanelResources({ ...filters, file_type: 'pdf', extraction: 'done' })
      expect(tied.results[0].file_type).toBe('pdf')
      expect((await mock.listPanelResources({ ...filters, file_type: 'pdf', extraction: 'pending' })).results).toEqual([])
      expect((await mock.listPanelResources({ ...filters, extraction: 'no_file' })).results).toMatchObject([
        { id: noCurrent.id, file_type: null, files: [] },
      ])
      expect((await failure(() => mock.listPanelResources({ extraction: 'ready' }))).fieldErrors.extraction).toBeTruthy()
    } finally {
      resources.splice(0, resources.length, ...initialResources)
      clearTokens()
    }
  })

  it('requeues a current file extraction and rejects a fresh processing one', async () => {
    const target = resources.find((item) => !item.is_deleted && item.files?.length)
    const initialFiles = target.files.map((file) => ({ ...file }))
    const file = target.files.find((item) => item.is_current !== false)

    expect((await failure(() => mock.requestExtraction(target.id, file.id))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    try {
      file.extraction_status = 'failed'
      file.extraction_error = 'خطا'
      expect(await mock.requestExtraction(target.id, file.id)).toEqual({
        id: file.id,
        extraction_status: 'pending',
      })
      expect(file).toMatchObject({ extraction_status: 'pending', extraction_error: '' })

      file.extraction_status = 'processing'
      file.extraction_started_at = new Date().toISOString()
      expect(await failure(() => mock.requestExtraction(target.id, file.id))).toMatchObject({
        status: 409,
        code: 'already_processing',
      })

      // processing کهنه (بیشتر از ۳۰ دقیقه) مثل بک‌اند دوباره در صف می‌رود
      file.extraction_started_at = new Date(Date.now() - 31 * 60 * 1000).toISOString()
      expect(await mock.requestExtraction(target.id, file.id)).toEqual({
        id: file.id,
        extraction_status: 'pending',
      })
      expect(file.extraction_status).toBe('pending')
      expect(file.extraction_started_at).toBeNull()

      // processing بدون زمان شروع هم کهنه حساب می‌شود
      file.extraction_status = 'processing'
      file.extraction_started_at = null
      expect((await mock.requestExtraction(target.id, file.id)).extraction_status).toBe('pending')

      expect((await failure(() => mock.requestExtraction(target.id, 999999))).status).toBe(404)
    } finally {
      target.files = initialFiles
      clearTokens()
    }
  })
})

describe('mock: حدود اختیار کتابدار (F15، بخش ۵ قرارداد ۲.۱)', () => {
  const resourceId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const snapshotScopes = () => librarianScopes.map((item) => ({ ...item, category_ids: [...item.category_ids] }))

  it('scope endpoints, فهرست کاربران و /auth/me', async () => {
    const initialScopes = snapshotScopes()
    try {
      await loginAs('librarian_scoped', 'lib12345')
      const profile = await mock.me()
      expect(profile.scope_restricted).toBe(true)
      expect(profile.scope_categories).toEqual([{ id: 1, name: 'ادبیات' }])

      await loginAs('admin', 'admin1234')
      expect(await mock.getUserScope(7)).toEqual({
        restricted: true,
        categories: [{ id: 1, name: 'ادبیات' }],
      })
      expect(await mock.getUserScope(2)).toEqual({ restricted: false, categories: [] })

      const usersPage = await mock.listUsers({ page_size: 50 })
      const rows = Object.fromEntries(usersPage.results.map((item) => [item.username, item]))
      expect(rows.librarian.scope_restricted).toBe(false)
      expect(rows.librarian_scoped.scope_restricted).toBe(true)
      expect(rows.admin.scope_restricted).toBeNull()
      expect(rows.user.scope_restricted).toBeNull()

      const nonLibrarian = await failure(() => mock.getUserScope(3))
      expect(nonLibrarian.status).toBe(400)
      expect(nonLibrarian.formErrors.join(' ')).toContain('کتابدار')

      const badCategory = await failure(() =>
        mock.updateUserScope(7, { restricted: true, category_ids: [999] }),
      )
      expect(badCategory.status).toBe(400)
      expect(badCategory.fieldErrors.category_ids).toBeTruthy()

      const changed = await mock.updateUserScope(7, { restricted: true, category_ids: [2] })
      expect(changed).toEqual({ restricted: true, categories: [{ id: 2, name: 'تاریخ' }] })
      const cleared = await mock.updateUserScope(7, { restricted: false, category_ids: [2] })
      expect(cleared).toEqual({ restricted: false, categories: [] })
    } finally {
      librarianScopes.splice(0, librarianScopes.length, ...initialScopes)
      clearTokens()
    }
  })

  it('تغییر نقش کتابدار، محدوده‌ی او را پاک می‌کند', async () => {
    const initialScopes = snapshotScopes()
    const scopedUser = users.find((item) => item.id === 7)
    try {
      await loginAs('admin', 'admin1234')
      const changed = await mock.updateUser(7, { role: 'user' })
      expect(changed.scope_restricted).toBeNull()
      expect(librarianScopes.some((item) => item.user_id === 7)).toBe(false)
      const back = await mock.updateUser(7, { role: 'librarian' })
      expect(back.scope_restricted).toBe(false)
    } finally {
      scopedUser.role = 'librarian'
      scopedUser.is_active = true
      librarianScopes.splice(0, librarianScopes.length, ...initialScopes)
      clearTokens()
    }
  })

  it('کتابدار محدودشده فقط منابع محدوده را مدیریت می‌کند و بیرون محدوده ۴۰۳/۴۰۴ است', async () => {
    const initialResources = [...resources]
    const initialScopes = snapshotScopes()
    try {
      await loginAs('librarian_scoped', 'lib12345')

      // منبع منتشرشده‌ی عمومی بیرون محدوده: دیده می‌شود ولی مدیریت نمی‌شود
      const outside = await mock.getResource(resourceId(2))
      expect(outside.can_manage).toBe(false)
      const editOutside = await failure(() =>
        mock.updateResource(resourceId(2), { title: 'تغییر', updated_at: outside.updated_at }),
      )
      expect(editOutside.status).toBe(403)
      expect(editOutside.message).toBe('این منبع در محدوده‌ی مدیریت شما نیست.')
      expect((await failure(() => mock.publishResource(resourceId(2)))).status).toBe(403)

      // پیش‌نویس بیرون محدوده ۴۰۴ است
      expect((await failure(() => mock.getResource(resourceId(9)))).status).toBe(404)
      expect((await failure(() => mock.updateResource(resourceId(9), { title: 'x', updated_at: new Date().toISOString() }))).status).toBe(404)

      // منبع داخل محدوده (دسته‌ی ادبیات) مدیریت‌شدنی است
      const inside = await mock.getResource(resourceId(5))
      expect(inside.can_manage).toBe(true)

      // پنل فقط منابع مدیریت‌شدنی را می‌دهد
      const panel = await mock.listPanelResources({ page_size: 50 })
      expect(panel.results.length).toBeGreaterThan(0)
      expect(panel.results.every((item) => item.can_manage === true)).toBe(true)
      expect(panel.results.some((item) => item.id === resourceId(5))).toBe(true)
      expect(panel.results.some((item) => item.id === resourceId(2))).toBe(false)

      // فهرست عمومی: اجتماع منابع مدیریت‌شدنی و منتشرشده‌های قابل‌دیدن
      const list = await mock.listResources({ page_size: 50 })
      const ids = list.results.map((item) => item.id)
      expect(ids).toContain(resourceId(5))
      expect(ids).toContain(resourceId(18))
      expect(ids).toContain(resourceId(2))
      expect(ids).not.toContain(resourceId(9))

      // ساخت با دسته‌ی بیرون محدوده ۴۰۰؛ با زیرشاخه‌ی محدوده مجاز است
      const rejected = await failure(() =>
        mock.createResource({ title: 'بیرون', category_ids: [2] }),
      )
      expect(rejected.status).toBe(400)
      expect(rejected.fieldErrors.category_ids).toBeTruthy()
      const created = await mock.createResource({ title: 'داخل', category_ids: [6] })
      expect(created.can_manage).toBe(true)
      const ownEmptied = await mock.updateResource(created.id, {
        category_ids: [],
        updated_at: created.updated_at,
      })
      expect(ownEmptied.categories).toEqual([])

      // دسته‌ی بیرون که از قبل روی منبع است می‌ماند؛ افزودن بیرونی و خروج از محدوده ۴۰۰ است
      const stamp = new Date().toISOString()
      const temp = {
        id: '00000000-0000-4000-8000-000000000099',
        title: 'منبع محدوده',
        authors: [],
        categories: [
          { id: 1, name: 'ادبیات' },
          { id: 2, name: 'تاریخ' },
        ],
        status: 'published',
        access_policy: 'public',
        created_by: { id: 2, username: 'librarian' },
        created_at: stamp,
        updated_at: stamp,
        files: [],
        file_type: 'pdf',
      }
      resources.unshift(temp)
      const kept = await mock.updateResource(temp.id, {
        title: 'منبع محدوده',
        category_ids: [1, 2],
        updated_at: temp.updated_at,
      })
      expect(kept.categories.map((item) => item.id).sort()).toEqual([1, 2])

      const addedOutside = await failure(() =>
        mock.updateResource(temp.id, {
          category_ids: [1, 2, 3],
          updated_at: kept.updated_at,
        }),
      )
      expect(addedOutside.status).toBe(400)
      expect(addedOutside.fieldErrors.category_ids).toBeTruthy()
      const emptiedScope = await failure(() =>
        mock.updateResource(temp.id, { category_ids: [2], updated_at: kept.updated_at }),
      )
      expect(emptiedScope.status).toBe(400)
      expect(emptiedScope.fieldErrors.category_ids).toBeTruthy()
      const removedOutside = await mock.updateResource(temp.id, {
        category_ids: [1],
        updated_at: kept.updated_at,
      })
      expect(removedOutside.categories.map((item) => item.id)).toEqual([1])
    } finally {
      resources.splice(0, resources.length, ...initialResources)
      librarianScopes.splice(0, librarianScopes.length, ...initialScopes)
      clearTokens()
    }
  })
})
describe('mock: دسته‌بندی و برچسب (بخش ۱ قرارداد ۲.۱)', () => {
  beforeEach(() => clearTokens())

  it('جست‌وجوی عمومی برچسب: آرایه ساده، مرتب، حداکثر ۵۰', async () => {
    const list = await mock.listTags({})
    expect(Array.isArray(list)).toBe(true)
    expect(list.length).toBeGreaterThan(0)
    expect(Object.keys(list[0]).sort()).toEqual(['id', 'name'])
    const names = list.map((tag) => tag.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'fa')))
    expect((await mock.listTags({ search: 'آموزش' })).map((tag) => tag.name)).toContain('آموزشی')
    expect(await mock.listTags({ search: 'ناموجود' })).toEqual([])
  })

  it('پنل دسته و برچسب فقط برای مدیر است', async () => {
    expect((await failure(() => mock.listPanelCategories())).status).toBe(401)
    expect((await failure(() => mock.listPanelTags())).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.listPanelCategories())).status).toBe(403)
    expect((await failure(() => mock.listPanelTags())).status).toBe(403)
    expect((await failure(() => mock.createPanelCategory({ name: 'x' }))).status).toBe(403)
    await loginAs('user', 'user1234')
    expect((await failure(() => mock.listPanelTags())).status).toBe(403)
    clearTokens()
  })

  it('درخت و شمارش‌ها: parent آبجکت، children_count و resources_count مستقیم', async () => {
    await loginAs('admin', 'admin1234')
    const data = await mock.listPanelCategories({ page_size: 50 })
    expect(data.count).toBe(categories.length)
    const byName = Object.fromEntries(data.results.map((row) => [row.name, row]))
    expect(byName['رمان'].parent).toEqual({ id: 1, name: 'ادبیات' })
    expect(byName['ادبیات'].parent).toBeNull()
    expect(byName['ادبیات'].children_count).toBeGreaterThanOrEqual(2)
    // شمارش منابع فقط مستقیم است؛ منبعی که در «رمان» است در شمارش «ادبیات» نمی‌آید
    expect(byName['ادبیات'].resources_count).toBe(
      resources.filter((r) => !r.is_deleted && r.categories.some((c) => c.id === 1)).length,
    )
    const tagsPage = await mock.listPanelTags({ page_size: 50 })
    expect(tagsPage.results.every((row) => Object.keys(row).sort().join(',') === 'id,name,resources_count')).toBe(true)
    clearTokens()
  })

  it('نام تکراری با هر املا زیر name و عمق/حلقه زیر parent_id رد می‌شود', async () => {
    await loginAs('admin', 'admin1234')
    const added = []
    const created = await mock.createPanelCategory({ name: 'کتاب آزمون' })
    added.push(created)
    expect(created.name).toBe('کتاب آزمون')
    for (const name of ['کتاب آزمون', 'كتاب آزمون', 'ک‌تاب آزمون', '  کتاب آزمون  ']) {
      const err = await failure(() => mock.createPanelCategory({ name }))
      expect(err.status).toBe(400)
      expect(err.fieldErrors.name).toBeTruthy()
    }
    for (const name of ['', '   ', 'x'.repeat(101), '\u200c']) {
      const err = await failure(() => mock.createPanelCategory({ name }))
      expect(err.status).toBe(400)
      expect(err.fieldErrors.name).toBeTruthy()
    }

    const root = await mock.createPanelCategory({ name: 'سطح یک آزمون' })
    const child = await mock.createPanelCategory({ name: 'سطح دو آزمون', parent_id: root.id })
    const grand = await mock.createPanelCategory({ name: 'سطح سه آزمون', parent_id: child.id })
    added.push(root, child, grand)
    const deep = await failure(() => mock.createPanelCategory({ name: 'سطح چهار آزمون', parent_id: grand.id }))
    expect(deep.status).toBe(400)
    expect(deep.fieldErrors.parent_id).toBeTruthy()
    const missing = await failure(() => mock.createPanelCategory({ name: 'بی‌والد آزمون', parent_id: 999999 }))
    expect(missing.fieldErrors.parent_id).toBeTruthy()
    const cycle = await failure(() => mock.updatePanelCategory(root.id, { parent_id: grand.id }))
    expect(cycle.status).toBe(400)
    expect(cycle.fieldErrors.parent_id).toBeTruthy()
    expect((await mock.updatePanelCategory(child.id, { parent_id: null })).parent).toBeNull()
    try {
      for (const cat of [...added].reverse()) await mock.deletePanelCategory(cat.id)
    } finally {
      clearTokens()
    }
  })

  it('حذف دسته‌ی در حال استفاده ۴۰۹ in_use با usage کامل می‌دهد و پیوندها را نگه می‌دارد', async () => {
    await loginAs('admin', 'admin1234')
    const parent = await mock.createPanelCategory({ name: 'والد در استفاده' })
    const child = await mock.createPanelCategory({ name: 'فرزند در استفاده', parent_id: parent.id })
    const tag = await mock.createPanelTag({ name: 'برچسب آزمون حذف' })
    expect(tag.resources_count).toBe(0)

    try {
      // فرزند
      const withChild = await failure(() => mock.deletePanelCategory(parent.id))
      expect(withChild.status).toBe(409)
      expect(withChild.code).toBe('in_use')
      expect(withChild.data.usage).toEqual({
        children: 1, resources: 0, plans: 0, grants: 0, librarians: 0,
      })

      // منبع، طرح، مجوز فعال
      const resource = resources.find((item) => !item.is_deleted)
      resource.categories.push({ id: child.id, name: child.name })
      const planIndex = plans.length
      plans.push({ id: 99, name: 'طرح آزمون', is_active: true, category_ids: [child.id], resource_ids: [] })
      grants.push({
        id: 999, user_id: 3, group_id: null, resource_id: null, category_id: child.id,
        operation: 'read', valid_from: null, valid_until: null, revoked_at: null,
        granted_by: 1, created_at: new Date().toISOString(),
      })
      try {
        const inUse = await failure(() => mock.deletePanelCategory(child.id))
        expect(inUse.status).toBe(409)
        expect(inUse.code).toBe('in_use')
        expect(inUse.data.usage).toEqual({
          children: 0, resources: 1, plans: 1, grants: 1, librarians: 0,
        })
        expect(Object.keys(inUse.data.usage).sort()).toEqual(
          ['children', 'grants', 'librarians', 'plans', 'resources'],
        )
      } finally {
        resource.categories = resource.categories.filter((item) => item.id !== child.id)
        plans.splice(planIndex, 1)
        grants.pop()
      }

      // حذف بدون وابستگی موفق است
      await mock.deletePanelCategory(child.id)
      await mock.deletePanelCategory(parent.id)
      expect(categories.some((item) => item.id === parent.id || item.id === child.id)).toBe(false)
    } finally {
      await mock.deletePanelTag(tag.id)
      clearTokens()
    }
  })

  it('حذف دسته با منبع حذف‌شده یا مجوز لغوشده مجاز است', async () => {
    await loginAs('admin', 'admin1234')
    const cat = await mock.createPanelCategory({ name: 'دسته با وابستگی غیرفعال' })
    const resource = resources.find((item) => !item.is_deleted)
    const before = resource.categories.slice()
    try {
      resource.categories.push({ id: cat.id, name: cat.name })
      resource.is_deleted = true
      const grant = {
        id: 998, user_id: 3, group_id: null, resource_id: null, category_id: cat.id,
        operation: 'read', valid_from: null, valid_until: null, revoked_at: new Date().toISOString(),
        granted_by: 1, created_at: new Date().toISOString(),
      }
      grants.push(grant)
      await mock.deletePanelCategory(cat.id)
      expect(categories.some((item) => item.id === cat.id)).toBe(false)
      expect(resource.categories.some((item) => item.id === cat.id)).toBe(false)
      expect(grants.some((item) => item.id === grant.id)).toBe(false)
    } finally {
      resource.is_deleted = false
      resource.categories = before
      clearTokens()
    }
  })

  it('برچسب: شمارش منابع حذف‌نشده و حذف پیوند از همه‌ی منابع', async () => {
    await loginAs('admin', 'admin1234')
    const tag = await mock.createPanelTag({ name: 'برچسب آزمون پیوند' })
    const live = resources.find((item) => !item.is_deleted)
    const gone = resources.find((item) => item.id !== live.id)
    const beforeLive = live.tag_ids.slice()
    const beforeGone = gone.tag_ids.slice()
    const goneDeleted = gone.is_deleted
    try {
      live.tag_ids.push(tag.id)
      gone.is_deleted = true
      gone.tag_ids.push(tag.id)

      const rows = await mock.listPanelTags({ page_size: 50 })
      const row = rows.results.find((item) => item.id === tag.id)
      expect(row.resources_count).toBe(1)
      const dup = await failure(() => mock.createPanelTag({ name: 'برچسب آزمون پيوند' }))
      expect(dup.fieldErrors.name).toBeTruthy()
      await mock.updatePanelTag(tag.id, { name: 'برچسب آزمون تغییر' })
      await mock.deletePanelTag(tag.id)
      expect(tags.some((item) => item.id === tag.id)).toBe(false)
      expect(live.tag_ids).not.toContain(tag.id)
      expect(gone.tag_ids).not.toContain(tag.id)
    } finally {
      live.tag_ids = beforeLive
      gone.is_deleted = goneDeleted
      gone.tag_ids = beforeGone
      clearTokens()
    }
  })

  it('برچسب منبع: tag_ids در ساخت/ویرایش، خطای شناسه ناموجود و فیلتر tag با «یا»', async () => {
    await loginAs('librarian', 'lib12345')
    const created = await mock.createResource({ title: 'کتاب برچسب آزمون', tag_ids: [2, 1] })
    try {
      expect(created.tags).toEqual([
        { id: 1, name: 'آموزشی' },
        { id: 2, name: 'تاریخی' },
      ])
      const bad = await failure(() => mock.createResource({ title: 'نامعتبر', tag_ids: [999999] }))
      expect(bad.status).toBe(400)
      expect(bad.fieldErrors.tag_ids).toBeTruthy()

      const updated = await mock.updateResource(created.id, { tag_ids: [2], updated_at: created.updated_at })
      expect(updated.tags).toEqual([{ id: 2, name: 'تاریخی' }])
      const kept = await mock.updateResource(created.id, { title: 'کتاب برچسب آزمون ۲', updated_at: updated.updated_at })
      expect(kept.tags).toEqual([{ id: 2, name: 'تاریخی' }])
      const cleared = await mock.updateResource(created.id, { tag_ids: [], updated_at: kept.updated_at })
      expect(cleared.tags).toEqual([])

      const byTag = await mock.listResources({ tag: 2, page_size: 50 })
      expect(byTag.results.every((item) => item.tags.some((tag) => tag.id === 2))).toBe(true)
      const either = await mock.listResources({ tag: [1, 2], page_size: 50 })
      const only1 = await mock.listResources({ tag: 1, page_size: 50 })
      const only2 = await mock.listResources({ tag: 2, page_size: 50 })
      expect(new Set(either.results.map((item) => item.id))).toEqual(
        new Set([...only1.results, ...only2.results].map((item) => item.id)),
      )
      expect((await failure(() => mock.listResources({ tag: 'abc' }))).fieldErrors.tag).toBeTruthy()
    } finally {
      const index = resources.findIndex((item) => item.id === created.id)
      if (index >= 0) resources.splice(index, 1)
      clearTokens()
    }
  })
})


describe('mock: پیشنهاد عبارت (بخش ۷ قرارداد ۲.۱)', () => {
  beforeEach(() => {
    clearTokens()
    resetDeletions()
  })

  it('اعتبارسنجی q و limit و شکل پاسخ', async () => {
    expect((await failure(() => mock.suggestResources({ q: 'ا' }))).fieldErrors.q).toBeTruthy()
    expect((await failure(() => mock.suggestResources({ q: '،،' }))).fieldErrors.q).toBeTruthy()
    expect((await failure(() => mock.suggestResources({ q: 'x'.repeat(101) }))).fieldErrors.q).toBeTruthy()
    expect((await failure(() => mock.suggestResources({ q: 'تار', limit: '0' }))).fieldErrors.limit).toBeTruthy()
    expect((await failure(() => mock.suggestResources({ q: 'تار', limit: 'abc' }))).fieldErrors.limit).toBeTruthy()

    const result = await mock.suggestResources({ q: 'تار', limit: 100 })
    expect(result.query).toBe('تار')
    expect(Object.keys(result).sort()).toEqual(['corrections', 'query', 'related'])
    expect(result.related.length).toBeLessThanOrEqual(10)
    expect(result.related.every((row) => Object.keys(row).sort().join(',') === 'text,type')).toBe(true)
  })

  it('related با پیشوند آخرین کلمه، نوع‌ها و اصلاح ثابت غلط', async () => {
    const data = await mock.suggestResources({ q: 'تاریخ معاصر' })
    expect(data.related[0]).toEqual({ text: 'تاریخ معاصر ایران', type: 'title' })
    expect(data.corrections).toEqual([])

    expect((await mock.suggestResources({ q: 'سارا' })).related).toContainEqual({
      text: 'سارا محمدی',
      type: 'author',
    })
    expect((await mock.suggestResources({ q: 'کلید' })).related).toContainEqual({
      text: 'کلیدواژه',
      type: 'keyword',
    })

    const corrected = await mock.suggestResources({ q: 'تاریح معاصر' })
    expect(corrected.query).toBe('تاریح معاصر')
    expect(corrected.corrections).toEqual([{ text: 'تاریخ معاصر', source: 'title' }])

    const missing = await mock.suggestResources({ q: 'ناموجود' })
    expect(missing.corrections).toEqual([])
    expect(missing.related).toEqual([])
  })

  it('پیش‌نویس و محرمانه برای مهمان پیشنهاد نمی‌شود ولی مدیر می‌بیند', async () => {
    const guestDraft = await mock.suggestResources({ q: 'Learning' })
    expect(guestDraft.related.some((row) => row.text === 'Learning React Step by Step')).toBe(false)
    expect((await mock.suggestResources({ q: 'نقد ادبی' })).related).toEqual([])

    await loginAs('admin', 'admin1234')
    expect((await mock.suggestResources({ q: 'Learning' })).related).toContainEqual({
      text: 'Learning React Step by Step',
      type: 'title',
    })
    expect((await mock.suggestResources({ q: 'نقد ادبی' })).related).toContainEqual({
      text: 'نقد ادبی معاصر',
      type: 'title',
    })
  })
})

describe('mock: گزارش‌ها (بخش ۶ قرارداد ۲.۱)', () => {
  beforeEach(() => {
    clearTokens()
    // تست‌های قبلی ممکن است منبعی را حذف‌نرم‌شده رها کرده باشند؛ گزارش وضعیت منابع زنده را می‌شمارد.
    resetDeletions()
  })

  it('نمای کلی شکل درست، تعریف‌ها و شمارش‌های بدون تداخل دارد', async () => {
    await loginAs('admin', 'admin1234')
    const data = await mock.reportOverview({})
    expect(Object.keys(data).sort()).toEqual(
      ['definitions', 'range', 'resources', 'subscriptions', 'usage', 'users'].sort(),
    )
    expect(Object.keys(data.usage).sort()).toEqual(
      ['active_users', 'downloads', 'failed_downloads', 'failed_reads', 'page_views', 'reads'].sort(),
    )
    expect(data.usage).toEqual({
      page_views: 8,
      reads: 3,
      downloads: 4,
      failed_reads: 1,
      failed_downloads: 1,
      active_users: 2,
    })
    expect(data.definitions.page_views).toContain('به دریافت فایل ربطی ندارد')
    expect(Object.keys(data.definitions).sort()).toEqual(Object.keys(data.usage).sort())
    expect(data.resources.total).toBe(26)
    expect(data.users.total).toBe(users.length)
    expect(data.users.by_role.admin + data.users.by_role.librarian + data.users.by_role.user).toBe(data.users.total)
    expect(data.resources.by_status).toEqual({ draft: 2, published: 23, archived: 1 })
    const span = Date.parse(data.range.to) - Date.parse(data.range.from)
    expect(Math.abs(span - 30 * 86400000)).toBeLessThan(5000)
    expect(data.roles).toBeUndefined()
    expect(JSON.stringify(data)).not.toMatch(/@example\.com|username/)
  })

  it('بازه: to بدون ساعت تا پایان روز UTC و خطاها زیر کلید درست', async () => {
    await loginAs('admin', 'admin1234')
    expect((await mock.reportOverview({ to: '2026-12-09' })).range).toEqual({
      from: '2026-11-10T00:00:00Z',
      to: '2026-12-09T23:59:59Z',
    })
    expect(
      (await mock.reportOverview({ from: '2024-01-01', to: '2024-12-31' })).range,
    ).toEqual({ from: '2024-01-01T00:00:00Z', to: '2024-12-31T23:59:59Z' })

    const reversed = await failure(() => mock.reportOverview({ from: '2026-12-10', to: '2026-12-09' }))
    expect(reversed.status).toBe(400)
    expect(reversed.fieldErrors.to).toBeTruthy()

    const tooWide = await failure(() => mock.reportOverview({ from: '2024-01-01', to: '2025-01-01' }))
    expect(tooWide.fieldErrors.to).toBeTruthy()

    const noTo = await failure(() => mock.reportOverview({ from: '2020-01-01' }))
    expect(noTo.fieldErrors.from).toBeTruthy()

    const badDate = await failure(() => mock.reportOverview({ to: '2026-13-45' }))
    expect(badDate.fieldErrors.to).toBeTruthy()

    const badTime = await failure(() => mock.reportOverview({ from: '2026-12-09T25:00:00Z' }))
    expect(badTime.fieldErrors.from).toBeTruthy()
  })

  it('پرمراجعه‌ترین منابع: شاخص، limit، ترتیب و نتیجه‌ی خالی', async () => {
    await loginAs('admin', 'admin1234')
    const downloads = await mock.reportTopResources({ metric: 'download' })
    expect(downloads.metric).toBe('download')
    expect(downloads.results.map((row) => [row.title, row.count])).toEqual([
      ['تاریخ معاصر ایران', 2],
      ['مبانی مهندسی نرم‌افزار', 1],
      ['نقد ادبی معاصر', 1],
    ])
    expect(Object.keys(downloads.results[0]).sort()).toEqual(['count', 'id', 'status', 'title'])
    expect(Object.keys(downloads.definitions)).toEqual(['downloads'])
    expect(downloads.definitions.downloads).toContain('دیدن صفحه‌ی منبع دانلود حساب نمی‌شود')

    const limited = await mock.reportTopResources({ metric: 'page_view', limit: 1 })
    expect(limited.results).toHaveLength(1)
    expect(limited.results[0].count).toBe(2)
    expect(Object.keys(limited.definitions)).toEqual(['page_views'])

    const empty = await mock.reportTopResources({ metric: 'read', from: '2020-01-01', to: '2020-01-01' })
    expect(empty.results).toEqual([])

    const noMetric = await failure(() => mock.reportTopResources({}))
    expect(noMetric.fieldErrors.metric).toBeTruthy()
    expect((await failure(() => mock.reportTopResources({ metric: 'x' }))).fieldErrors.metric).toBeTruthy()
    expect((await failure(() => mock.reportTopResources({ metric: 'read', limit: 'abc' }))).fieldErrors.limit).toBeTruthy()
    expect((await failure(() => mock.reportTopResources({ metric: 'read', limit: '0' }))).fieldErrors.limit).toBeTruthy()
  })

  it('فقط مدیر گزارش را می‌بیند', async () => {
    expect((await failure(() => mock.reportOverview({}))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.reportOverview({}))).status).toBe(403)
    expect((await failure(() => mock.reportTopResources({ metric: 'read' }))).status).toBe(403)
  })
})

describe('mock: حذف دائمی منابع (F14، بخش ۳ قرارداد ۲.۱)', () => {
  it('فقط مدیر فهرست حذف‌شده‌ها را با deleted_at می‌بیند', async () => {
    expect((await failure(() => mock.listPanelResources({ deleted: 'true' }))).status).toBe(401)
    await loginAs('librarian', 'lib12345')
    expect((await failure(() => mock.listPanelResources({ deleted: 'true' }))).status).toBe(403)
    expect((await failure(() => mock.listPanelResources({ deleted: 'بله' }))).status).toBe(400)
    await loginAs('admin', 'admin1234')
    try {
      const deleted = await mock.listPanelResources({ deleted: 'true' })
      expect(deleted.results.length).toBeGreaterThan(0)
      expect(deleted.results.every((row) => typeof row.deleted_at === 'string')).toBe(true)
      expect(deleted.results.some((row) => row.id === '00000000-0000-4000-8000-000000000999')).toBe(true)
      const active = await mock.listPanelResources({})
      expect(active.results.every((row) => !('deleted_at' in row))).toBe(true)
      expect((await mock.listPanelResources({ deleted: 'false' })).count).toBe(active.count)
      expect((await mock.listPanelResources({ deleted: 'true', search: 'منبع' })).count).toBe(1)
    } finally {
      clearTokens()
    }
  })

  it('حذف دائمی: تأیید عنوان، 409 برای منبع فعال، نقش‌ها و پاک‌شدن وابستگی‌ها', async () => {
    await loginAs('admin', 'admin1234')
    const initialResources = [...resources]
    const created = await mock.createResource({ title: 'منبع آزمون حذف دائمی' })
    const grant = {
      id: 9999, user_id: 3, group_id: null, resource_id: created.id, category_id: null,
      operation: 'read', valid_from: null, valid_until: null, revoked_at: null,
      granted_by: 1, created_at: new Date().toISOString(),
    }
    const event = {
      id: 9999, resource_id: created.id, kind: 'read', success: true, user_id: 3,
      created_at: new Date().toISOString(),
    }
    const plan = plans[0]
    const planIds = plan.resource_ids
    try {
      grants.push(grant)
      usageEvents.push(event)
      plan.resource_ids = [...(planIds || []), created.id]

      const notDeleted = await failure(() => mock.permanentlyDeleteResource(created.id, created.title))
      expect(notDeleted).toMatchObject({ status: 409, code: 'not_deleted' })

      await mock.deleteResource(created.id)
      const wrong = await failure(() => mock.permanentlyDeleteResource(created.id, 'عنوان دیگر'))
      expect(wrong.status).toBe(400)
      expect(wrong.fieldErrors.confirm_title).toBeTruthy()
      const empty = await failure(() => mock.permanentlyDeleteResource(created.id, '   '))
      expect(empty.fieldErrors.confirm_title).toBeTruthy()
      expect((await failure(() => mock.permanentlyDeleteResource('missing-id', created.title))).status).toBe(404)

      const result = await mock.permanentlyDeleteResource(created.id, `  ${created.title}  `)
      expect(result).toEqual({ id: created.id, removed_files: 0, failed_files: 0 })
      expect(resources.some((item) => item.id === created.id)).toBe(false)
      expect(grants.some((item) => item.id === grant.id)).toBe(false)
      expect(usageEvents.some((item) => item.id === event.id)).toBe(false)
      expect(plan.resource_ids).not.toContain(created.id)
      const deletedPage = await mock.listPanelResources({ deleted: 'true', page_size: 50 })
      expect(deletedPage.results.some((row) => row.id === created.id)).toBe(false)

      await loginAs('librarian', 'lib12345')
      expect((await failure(() => mock.permanentlyDeleteResource(created.id, created.title))).status).toBe(403)
      clearTokens()
      expect((await failure(() => mock.permanentlyDeleteResource(created.id, created.title))).status).toBe(401)
    } finally {
      resources.splice(0, resources.length, ...initialResources)
      plan.resource_ids = planIds
      for (let index = grants.length - 1; index >= 0; index -= 1) {
        if (grants[index].id === grant.id) grants.splice(index, 1)
      }
      for (let index = usageEvents.length - 1; index >= 0; index -= 1) {
        if (usageEvents[index].id === event.id) usageEvents.splice(index, 1)
      }
      clearTokens()
    }
  })
})
