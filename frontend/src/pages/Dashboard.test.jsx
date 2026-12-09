import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import App from '../App.jsx'
import { AuthContext } from '../context/auth-context.js'
import { AuthProvider } from '../context/AuthContext.jsx'
import Dashboard from './Dashboard.jsx'

describe('پیشخوان (F1)', () => {
  it('نام کاربر و نقش او را نشان می‌دهد و میان‌برهای مجاز را می‌آورد', () => {
    render(
      <AuthContext.Provider value={{ user: { username: 'sara', role: 'librarian' }, initializing: false }}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Dashboard />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(screen.getByRole('heading', { name: 'پیشخوان' })).toBeInTheDocument()
    expect(screen.getByText(/sara/)).toBeInTheDocument()
    expect(screen.getByText(/کتابدار/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /ثبت منبع/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /کاربران و نقش‌ها/ })).not.toBeInTheDocument()
  })

  it('کاربر ناشناس به صفحه ورود می‌رود', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'ورود به حساب' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'منوی داشبورد' })).not.toBeInTheDocument()
  })
})
