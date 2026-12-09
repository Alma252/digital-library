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

  it('کاربر عادی به پنل دسترسی ندارد', async () => {
    await loginAs('user', 'user1234')
    renderPanel()

    expect(await screen.findByRole('heading', { name: 'دسترسی ندارید' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'مدیریت منابع' })).not.toBeInTheDocument()
  })
})
