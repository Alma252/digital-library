import { describe, expect, it } from 'vitest'
import { buildResourceParams } from './searchParams.js'

const build = (query) => buildResourceParams(new URLSearchParams(query))

describe('پارامترهای جست‌وجوی پیشرفته (F3)', () => {
  it('جست‌وجوی یک‌نویسه‌ای فرستاده نمی‌شود و پیام می‌دهد', () => {
    const { params, errors } = build('search=ا')
    expect(params.search).toBeUndefined()
    expect(errors.search).toContain('۲ نویسه')
  })

  it('جست‌وجوی معتبر با in_text فرستاده می‌شود', () => {
    expect(build('search=تاریخ&in_text=true').params).toMatchObject({ search: 'تاریخ', in_text: 'true' })
  })

  it('in_text بدون عبارت جست‌وجو فرستاده نمی‌شود', () => {
    expect(build('in_text=true').params.in_text).toBeUndefined()
  })

  it('سال بدون تقویم: خطا و بدون پارامتر سال', () => {
    const { params, errors } = build('year_from=1390')
    expect(errors.calendar).toBeTruthy()
    expect(params.year_from).toBeUndefined()
  })

  it('سال شروع بزرگ‌تر از سال پایان: خطا', () => {
    expect(build('calendar=shamsi&year_from=1400&year_to=1390').errors.yearRange).toBeTruthy()
  })

  it('بازه سال معتبر با تقویم فرستاده می‌شود', () => {
    expect(build('calendar=shamsi&year_from=1390&year_to=1400').params).toMatchObject({
      calendar: 'shamsi',
      year_from: 1390,
      year_to: 1400,
    })
  })

  it('سال با ارقام فارسی هم پذیرفته می‌شود', () => {
    expect(build('calendar=shamsi&year_from=۱۳۹۰').params.year_from).toBe(1390)
  })

  it('سال غیرعددی خطا می‌دهد', () => {
    expect(build('calendar=shamsi&year_from=abc').errors.year).toBeTruthy()
  })

  it('ترتیب مرتبط‌بودن بدون جست‌وجو پذیرفته نمی‌شود', () => {
    const { params, errors } = build('ordering=relevance')
    expect(params.ordering).toBeUndefined()
    expect(errors.ordering).toBeTruthy()
  })

  it('ترتیب سال فقط با تقویم پذیرفته می‌شود', () => {
    expect(build('ordering=-publication_year').params.ordering).toBeUndefined()
    expect(build('calendar=gregorian&ordering=-publication_year').params.ordering).toBe('-publication_year')
  })

  it('ترتیب ناشناخته خطا می‌دهد', () => {
    expect(build('ordering=random').errors.ordering).toBeTruthy()
  })

  it('accessible و دسته‌های چندتایی در پارامترها می‌آیند', () => {
    const { params } = build('accessible=true&category=1&category=2')
    expect(params.accessible).toBe('true')
    expect(params.category).toEqual(['1', '2'])
  })

  it('صفحه ۱ فرستاده نمی‌شود و صفحه بالاتر می‌رود', () => {
    expect(build('page=1').params.page).toBeUndefined()
    expect(build('page=3').params.page).toBe(3)
  })
})
