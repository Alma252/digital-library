// ساخت پارامترهای فهرست منابع از URL، طبق بخش ۷ قرارداد ۲.۰.
// مقدارهای نامعتبر به سرور نمی‌روند و پیام خطا برای نمایش در فیلترها برمی‌گردد.

import { normalizeFa } from './normalizeFa.js'

export const FILTER_KEYS = [
  'search',
  'language',
  'file_type',
  'calendar',
  'year_from',
  'year_to',
  'in_text',
  'accessible',
  'ordering',
]

export const ORDERING_VALUES = [
  'relevance',
  '-created_at',
  'created_at',
  'title',
  '-title',
  'publication_year',
  '-publication_year',
]

export const CALENDAR_VALUES = ['shamsi', 'gregorian']

const MIN_SEARCH = 2
const MAX_SEARCH = 100

// ورودی کاربر ← عدد، یا null اگر عدد نباشد
function yearValue(raw) {
  if (raw === null || raw === '') return { value: null, invalid: false }
  const number = Number(normalizeFa(String(raw)).trim())
  if (!Number.isInteger(number) || number < 1 || number > 2200) return { value: null, invalid: true }
  return { value: number, invalid: false }
}

/**
 * از searchParams آدرس، پارامترهای معتبر درخواست و خطاهای فیلتر را می‌سازد.
 * errors: { search, calendar, year, yearRange, ordering } — پیام فارسی برای نمایش.
 */
export function buildResourceParams(searchParams) {
  const params = {}
  const errors = {}

  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  if (page > 1) params.page = page

  // search: حداقل ۲ و حداکثر ۱۰۰ نویسه، بعد از نرمال‌سازی
  const rawSearch = (searchParams.get('search') || '').trim()
  const search = normalizeFa(rawSearch)
  if (rawSearch) {
    if (search.length < MIN_SEARCH) errors.search = 'برای جست‌وجو حداقل ۲ نویسه لازم است.'
    else if (search.length > MAX_SEARCH) errors.search = 'عبارت جست‌وجو حداکثر ۱۰۰ نویسه است.'
    else params.search = rawSearch
  }
  const hasSearch = Boolean(params.search)

  const categories = searchParams.getAll('category').filter(Boolean)
  if (categories.length > 0) params.category = categories

  const language = searchParams.get('language') || ''
  if (language) params.language = language

  const fileType = searchParams.get('file_type') || ''
  if (fileType) params.file_type = fileType

  const rawCalendar = searchParams.get('calendar') || ''
  const calendar = CALENDAR_VALUES.includes(rawCalendar) ? rawCalendar : ''
  if (rawCalendar && !calendar) errors.calendar = 'تقویم نامعتبر است.'

  // سال‌ها فقط با تقویم معنا دارند و از بازه بیرون نمی‌روند
  const from = yearValue(searchParams.get('year_from'))
  const to = yearValue(searchParams.get('year_to'))
  if (from.invalid || to.invalid) {
    errors.year = 'سال باید عددی بین ۱ و ۲۲۰۰ باشد.'
  } else if (from.value !== null && to.value !== null && from.value > to.value) {
    errors.yearRange = 'سال شروع باید کوچک‌تر از سال پایان باشد.'
  } else if ((from.value !== null || to.value !== null) && !calendar) {
    errors.calendar = 'برای فیلتر سال، تقویم را انتخاب کنید.'
  }

  if (calendar && !errors.calendar) params.calendar = calendar
  if (from.value !== null && !errors.year && !errors.yearRange && !errors.calendar) params.year_from = from.value
  if (to.value !== null && !errors.year && !errors.yearRange && !errors.calendar) params.year_to = to.value

  // in_text فقط با عبارت جست‌وجوی معتبر
  if (hasSearch && searchParams.get('in_text') === 'true') params.in_text = 'true'
  if (searchParams.get('accessible') === 'true') params.accessible = 'true'

  const rawOrdering = searchParams.get('ordering') || ''
  if (rawOrdering) {
    if (!ORDERING_VALUES.includes(rawOrdering)) errors.ordering = 'ترتیب انتخابی معتبر نیست.'
    else if (rawOrdering === 'relevance' && !hasSearch) errors.ordering = 'مرتب‌سازی بر اساس مرتبط‌بودن فقط با جست‌وجو کار می‌کند.'
    else if ((rawOrdering === 'publication_year' || rawOrdering === '-publication_year') && !params.calendar)
      errors.ordering = 'مرتب‌سازی بر اساس سال فقط با تقویم کار می‌کند.'
    else params.ordering = rawOrdering
  }

  return { params, errors }
}
