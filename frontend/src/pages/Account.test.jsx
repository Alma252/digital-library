import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { AuthProvider } from '../context/AuthContext.jsx'
import { clearTokens, setTokens } from '../api/tokens.js'
import Account from './Account.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderAccount() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <Account />
      </MemoryRouter>
    </AuthProvider>,
  )
}

async function openSettings() {
  await userEvent.click(await screen.findByRole('button', { name: 'تنظیمات حساب' }))
}

describe('صفحه حساب و اشتراک (F2)', () => {
  beforeEach(() => clearTokens())

  it('مشخصات حساب و اشتراک‌های کاربر را نشان می‌دهد', async () => {
    signInAs(3)
    renderAccount()

    expect(await screen.findByRole('heading', { name: /سلام/ })).toBeInTheDocument()
    expect(await screen.findByText('کتاب‌های ذخیره‌شده', { selector: '.dash-stat__label' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'کتاب‌های ذخیره‌شده' })).toBeInTheDocument()
    expect((await screen.findAllByText('تاریخ معاصر ایران')).length).toBeGreaterThan(0)

    await openSettings()
    expect(await screen.findByText('user@example.com')).toBeInTheDocument()
    expect(screen.getByText('user')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'تغییر رمز عبور' })).toHaveAttribute('href', '/change-password')
    expect(screen.getByText('طرح ماهانه')).toBeInTheDocument()
    expect(screen.getByText('فعال')).toBeInTheDocument()
    expect(screen.getByText('طرح سالانه')).toBeInTheDocument()
    expect(screen.getByText('منقضی')).toBeInTheDocument()
  })

  it('کاربر بدون اشتراک پیام خالی می‌بیند', async () => {
    signInAs(2)
    renderAccount()
    await openSettings()
    expect(await screen.findByText(/اشتراکی ندارید/)).toBeInTheDocument()
  })

  it('بدون نشست: پیام خطا و دکمه تلاش دوباره', async () => {
    renderAccount()

    expect(await screen.findByText('مشخصات حساب بارگذاری نشد')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تلاش دوباره' })).toBeInTheDocument()
  })
})
