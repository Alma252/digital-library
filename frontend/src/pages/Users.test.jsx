import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Users from './Users.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderUsers() {
  return render(
    <MemoryRouter>
      <Users />
    </MemoryRouter>,
  )
}

describe('پنل کاربران و نقش‌ها (F5)', () => {
  beforeEach(() => clearTokens())

  it('فهرست کاربران را با نقش و وضعیت نشان می‌دهد', async () => {
    signInAs(1)
    renderUsers()

    const row = (await screen.findByText('librarian')).closest('tr')
    expect(row).not.toBeNull()
    expect(within(row).getByText('librarian@example.com')).toBeInTheDocument()
    expect(within(row).getByRole('combobox', { name: 'نقش librarian' })).toHaveDisplayValue('کتابدار')
    expect(within(row).getByText('فعال')).toBeInTheDocument()
  })

  it('حساب خود مدیر قابل تغییر نیست', async () => {
    signInAs(1)
    renderUsers()

    const row = (await screen.findByText('admin@example.com')).closest('tr')
    expect(within(row).getByRole('combobox', { name: 'نقش admin' })).toBeDisabled()
    expect(within(row).getByRole('button', { name: 'غیرفعال کردن admin' })).toBeDisabled()
    expect(within(row).getByText('حساب خودتان')).toBeInTheDocument()
  })

  it('ردیف superuser هم مثل حساب خود مدیر بسته است', async () => {
    signInAs(1)
    renderUsers()

    const row = (await screen.findByText('superadmin@example.com')).closest('tr')
    expect(within(row).getByRole('combobox', { name: 'نقش superadmin' })).toBeDisabled()
    expect(within(row).getByRole('button', { name: 'غیرفعال کردن superadmin' })).toBeDisabled()
    expect(within(row).getByText('حساب مدیر از این مسیر تغییرپذیر نیست')).toBeInTheDocument()
  })

  it('قاعده‌ی رمز سمت فرانت تکرار نمی‌شود و خطای سرور زیر فیلد می‌آید', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderUsers()

    await user.click(await screen.findByRole('button', { name: 'ساخت کاربر جدید' }))
    const form = screen.getByRole('button', { name: 'ساخت کاربر' }).closest('form')
    await user.type(within(form).getByLabelText(/نام کاربری/), 'shortpass')
    await user.type(within(form).getByLabelText(/ایمیل/), 'shortpass@example.com')
    await user.type(within(form).getByLabelText(/رمز عبور/), '123')
    await user.click(within(form).getByRole('button', { name: 'ساخت کاربر' }))

    // پیام از سرور (mock) می‌آید، نه از یک قاعده‌ی تکراری در فرم؛
    // متن هم همان خروجی validate_password جنگو با LANGUAGE_CODE='en-us' است
    expect(
      await within(form).findByText(
        'This password is too short. It must contain at least 8 characters.',
      ),
    ).toBeInTheDocument()
  })

  it('غیرفعال‌کردن با تأیید نام کاربر انجام می‌شود و انصراف چیزی را عوض نمی‌کند', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderUsers()

    await user.click(await screen.findByRole('button', { name: 'غیرفعال کردن librarian' }))

    const dialog = screen.getByRole('dialog', { name: 'غیرفعال کردن حساب' })
    expect(within(dialog).getByText(/librarian/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'بله، غیرفعال کن' })).toHaveFocus()

    await user.click(within(dialog).getByRole('button', { name: 'انصراف' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText(/غیرفعال شد/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'غیرفعال کردن librarian' })).toBeInTheDocument()
  })

  it('تغییر نقش با تأیید انجام می‌شود و پیام ورود دوباره می‌دهد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderUsers()

    const row = (await screen.findByText('user@example.com')).closest('tr')
    await user.selectOptions(within(row).getByRole('combobox', { name: 'نقش user' }), 'librarian')

    const dialog = screen.getByRole('dialog', { name: 'تغییر نقش' })
    expect(within(dialog).getByText(/از «کاربر» به «کتابدار»/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'بله، نقش را عوض کن' }))

    expect(
      await screen.findByText('نقش «user» به «کتابدار» تغییر کرد. کاربر باید دوباره وارد شود.'),
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'نقش user' })).toHaveDisplayValue('کتابدار'),
    )
  })

  it('فرم خالی ساخته نمی‌شود و خطا زیر فیلد می‌آید', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderUsers()

    await user.click(await screen.findByRole('button', { name: 'ساخت کاربر جدید' }))
    const form = screen.getByRole('button', { name: 'ساخت کاربر' }).closest('form')
    await user.click(within(form).getByRole('button', { name: 'ساخت کاربر' }))

    expect(within(form).getByText('نام کاربری را وارد کنید.')).toBeInTheDocument()
    expect(within(form).getByText('ایمیل را وارد کنید.')).toBeInTheDocument()
    expect(within(form).getByText('رمز عبور را وارد کنید.')).toBeInTheDocument()
  })

  it('ساخت کاربر جدید فقط با نقش librarian یا user ممکن است', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderUsers()

    await user.click(await screen.findByRole('button', { name: 'ساخت کاربر جدید' }))
    const form = screen.getByRole('button', { name: 'ساخت کاربر' }).closest('form')

    // فقط دو نقش قابل انتخاب است؛ گزینه‌ی «مدیر» وجود ندارد
    const roles = within(form).getByRole('combobox', { name: /نقش/ })
    expect(within(roles).queryByRole('option', { name: 'مدیر' })).not.toBeInTheDocument()

    await user.type(within(form).getByLabelText(/نام کاربری/), 'newstaff')
    await user.type(within(form).getByLabelText(/ایمیل/), 'newstaff@example.com')
    await user.type(within(form).getByLabelText(/رمز عبور/), 'catalog123')
    await user.selectOptions(roles, 'librarian')
    await user.click(within(form).getByRole('button', { name: 'ساخت کاربر' }))

    expect(await screen.findByText('کاربر «newstaff» ساخته شد.')).toBeInTheDocument()
    expect(await screen.findByText('newstaff@example.com')).toBeInTheDocument()
  })

  it('کاربر عادی پیام «فقط برای مدیر» می‌بیند', async () => {
    signInAs(2)
    renderUsers()

    expect(await screen.findByText('فهرست کاربران بارگذاری نشد')).toBeInTheDocument()
    expect(screen.getByText(/فقط برای مدیر سامانه است/)).toBeInTheDocument()
  })
})
