import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Activity from './Activity.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderActivity(initialEntry = '/dashboard/activity') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Activity />
    </MemoryRouter>,
  )
}

const dataRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)

describe('پنل سابقه عملیات (F8)', () => {
  beforeEach(() => clearTokens())

  it('رکوردها را با زمان، کاربر، نتیجه و توضیح نشان می‌دهد', async () => {
    signInAs(1)
    renderActivity()

    const table = await screen.findByRole('table', { name: 'سابقه عملیات' })
    // ۱۷ رکورد داریم؛ صفحه‌ی پیش‌فرض ۱۰ رکورد نشان می‌دهد
    expect(within(table).getAllByRole('row')).toHaveLength(11)
    expect(within(table).getAllByText('انتشار منبع')).toHaveLength(2)
    expect(within(table).getByText('تغییر سیاست دسترسی')).toBeInTheDocument()
    // نتیجه همیشه با متن می‌آید، نه فقط رنگ
    expect(within(table).getAllByText('موفق').length).toBeGreaterThan(0)
    expect(within(table).getByText('ناموفق')).toBeInTheDocument()
    expect(within(table).getByText('public → restricted')).toBeInTheDocument()
  })

  it('رکورد بدون کاربر با «سیستم» نمایش داده می‌شود', async () => {
    signInAs(1)
    renderActivity()

    await screen.findByRole('table', { name: 'سابقه عملیات' })
    const systemRow = screen.getByText('سیستم').closest('tr')
    expect(within(systemRow).getByText('استخراج متن فایل')).toBeInTheDocument()
    expect(within(systemRow).getByText('file.extract')).toBeInTheDocument()
  })

  it('فیلتر نتیجه در آدرس می‌نشیند و فقط رکوردهای ناموفق را می‌آورد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderActivity()

    await screen.findByRole('table', { name: 'سابقه عملیات' })
    await user.selectOptions(screen.getByLabelText('نتیجه'), 'failure')
    await user.click(screen.getByRole('button', { name: 'اعمال فیلتر' }))

    await waitFor(() => expect(dataRows()).toHaveLength(2))
    expect(dataRows().every((row) => within(row).queryByText('ناموفق'))).toBe(true)
  })

  it('فیلتر کاربر فقط رکوردهای همان کاربر را می‌دهد (بدون «سیستم»)', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderActivity()

    await screen.findByRole('table', { name: 'سابقه عملیات' })
    await user.selectOptions(screen.getByLabelText('کاربر'), '1')
    await user.click(screen.getByRole('button', { name: 'اعمال فیلتر' }))

    await waitFor(() => expect(dataRows()).toHaveLength(10))
    expect(dataRows().every((row) => within(row).queryByText('admin'))).toBe(true)
    const table = screen.getByRole('table', { name: 'سابقه عملیات' })
    expect(within(table).queryByText('سیستم')).not.toBeInTheDocument()
    // «librarian» فقط در گزینه‌های فیلتر کاربر می‌ماند، نه در جدول
    expect(within(table).queryByText('librarian')).not.toBeInTheDocument()
  })

  it('بازه‌ی برعکس ۴۰۰ می‌گیرد و خطا زیر «تا تاریخ» می‌آید', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderActivity()

    await screen.findByRole('table', { name: 'سابقه عملیات' })
    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '2026-12-13' } })
    fireEvent.change(screen.getByLabelText('تا تاریخ'), { target: { value: '2026-12-01' } })
    await user.click(screen.getByRole('button', { name: 'اعمال فیلتر' }))

    expect(
      await screen.findByText('بازه‌ی زمانی برعکس است؛ پایان باید بعد از شروع باشد.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('بازه‌ی درست فیلتر می‌کند و include‌بودن هر دو سر بازه را نگه می‌دارد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderActivity('/dashboard/activity?from=2026-12-12&to=2026-12-12')

    await screen.findByRole('table', { name: 'سابقه عملیات' })
    // چهار رکورد در ۱۲ دسامبر: انتشار ناموفق، بایگانی، حذف و استخراج سیستم
    expect(dataRows()).toHaveLength(4)
    expect(screen.getByText('سیستم')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'پاک کردن فیلترها' }))
    await waitFor(() => expect(dataRows()).toHaveLength(10))
  })

  it('فقط خواندنی است؛ دکمه‌ی ویرایش یا حذف رکورد ندارد', async () => {
    signInAs(1)
    renderActivity()

    await screen.findByRole('table', { name: 'سابقه عملیات' })
    const buttons = screen.getAllByRole('button').map((button) => button.textContent)
    expect(buttons.some((text) => /ویرایش|حذف/.test(text))).toBe(false)
    expect(screen.getByText(/فقط خواندنی است/)).toBeInTheDocument()
  })

  it('کتابدار پیام «فقط برای مدیر» می‌بیند', async () => {
    signInAs(2)
    renderActivity()

    expect(await screen.findByText('سابقه عملیات بارگذاری نشد')).toBeInTheDocument()
    expect(screen.getByText('این بخش فقط برای مدیر سامانه است.')).toBeInTheDocument()
  })
})
