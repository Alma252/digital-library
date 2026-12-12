import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Account from './Account.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderAccount() {
  return render(
    <MemoryRouter>
      <Account />
    </MemoryRouter>,
  )
}

describe('صفحه حساب و اشتراک (F2)', () => {
  beforeEach(() => clearTokens())

  it('مشخصات حساب و اشتراک‌های کاربر را نشان می‌دهد', async () => {
    signInAs(3)
    renderAccount()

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

    expect(await screen.findByText(/اشتراکی ندارید/)).toBeInTheDocument()
  })

  it('بدون نشست: پیام خطا و دکمه تلاش دوباره', async () => {
    renderAccount()

    expect(await screen.findByText('مشخصات حساب بارگذاری نشد')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تلاش دوباره' })).toBeInTheDocument()
  })
})
