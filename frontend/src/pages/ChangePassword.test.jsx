import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as authApi from '../api/auth.js'
import { clearTokens, getAccessToken, setTokens } from '../api/tokens.js'
import { AuthProvider } from '../context/AuthContext.jsx'
import ChangePassword from './ChangePassword.jsx'

vi.mock('../api/auth.js', () => ({
  login: vi.fn(),
  register: vi.fn(),
  me: vi.fn(),
  logout: vi.fn(),
  changePassword: vi.fn(),
}))

function LoginStub() {
  const location = useLocation()
  return (
    <div>
      <p>صفحه ورود</p>
      <p data-testid="login-state">{JSON.stringify(location.state)}</p>
    </div>
  )
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/change-password']}>
      <AuthProvider>
        <Routes>
          <Route path="/change-password" element={<ChangePassword />} />
          <Route path="/login" element={<LoginStub />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

function apiError(status, body) {
  const error = new Error('خطا')
  error.response = { status, data: body }
  return error
}

async function fillForm({ old = 'old-pass-1', next = 'new-pass-1', confirm = next } = {}) {
  await userEvent.type(screen.getByLabelText(/رمز عبور فعلی/), old)
  await userEvent.type(screen.getByLabelText(/^رمز عبور جدید/), next)
  await userEvent.type(screen.getByLabelText(/تکرار رمز عبور جدید/), confirm)
}

const submit = () => userEvent.click(screen.getByRole('button', { name: 'تغییر رمز عبور' }))

describe('صفحه تغییر رمز عبور', () => {
  beforeEach(() => {
    authApi.me.mockResolvedValue(null)
    vi.clearAllMocks()
    clearTokens()
  })

  it('رمز جدید و تکرار نابرابر: خطا نشان داده می‌شود و چیزی به سرور نمی‌رود', async () => {
    renderPage()
    await fillForm({ next: 'new-pass-1', confirm: 'new-pass-2' })
    await submit()

    expect(screen.getByText('رمزهای عبور جدید یکسان نیستند.')).toBeInTheDocument()
    expect(authApi.changePassword).not.toHaveBeenCalled()
  })

  it('خطای سرور زیر old_password و new_password نشان داده می‌شود', async () => {
    authApi.changePassword.mockRejectedValue(
      apiError(400, {
        code: 'validation_error',
        message: 'ورودی نامعتبر است.',
        errors: {
          old_password: ['رمز فعلی اشتباه است.'],
          new_password: ['این رمز بسیار رایج است.'],
        },
      }),
    )
    renderPage()
    await fillForm()
    await submit()

    expect(await screen.findByText('رمز فعلی اشتباه است.')).toBeInTheDocument()
    expect(screen.getByText('این رمز بسیار رایج است.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'تغییر رمز عبور' })).toBeEnabled()
    expect(screen.getByLabelText(/رمز عبور فعلی/)).toHaveValue('old-pass-1')
  })

  it('پیام ۴۲۹ با retry_after (فارسی) بالای فرم نشان داده می‌شود', async () => {
    authApi.changePassword.mockRejectedValue(
      apiError(429, {
        code: 'throttled',
        message: 'تعداد درخواست‌ها زیاد است.',
        retry_after: 30,
      }),
    )
    renderPage()
    await fillForm()
    await submit()

    expect(await screen.findByRole('alert')).toHaveTextContent('۳۰ ثانیه')
  })

  it('موفقیت: توکن‌ها پاک می‌شوند و به /login با state موفقیت می‌رود', async () => {
    authApi.changePassword.mockResolvedValue(undefined)
    setTokens({ access: 'a', refresh: 'r' })
    renderPage()
    await fillForm()
    await submit()

    expect(await screen.findByText('صفحه ورود')).toBeInTheDocument()
    expect(getAccessToken()).toBeFalsy()
    expect(localStorage.getItem('refresh_token')).toBeFalsy()
    expect(JSON.parse(screen.getByTestId('login-state').textContent)).toMatchObject({
      passwordChanged: true,
    })
  })

  it('«تکرار رمز» به سرور فرستاده نمی‌شود', async () => {
    authApi.changePassword.mockResolvedValue(undefined)
    renderPage()
    await fillForm()
    await submit()

    await screen.findByText('صفحه ورود')
    expect(authApi.changePassword).toHaveBeenCalledWith({
      old_password: 'old-pass-1',
      new_password: 'new-pass-1',
    })
  })

  it('قانون رمز در فرانت تکرار نشده: رمز کوتاه به سرور می‌رود و پیام سرور نشان داده می‌شود', async () => {
    authApi.changePassword.mockRejectedValue(
      apiError(400, {
        code: 'validation_error',
        message: 'ورودی نامعتبر است.',
        errors: { new_password: ['این رمز بسیار کوتاه است.'] },
      }),
    )
    renderPage()
    await fillForm({ next: '123' })
    await submit()

    expect(authApi.changePassword).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('این رمز بسیار کوتاه است.')).toBeInTheDocument()
  })
})