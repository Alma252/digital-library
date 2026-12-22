import { describe, expect, it } from 'vitest'
import { parseFileError } from '../../utils/errors.js'
import { clearTokens, setTokens } from '../tokens.js'
import * as mock from './handlers.js'
import { resources } from './data.js'

async function blobFailure(run) {
  try {
    await run()
  } catch (error) {
    return parseFileError(error)
  }
  throw new Error('انتظار خطا داشتیم ولی خطایی نیامد')
}

async function loginAs(username, password) {
  const data = await mock.login({ username, password })
  setTokens(data)
  return data
}

describe('mock: دریافت فایل (قرارداد ۲.۱ بخش ۲)', () => {
  const publicPdf = '00000000-0000-4000-8000-000000000001'
  const publicEpub = '00000000-0000-4000-8000-000000000003'
  const restrictedId = '00000000-0000-4000-8000-000000000010'
  const subscriptionId = '00000000-0000-4000-8000-000000000007'

  it('مهمان: read و download منبع عمومی blob با نوع درست می‌دهد', async () => {
    const pdf = await mock.readResourceFile(publicPdf, {})
    expect(pdf).toBeInstanceOf(Blob)
    expect(pdf.type).toBe('application/pdf')
    expect(await pdf.text()).toContain('%PDF-1.4')

    const epub = await mock.downloadResourceFile(publicEpub, {})
    expect(epub.type).toBe('application/epub+zip')
    const bytes = new Uint8Array(await epub.arrayBuffer())
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b])
  })

  it('?file=<id> انتخاب فایل درست و خطاهای 400/404 را می‌دهد', async () => {
    expect((await mock.readResourceFile(publicPdf, { file: '1' })).type).toBe('application/pdf')
    expect((await blobFailure(() => mock.readResourceFile(publicPdf, { file: 'abc' }))).fieldErrors.file).toBeTruthy()
    expect((await blobFailure(() => mock.readResourceFile(publicPdf, { file: '' }))).fieldErrors.file).toBeTruthy()
    expect((await blobFailure(() => mock.readResourceFile(publicPdf, { file: '3' }))).status).toBe(404)
    expect((await blobFailure(() => mock.readResourceFile(publicPdf, { file: '999' }))).status).toBe(404)
  })

  it('منبع ناموجود یا نادیدنی 404 است', async () => {
    expect((await blobFailure(() => mock.readResourceFile(restrictedId, {}))).status).toBe(404)
    expect((await blobFailure(() => mock.downloadResourceFile('nope', {}))).status).toBe(404)
  })

  it('دیدن منبع بدون مجوز عملیات 403 با پیام فارسی می‌دهد', async () => {
    await loginAs('user', 'user1234')
    try {
      const read = await blobFailure(() => mock.readResourceFile(subscriptionId, {}))
      expect(read).toMatchObject({ status: 403, code: 'forbidden' })
      expect(read.message).toBe('شما مجوز این عملیات را ندارید.')

      const download = await blobFailure(() => mock.downloadResourceFile(subscriptionId, {}))
      expect(download.status).toBe(403)
      expect(download.message).toBe('شما مجوز این عملیات را ندارید.')
    } finally {
      clearTokens()
    }
  })

  it('restricted با grant فقط read: read موفق و download 403', async () => {
    await loginAs('user', 'user1234')
    try {
      expect((await mock.readResourceFile(restrictedId, {})).type).toBe('application/pdf')
      const denied = await blobFailure(() => mock.downloadResourceFile(restrictedId, {}))
      expect(denied.status).toBe(403)
      expect(denied.message).toBe('شما مجوز این عملیات را ندارید.')
    } finally {
      clearTokens()
    }
  })

  it('منبعی که فایل جاری ندارد 404 است', async () => {
    const resource = resources.find((item) => item.id === publicPdf)
    const originalFiles = resource.files
    try {
      resource.files = []
      expect((await blobFailure(() => mock.readResourceFile(publicPdf, {}))).status).toBe(404)
    } finally {
      resource.files = originalFiles
    }
  })

  it('توکن نامعتبر حتی برای منبع عمومی 401 است', async () => {
    setTokens({ access: 'bad-token' })
    try {
      const error = await blobFailure(() => mock.readResourceFile(publicPdf, {}))
      expect(error).toMatchObject({ status: 401, code: 'unauthorized' })
    } finally {
      clearTokens()
    }
  })
})

describe('mock: پیش‌نمایش (قرارداد ۲.۲)', () => {
  const publicPdf = '00000000-0000-4000-8000-000000000001'
  const publicEpub = '00000000-0000-4000-8000-000000000003'
  const subscriptionId = '00000000-0000-4000-8000-000000000007'
  const restrictedId = '00000000-0000-4000-8000-000000000010'
  const confidentialId = '00000000-0000-4000-8000-000000000012'

  it('مهمان: منبع عمومی؛ تعداد صفحه فقط برای PDF', async () => {
    const pdf = await mock.previewResourceFile(publicPdf, {})
    expect(pdf.blob.type).toBe('application/pdf')
    expect(pdf).toMatchObject({ pages: 1, totalPages: 1 })

    const epub = await mock.previewResourceFile(publicEpub, {})
    expect(epub.blob.type).toBe('application/epub+zip')
    expect(epub).toMatchObject({ pages: null, totalPages: null })
  })

  it('اشتراکی بدون اشتراک: پیش‌نمایش دارد ولی read ندارد', async () => {
    await loginAs('user', 'user1234')
    try {
      expect((await mock.previewResourceFile(subscriptionId, {})).blob.type).toBe('application/pdf')
      expect((await blobFailure(() => mock.readResourceFile(subscriptionId, {}))).status).toBe(403)
    } finally {
      clearTokens()
    }
  })

  it('فقط view_info: دیده می‌شود ولی پیش‌نمایش 403 است', async () => {
    await loginAs('subscriber_demo', 'demo1234')
    try {
      const error = await blobFailure(() => mock.previewResourceFile(confidentialId, {}))
      expect(error).toMatchObject({ status: 403, code: 'forbidden' })
    } finally {
      clearTokens()
    }
  })

  it('نادیدنی 404، فایل غیرعددی 400 و توکن نامعتبر 401', async () => {
    expect((await blobFailure(() => mock.previewResourceFile(restrictedId, {}))).status).toBe(404)
    expect((await blobFailure(() => mock.previewResourceFile(publicPdf, { file: 'abc' }))).status).toBe(400)
    setTokens({ access: 'bad-token' })
    try {
      expect((await blobFailure(() => mock.previewResourceFile(publicPdf, {}))).status).toBe(401)
    } finally {
      clearTokens()
    }
  })
})
