import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Grants from './Grants.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderGrants() {
  return render(
    <MemoryRouter>
      <Grants />
    </MemoryRouter>,
  )
}

describe('پنل مجوزهای اختصاصی (F7)', () => {
  beforeEach(() => clearTokens())

  it('فهرست مجوزها را با گیرنده، هدف و وضعیت نشان می‌دهد', async () => {
    signInAs(1)
    renderGrants()

    // مجوز seed: کاربر user روی منبع «مقدمه‌ای بر منطق»، فعال
    const row = (await screen.findByText('مقدمه‌ای بر منطق')).closest('tr')
    expect(row).not.toBeNull()
    expect(within(row).getByText('user')).toBeInTheDocument()
    expect(within(row).getByText('فعال')).toBeInTheDocument()
    expect(within(row).getByText('مطالعه')).toBeInTheDocument()
  })

  it('لغو با تأیید و نام هدف انجام می‌شود', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderGrants()

    await user.click(
      await screen.findByRole('button', { name: 'لغو مجوز user روی مقدمه‌ای بر منطق' }),
    )

    const dialog = screen.getByRole('dialog', { name: 'لغو مجوز' })
    expect(within(dialog).getByText(/مقدمه‌ای بر منطق/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'بله، لغو کن' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText(/مجوز «user» لغو شد/)).toBeInTheDocument()
  })

  it('اعطای مجوز کار می‌کند و تکرار همان مجوز ۴۰۹ می‌گیرد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderGrants()

    // همان مجوز را دو بار می‌فرستیم: بار اول ۲۰۱، بار دوم ۴۰۹ already_exists
    async function submit(userId, resourceId) {
      await user.click(screen.getByRole('button', { name: 'اعطای مجوز جدید' }))
      const form = screen.getByRole('button', { name: 'اعطای مجوز' }).closest('form')
      await user.selectOptions(within(form).getByRole('combobox', { name: /کاربر/ }), userId)
      await user.selectOptions(within(form).getByRole('combobox', { name: /منبع/ }), resourceId)
      await user.click(within(form).getByRole('button', { name: 'اعطای مجوز' }))
    }

    await submit('3', '00000000-0000-4000-8000-000000000011')
    expect(await screen.findByText('مجوز ثبت شد.')).toBeInTheDocument()

    await submit('3', '00000000-0000-4000-8000-000000000011')
    expect(await screen.findByText(/مجوز یکسانی از قبل وجود دارد \(شناسه/)).toBeInTheDocument()
  })

  it('فرم خالی ارسال نمی‌شود و خطا زیر همان فیلد می‌آید', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderGrants()

    await user.click(screen.getByRole('button', { name: 'اعطای مجوز جدید' }))
    const form = screen.getByRole('button', { name: 'اعطای مجوز' }).closest('form')
    await user.click(within(form).getByRole('button', { name: 'اعطای مجوز' }))

    expect(within(form).getByText('کاربر را انتخاب کنید.')).toBeInTheDocument()
    expect(within(form).getByText('منبع را انتخاب کنید.')).toBeInTheDocument()
    expect(screen.queryByText('مجوز ثبت شد.')).not.toBeInTheDocument()
  })

  it('انتخاب «امروز» برای پایان اعتبار رد نمی‌شود', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderGrants()

    await user.click(screen.getByRole('button', { name: 'اعطای مجوز جدید' }))
    const form = screen.getByRole('button', { name: 'اعطای مجوز' }).closest('form')
    await user.selectOptions(within(form).getByRole('combobox', { name: /کاربر/ }), '3')
    await user.selectOptions(
      within(form).getByRole('combobox', { name: /منبع/ }),
      '00000000-0000-4000-8000-000000000012',
    )
    // پایان اعتبار = امروز؛ با انتهای روز (T23:59:59Z) معتبر است
    const today = new Date()
    const value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
      today.getDate(),
    ).padStart(2, '0')}`
    fireEvent.change(within(form).getByLabelText('پایان اعتبار'), { target: { value } })
    await user.click(within(form).getByRole('button', { name: 'اعطای مجوز' }))

    expect(await screen.findByText('مجوز ثبت شد.')).toBeInTheDocument()
  })

  it('پنجره‌ی تأیید فوکوس روی دکمه‌ی اصلی دارد و با Esc بسته می‌شود', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderGrants()

    await user.click(await screen.findByRole('button', { name: 'لغو مجوز admin روی علوم پایه' }))

    const dialog = screen.getByRole('dialog', { name: 'لغو مجوز' })
    const confirm = within(dialog).getByRole('button', { name: 'بله، لغو کن' })
    expect(confirm).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByText(/لغو شد/)).not.toBeInTheDocument()
  })

  it('کاربر عادی پیام «فقط برای مدیر» می‌بیند', async () => {
    signInAs(2)
    renderGrants()

    expect(await screen.findByText('فهرست مجوزها بارگذاری نشد')).toBeInTheDocument()
    expect(screen.getByText(/فقط برای مدیر سامانه است/)).toBeInTheDocument()
  })
})
