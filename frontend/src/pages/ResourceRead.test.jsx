import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../context/AuthContext.jsx'
import { login } from '../api/auth.js'
import { clearTokens, setTokens } from '../api/tokens.js'
import { resources } from '../api/mock/data.js'
import ResourceRead from './ResourceRead.jsx'

const epubMock = vi.hoisted(() => {
  const rendition = { display: vi.fn(), prev: vi.fn(), next: vi.fn(), destroy: vi.fn() }
  const book = { renderTo: vi.fn(() => rendition), destroy: vi.fn() }
  return { rendition, book, factory: vi.fn(() => book) }
})

vi.mock('epubjs', () => ({ default: epubMock.factory }))

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function renderRead(resourceId, search = '') {
  return render(
    <MemoryRouter initialEntries={[`/resources/${resourceId}/read${search}`]}>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<p>فهرست</p>} />
          <Route path="/login" element={<p>ورود</p>} />
          <Route path="/resources/:id/read" element={<ResourceRead />} />
          <Route path="/resources/:id" element={<p>جزئیات منبع</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  clearTokens()
  vi.clearAllMocks()
  URL.createObjectURL = vi.fn(() => 'blob:reader')
  URL.revokeObjectURL = vi.fn()
  epubMock.rendition.display.mockImplementation(() => Promise.resolve())
  epubMock.book.renderTo.mockImplementation(() => epubMock.rendition)
  epubMock.rendition.next.mockImplementation(() => {})
  epubMock.rendition.prev.mockImplementation(() => {})
  epubMock.factory.mockImplementation(() => epubMock.book)
})

describe('صفحه مطالعه منبع', () => {
  it('PDF را با object URL در iframe نشان می‌دهد', async () => {
    renderRead(id(1))
    expect(await screen.findByRole('heading', { name: 'تاریخ معاصر ایران' })).toBeInTheDocument()
    const frame = await screen.findByTitle('مطالعه book-1.pdf')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('src', 'blob:reader')
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    expect(URL.createObjectURL.mock.calls[0][0].type).toBe('application/pdf')
    expect(screen.getByRole('link', { name: 'آن را در تب جدید باز کنید' })).toHaveAttribute('href', 'blob:reader')
    expect(screen.getByRole('link', { name: 'بازگشت به جزئیات منبع' })).toHaveAttribute('href', `/resources/${id(1)}`)
  })

  it('EPUB را با epubjs لوکال بارگذاری می‌کند و صفحه‌ها را جابه‌جا می‌کند', async () => {
    const view = renderRead(id(3))
    expect(await screen.findByRole('heading', { name: 'فلسفه علم برای همه' })).toBeInTheDocument()
    const next = await screen.findByRole('button', { name: 'صفحه بعد' })
    expect(epubMock.factory).toHaveBeenCalledWith('blob:reader', { openAs: 'epub' })
    expect(URL.createObjectURL.mock.calls[0][0].type).toBe('application/epub+zip')
    expect(epubMock.book.renderTo).toHaveBeenCalledOnce()
    expect(epubMock.rendition.display).toHaveBeenCalled()

    await userEvent.click(next)
    expect(epubMock.rendition.next).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'صفحه قبل' }))
    expect(epubMock.rendition.prev).toHaveBeenCalledOnce()

    view.unmount()
    expect(epubMock.rendition.destroy).toHaveBeenCalled()
    expect(epubMock.book.destroy).toHaveBeenCalled()
  })

  it('منبع چندفایلی: انتخاب فایل، فایل مطالعه را با ?file عوض می‌کند', async () => {
    const resource = resources.find((item) => item.id === id(1))
    const originalFiles = resource.files
    resource.files = [
      ...originalFiles,
      { ...originalFiles[0], id: 101, original_name: 'book-1.epub', file_type: 'epub' },
    ]
    try {
      renderRead(id(1))
      await screen.findByRole('heading', { name: 'تاریخ معاصر ایران' })
      await screen.findByTitle('مطالعه book-1.pdf')
      const select = screen.getByLabelText('فایل')
      expect(select).toHaveValue('1')
      await userEvent.selectOptions(select, '101')
      expect(await screen.findByRole('button', { name: 'صفحه بعد' })).toBeInTheDocument()
      expect(URL.createObjectURL.mock.calls.some(([blob]) => blob.type === 'application/epub+zip')).toBe(true)
    } finally {
      resource.files = originalFiles
    }
  })

  it('بدون مجوز مطالعه: 403 سرور با متن پیام نشان داده می‌شود', async () => {
    const { access, refresh } = await login({ username: 'user', password: 'user1234' })
    setTokens({ access, refresh })
    renderRead(id(7))
    expect(await screen.findByRole('heading', { name: 'ریاضیات گسسته' })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('شما مجوز این عملیات را ندارید.')
    expect(screen.queryByRole('button', { name: 'تلاش دوباره' })).not.toBeInTheDocument()
  })

  it('منبع نادیدنی: پیام «منبع پیدا نشد»', async () => {
    renderRead(id(10))
    expect(await screen.findByText('منبع پیدا نشد')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'برای ادامه وارد شوید' })).toBeInTheDocument()
  })

  it('file غیرعددی: 400 و پیام زیر فیلد file', async () => {
    renderRead(id(1), '?file=abc')
    expect(await screen.findByRole('heading', { name: 'تاریخ معاصر ایران' })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('شناسهٔ فایل باید عدد صحیح باشد.')
    expect(screen.queryByRole('button', { name: 'تلاش دوباره' })).not.toBeInTheDocument()
  })
})
