import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import RoleMenu from './RoleMenu.jsx'

function renderMenu(role) {
  return render(
    <AuthContext.Provider value={{ user: { username: 'ali', role }, initializing: false }}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <RoleMenu />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('منوی نقش‌ها (F1)', () => {
  it('کاربر عادی فقط آیتم‌های عمومی و حساب خودش را می‌بیند', () => {
    renderMenu('user')

    expect(screen.getByRole('link', { name: 'پیشخوان' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'فهرست منابع' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'تغییر رمز' })).toBeInTheDocument()

    expect(screen.queryByRole('link', { name: 'ثبت منبع' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'کاربران و نقش‌ها' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'سابقه عملیات' })).not.toBeInTheDocument()
  })

  it('کتابدار «ثبت منبع» را می‌بیند ولی بخش‌های مدیر را نه', () => {
    renderMenu('librarian')

    expect(screen.getByRole('link', { name: 'ثبت منبع' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'کاربران و نقش‌ها' })).not.toBeInTheDocument()
  })

  it('مدیر همه بخش‌ها را می‌بیند', () => {
    renderMenu('admin')

    expect(screen.getByRole('link', { name: 'ثبت منبع' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'کاربران و نقش‌ها' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'سابقه عملیات' })).toBeInTheDocument()
  })

  it('صفحه جاری با aria-current مشخص می‌شود', () => {
    renderMenu('user')

    expect(screen.getByRole('link', { name: 'پیشخوان' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'فهرست منابع' })).not.toHaveAttribute('aria-current')
  })
})
