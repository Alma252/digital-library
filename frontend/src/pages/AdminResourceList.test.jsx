import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { login } from '../api/auth.js'
import { clearTokens, setTokens } from '../api/tokens.js'
import { AuthProvider } from '../context/AuthContext.jsx'
import ProtectedRoute from '../components/ProtectedRoute.jsx'
import AdminResourceList from './AdminResourceList.jsx'

function Where() {
  const location = useLocation()
  return <span data-testid="where">{location.pathname + location.search}</span>
}

async function loginAs(username, password) {
  const data = await login({ username, password })
  setTokens(data)
}

function renderPanel(path = '/panel/resources') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route element={<ProtectedRoute roles={['librarian', 'admin']} />}>
            <Route
              path="panel/resources"
              element={
                <>
                  <AdminResourceList />
                  <Where />
                </>
              }
            />
          </Route>
          <Route path="*" element={<p>صفحه دیگر</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const where = () => screen.getByTestId('where').textContent

beforeEach(() => clearTokens())

describe('پنل مدیریت منابع (F4)', () => {
  it('کتابدار همه‌ی وضعیت‌ها را در جدول می‌بیند و فقط مدیر دکمه حذف دارد', async () => {
    await loginAs('librarian', 'lib12345')
    renderPanel()

    expect(await screen.findByRole('heading', { name: 'مدیریت منابع' })).toBeInTheDocument()
    expect(await screen.findByText('۲۶ منبع · صفحه ۱ از ۳')).toBeInTheDocument()
    expect(screen.getAllByRole('row')).toHaveLength(11)
    expect(within(screen.getByRole('table')).getByText('پیش‌نویس')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^حذف/ })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'ویرایش «Learning React Step by Step»' })).toBeInTheDocument()
    // پنل فیلتر زبان و دسته‌بندی ندارد چون GET /panel/resources/ آن‌ها را نمی‌شناسد.
    expect(screen.queryByLabelText('زبان')).not.toBeInTheDocument()
    expect(screen.queryByText('دسته‌بندی')).not.toBeInTheDocument()
  })

  it('فیلتر وضعیت انتشار در URL ذخیره می‌شود و نتیجه را محدود می‌کند', async () => {
    await loginAs('librarian', 'lib12345')
    renderPanel()
    await screen.findByText(/صفحه ۱ از ۳/)

    await userEvent.selectOptions(screen.getByLabelText('وضعیت انتشار'), 'draft')

    expect(await screen.findByText('۲ منبع')).toBeInTheDocument()
    await waitFor(() => expect(where()).toBe('/panel/resources?status=draft'))
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('انتشار با نام منبع تأیید می‌شود و جدول تازه می‌شود', async () => {
    await loginAs('librarian', 'lib12345')
    renderPanel()
    const title = 'Learning React Step by Step'
    await screen.findByRole('link', { name: title })

    await userEvent.click(screen.getByRole('button', { name: `انتشار «${title}»` }))
    expect(screen.getByText(`آیا از انتشار «${title}» مطمئن هستید؟`)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'تأیید انتشار' }))
    expect(await screen.findByText('منبع با موفقیت منتشر شد.')).toBeInTheDocument()

    await waitFor(() => {
      const link = screen.getByRole('link', { name: title })
      expect(within(link.closest('tr')).getByText('منتشرشده')).toBeInTheDocument()
    })
  })

  it('بایگانی منبع منتشرشده انجام می‌شود', async () => {
    await loginAs('librarian', 'lib12345')
    renderPanel()
    const title = 'مبانی مهندسی نرم‌افزار'
    await screen.findByRole('link', { name: title })

    await userEvent.click(screen.getByRole('button', { name: `بایگانی «${title}»` }))
    expect(screen.getByText(`آیا از بایگانی «${title}» مطمئن هستید؟`)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'تأیید بایگانی' }))
    expect(await screen.findByText('منبع با موفقیت بایگانی شد.')).toBeInTheDocument()

    await waitFor(() => {
      const link = screen.getByRole('link', { name: title })
      expect(within(link.closest('tr')).getByText('بایگانی‌شده')).toBeInTheDocument()
    })
  })

  it('مدیر منبع را حذف می‌کند و شمارنده کم می‌شود', async () => {
    await loginAs('admin', 'admin1234')
    renderPanel()
    const title = 'فلسفه علم برای همه'
    await screen.findByRole('link', { name: title })

    await userEvent.click(screen.getByRole('button', { name: `حذف «${title}»` }))
    expect(screen.getByText(new RegExp(`آیا از حذف «${title}» مطمئن هستید`))).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'تأیید حذف' }))
    expect(await screen.findByText('منبع با موفقیت حذف شد.')).toBeInTheDocument()
    expect(await screen.findByText(/۲۵ منبع/)).toBeInTheDocument()
  })

  it('ستون وضعیت استخراج را نشان می‌دهد و «اجرای دوباره» فایل را در صف می‌گذارد', async () => {
    const { resources } = await import('../api/mock/data.js')
    const resource = resources[0]
    const file = resource.files[0]
    const previous = file.extraction_status
    file.extraction_status = 'failed'

    try {
      await loginAs('librarian', 'lib12345')
      renderPanel()
      const title = resource.title
      const row = (await screen.findByRole('link', { name: title })).closest('tr')
      expect(within(row).getByText(/ناموفق/)).toBeInTheDocument()

      await userEvent.click(within(row).getByRole('button', { name: 'اجرای دوباره' }))
      expect(await screen.findByText(/دوباره در صف قرار گرفت/)).toBeInTheDocument()
      await waitFor(() => {
        const fresh = screen.getByRole('link', { name: title }).closest('tr')
        expect(within(fresh).getByText(/در صف/)).toBeInTheDocument()
      })
      expect(file.extraction_status).toBe('pending')
    } finally {
      file.extraction_status = previous
    }
  })

  it('اگر فایل در حال پردازش باشد، پیام ۴۰۹ را نشان می‌دهد', async () => {
    const { resources } = await import('../api/mock/data.js')
    const resource = resources[0]
    const file = resource.files[0]
    const previous = file.extraction_status
    const previousStarted = file.extraction_started_at
    file.extraction_status = 'processing'
    file.extraction_started_at = new Date().toISOString()

    try {
      await loginAs('librarian', 'lib12345')
      renderPanel()
      const row = (await screen.findByRole('link', { name: resource.title })).closest('tr')
      expect(within(row).getByText(/در حال پردازش/)).toBeInTheDocument()

      await userEvent.click(within(row).getByRole('button', { name: 'اجرای دوباره' }))
      expect(await screen.findByText('این فایل همین حالا در حال پردازش است.')).toBeInTheDocument()
      expect(file.extraction_status).toBe('processing')
    } finally {
      file.extraction_status = previous
      file.extraction_started_at = previousStarted
    }
  })

  it('کاربر عادی به پنل دسترسی ندارد', async () => {
    await loginAs('user', 'user1234')
    renderPanel()

    expect(await screen.findByRole('heading', { name: 'دسترسی ندارید' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'مدیریت منابع' })).not.toBeInTheDocument()
  })

  it('کتابدار محدود فقط منابع محدوده‌ی خودش را در پنل می‌بیند', async () => {
    await loginAs('librarian_scoped', 'lib12345')
    renderPanel()

    expect(await screen.findByRole('heading', { name: 'مدیریت منابع' })).toBeInTheDocument()
    expect(await screen.findByText(/۴ منبع/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'شعر و جامعه در قرن بیستم' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'مبانی مهندسی نرم‌افزار' })).not.toBeInTheDocument()
  })

  it('مدیر فهرست حذف‌شده‌ها را می‌بیند و با تأیید عنوان حذف دائمی می‌کند', async () => {
    const { resources } = await import('../api/mock/data.js')
    const row = {
      ...resources[0],
      id: 'deleted-test-resource',
      title: 'منبع حذف آزمون',
      is_deleted: true,
      deleted_at: '2026-12-12T16:10:00Z',
      files: [],
    }
    resources.push(row)

    try {
      await loginAs('admin', 'admin1234')
      renderPanel()
      await screen.findByRole('table')

      await userEvent.click(screen.getByRole('button', { name: 'حذف‌شده‌ها' }))
      expect(await screen.findByText('منبع حذف آزمون')).toBeInTheDocument()
      await waitFor(() => expect(where()).toBe('/panel/resources?deleted=true'))
      expect(screen.queryByRole('link', { name: 'منبع حذف آزمون' })).not.toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'حذف دائمی «منبع حذف آزمون»' }))
      expect(screen.getByRole('heading', { name: 'تأیید حذف دائمی' })).toBeInTheDocument()
      const submit = screen.getByRole('button', { name: 'حذف دائمی' })
      expect(submit).toBeDisabled()

      const input = screen.getByLabelText('عنوان منبع')
      await userEvent.type(input, 'عنوان اشتباه')
      expect(submit).toBeDisabled()
      await userEvent.clear(input)
      await userEvent.type(input, 'منبع حذف آزمون')
      expect(submit).toBeEnabled()
      await userEvent.click(submit)

      expect(await screen.findByText('منبع برای همیشه حذف شد.')).toBeInTheDocument()
      expect(resources.some((item) => item.id === row.id)).toBe(false)
      await waitFor(() => expect(screen.queryByText('منبع حذف آزمون')).not.toBeInTheDocument())
    } finally {
      const index = resources.findIndex((item) => item.id === row.id)
      if (index !== -1) resources.splice(index, 1)
    }
  })

  it('کتابدار تب حذف‌شده‌ها را نمی‌بیند', async () => {
    await loginAs('librarian', 'lib12345')
    renderPanel()
    await screen.findByRole('heading', { name: 'مدیریت منابع' })
    expect(screen.queryByRole('button', { name: 'حذف‌شده‌ها' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'منابع فعال' })).not.toBeInTheDocument()
  })
})
