import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider } from '../context/AuthContext.jsx'
import { login } from '../api/auth.js'
import { clearTokens, setTokens } from '../api/tokens.js'
import ResourceDetail from './ResourceDetail.jsx'

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function renderDetail(resourceId, state) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: `/resources/${resourceId}`, state }]}>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<p>فهرست</p>} />
          <Route path="/resources/:id/read" element={<p>صفحه مطالعه</p>} />
          <Route path="/resources/:id/preview" element={<p>صفحه پیش‌نمایش</p>} />
          <Route path="/resources/:id" element={<ResourceDetail />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  clearTokens()
  URL.createObjectURL = vi.fn(() => 'blob:mock')
  URL.revokeObjectURL = vi.fn()
})

describe('صفحه جزئیات منبع', () => {
  it('اول اسکلت، بعد عنوان و اطلاعات و فایل‌ها', async () => {
    renderDetail(id(1))
    expect(screen.getByRole('status')).toHaveTextContent('در حال بارگذاری')
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'فایل‌ها' })).toBeInTheDocument()
    expect(screen.getByText('ناشر')).toBeInTheDocument()
  })

  it('منبع عمومی: پیش‌نمایش، مطالعه و دانلود برای ناشناس فعال است', async () => {
    renderDetail(id(1))
    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByRole('button', { name: 'مطالعه آنلاین' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'دانلود' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'پیش‌نمایش' })).toBeEnabled()
  })

  it('کلیک روی پیش‌نمایش، صفحه پیش‌نمایش را باز می‌کند', async () => {
    renderDetail(id(1))
    await userEvent.click(await screen.findByRole('button', { name: 'پیش‌نمایش' }))
    expect(await screen.findByText('صفحه پیش‌نمایش')).toBeInTheDocument()
  })

  it('کلیک روی مطالعه آنلاین، صفحه مطالعه را باز می‌کند', async () => {
    renderDetail(id(1))
    await userEvent.click(await screen.findByRole('button', { name: 'مطالعه آنلاین' }))
    expect(await screen.findByText('صفحه مطالعه')).toBeInTheDocument()
  })

  it('دانلود فایل blob را با نام اصلی ذخیره می‌کند', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    renderDetail(id(1))
    await userEvent.click(await screen.findByRole('button', { name: 'دانلود' }))
    expect(await screen.findByRole('status')).toHaveTextContent('دانلود آغاز شد.')
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    expect(click).toHaveBeenCalledOnce()
    expect(click.mock.instances[0].download).toBe('book-1.pdf')
    click.mockRestore()
  })

  it('منبع اشتراکی بدون اشتراک: فقط پیش‌نمایش فعال است و بقیه «مجاز نیست»', async () => {
    const { access, refresh } = await login({ username: 'user', password: 'user1234' })
    setTokens({ access, refresh })
    renderDetail(id(7))
    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByRole('button', { name: 'پیش‌نمایش' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'مطالعه آنلاین' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'دانلود' })).toBeDisabled()
    expect(screen.getAllByText('مجاز نیست').length).toBeGreaterThan(0)
    expect(screen.getByText(/مجوز مطالعه یا دانلود این منبع را ندارد/)).toBeInTheDocument()
  })

  it('منبع پیش‌نویس برای ناشناس: پیام «منبع پیدا نشد»', async () => {
    renderDetail(id(9))
    expect(await screen.findByText('منبع پیدا نشد')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'برای ادامه وارد شوید' })).toBeInTheDocument()
  })

  it('403 و 404 یک پیام یکسان دارند (ACL-12)', async () => {
    const a = renderDetail('__forbidden__')
    await screen.findByText('منبع پیدا نشد')
    const forbidden = document.body.textContent
    a.unmount()
    renderDetail(id(9))
    await screen.findByText('منبع پیدا نشد')
    expect(document.body.textContent).toBe(forbidden)
  })

  it('خطای سرور: پیام و دکمه تلاش دوباره', async () => {
    renderDetail('__error__')
    expect(await screen.findByText('مشکلی در سرور پیش آمد')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تلاش دوباره' })).toBeInTheDocument()
  })

  it('قطع شبکه: پیام ارتباط', async () => {
    renderDetail('__offline__')
    expect(await screen.findByText('ارتباط با سرور برقرار نشد')).toBeInTheDocument()
  })

  it('هشدار منبع مشابه بعد از ذخیره را نشان می‌دهد', async () => {
    renderDetail(id(1), {
      warnings: [{ code: 'similar_isbn', message: 'منبعی با شابک مشابه وجود دارد.', resource_ids: [] }],
    })
    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByRole('status')).toHaveTextContent('منبعی با شابک مشابه وجود دارد.')
  })

  it('هشدار منبع مشابه را می‌توان بست', async () => {
    renderDetail(id(1), {
      warnings: [{ code: 'similar_isbn', message: 'منبعی با شابک مشابه وجود دارد.', resource_ids: [] }],
    })
    await screen.findByRole('heading', { level: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'بستن' }))
    expect(screen.queryByText('منبعی با شابک مشابه وجود دارد.')).not.toBeInTheDocument()
  })

  it('لینک بازگشت آدرس فهرست (جست‌وجو و صفحه) را نگه می‌دارد', async () => {
    renderDetail(id(1), { listSearch: '?page=2&language=fa' })
    await screen.findByRole('heading', { level: 1 })
    expect(screen.getByRole('link', { name: 'بازگشت به فهرست منابع' })).toHaveAttribute('href', '/?page=2&language=fa')
  })

  it('کاربر واردشده و پیش‌نویس: کتابدار می‌تواند ببیند', async () => {
    const { access, refresh } = await login({ username: 'librarian', password: 'lib12345' })
    setTokens({ access, refresh })
    renderDetail(id(9))
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByText('پیش‌نویس')).toBeInTheDocument()
  })

  it('کتابدار می‌تواند منبع را منتشر، بایگانی و دوباره منتشر کند', async () => {
    const { access, refresh } = await login({ username: 'librarian', password: 'lib12345' })
    setTokens({ access, refresh })
    renderDetail(id(9))

    await screen.findByRole('heading', { level: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'انتشار منبع' }))
    expect(screen.getByText('آیا از انتشار این منبع مطمئن هستید؟')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'تأیید انتشار' }))

    expect(await screen.findByRole('button', { name: 'بایگانی منبع' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'انتشار منبع' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'بایگانی منبع' }))
    await userEvent.click(screen.getByRole('button', { name: 'تأیید بایگانی' }))

    expect(await screen.findByRole('button', { name: 'انتشار منبع' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'انتشار منبع' }))
    await userEvent.click(screen.getByRole('button', { name: 'تأیید انتشار' }))

    expect(await screen.findByRole('button', { name: 'بایگانی منبع' })).toBeInTheDocument()
  })

  it('فقط مدیر می‌تواند منبع را حذف کند و پس از حذف به فهرست برمی‌گردد', async () => {
    const { access, refresh } = await login({ username: 'admin', password: 'admin1234' })
    setTokens({ access, refresh })
    renderDetail(id(1), { listSearch: '?page=2&language=fa' })

    await screen.findByRole('heading', { level: 1 })
    await userEvent.click(screen.getByRole('button', { name: 'حذف منبع' }))
    expect(screen.getByText(/آیا از حذف این منبع مطمئن هستید/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'تأیید حذف' }))

    expect(await screen.findByText('فهرست')).toBeInTheDocument()
  })

  it('کتابدار محدود روی منبع بیرون محدوده دکمه‌ی ویرایش/انتشار ندارد و پیام مدیریت را می‌بیند', async () => {
    const { access, refresh } = await login({ username: 'librarian_scoped', password: 'lib12345' })
    setTokens({ access, refresh })
    renderDetail(id(2))

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'ویرایش منبع' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'انتشار منبع' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'بایگانی منبع' })).not.toBeInTheDocument()
    expect(screen.getByText('این منبع در محدوده‌ی مدیریت شما نیست.')).toBeInTheDocument()
  })

  it('کتابدار محدود روی منبع داخل محدوده دکمه‌های مدیریت را می‌بیند', async () => {
    const { access, refresh } = await login({ username: 'librarian_scoped', password: 'lib12345' })
    setTokens({ access, refresh })
    renderDetail(id(5))

    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'ویرایش منبع' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'بایگانی منبع' })).toBeInTheDocument()
    expect(screen.queryByText('این منبع در محدوده‌ی مدیریت شما نیست.')).not.toBeInTheDocument()
  })
})
