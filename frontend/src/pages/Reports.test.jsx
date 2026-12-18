import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Reports from './Reports.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderReports() {
  return render(
    <MemoryRouter initialEntries={['/dashboard/reports']}>
      <Reports />
    </MemoryRouter>,
  )
}

const cardFor = (heading) =>
  screen.getByRole('heading', { name: heading, level: 3 }).closest('article')

const submit = async (user) => {
  await user.click(screen.getByRole('button', { name: 'نمایش گزارش' }))
}

describe('پنل گزارش‌ها (F11)', () => {
  beforeEach(() => clearTokens())

  it('شاخص‌های مصرف را با تعریف سرور نشان می‌دهد و مشاهده‌ی صفحه جدا از دانلود موفق است', async () => {
    signInAs(1)
    renderReports()

    await screen.findByRole('heading', { name: 'مصرف در بازه' })

    const pageViews = cardFor('مشاهده‌ی صفحه')
    expect(within(pageViews).getByText('۸')).toBeInTheDocument()
    expect(within(pageViews).getByText(/این عدد به دریافت فایل ربطی ندارد/)).toBeInTheDocument()
    expect(pageViews).toHaveClass('report-card--page-view')

    const downloads = cardFor('دانلود موفق')
    expect(within(downloads).getByText('۴')).toBeInTheDocument()
    expect(within(downloads).getByText(/دیدن صفحه‌ی منبع دانلود حساب نمی‌شود/)).toBeInTheDocument()
    expect(pageViews).not.toBe(downloads)

    expect(within(cardFor('مطالعه‌ی آنلاین موفق')).getByText('۳')).toBeInTheDocument()
    expect(within(cardFor('مطالعه‌ی ناموفق')).getByText('۱')).toBeInTheDocument()
    expect(within(cardFor('دانلود ناموفق')).getByText('۱')).toBeInTheDocument()
    expect(within(cardFor('کاربران فعال در بازه')).getByText('۲')).toBeInTheDocument()
    expect(screen.getByText(/بازه‌ی سنجیده‌شده \(UTC\)/)).toBeInTheDocument()
  })

  it('منابع و کاربران زیر عنوان «وضعیت همین لحظه» و جدا از بازه آمده‌اند', async () => {
    signInAs(1)
    renderReports()

    const snapshot = (await screen.findByRole('heading', { name: 'وضعیت همین لحظه' })).closest('section')
    expect(within(snapshot).getByText(/با تغییر بازه عوض/)).toBeInTheDocument()
    expect(within(snapshot).getByText('کل منابع').closest('div')).toHaveTextContent('۲۶')
    expect(within(snapshot).getByText('کل کاربران').closest('div')).toHaveTextContent('۷')
    expect(screen.getByText('منابع ساخته‌شده در بازه')).toBeInTheDocument()
  })

  it('بازه‌ی بیش از ۳۶۶ روز خطا زیر «تا تاریخ» نشان می‌دهد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderReports()
    await screen.findByRole('heading', { name: 'مصرف در بازه' })

    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '2024-01-01' } })
    fireEvent.change(screen.getByLabelText('تا تاریخ'), { target: { value: '2025-01-01' } })
    await submit(user)

    const toField = screen.getByLabelText('تا تاریخ').closest('.field')
    expect(await within(toField).findByText('بازه نباید بیشتر از 366 روز باشد.')).toBeInTheDocument()
    expect(screen.getByLabelText('تا تاریخ')).toHaveAttribute('aria-invalid', 'true')
  })

  it('وقتی to فرستاده نشود، خطای بازه زیر «از تاریخ» می‌آید', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderReports()
    await screen.findByRole('heading', { name: 'مصرف در بازه' })

    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '2020-01-01' } })
    fireEvent.change(screen.getByLabelText('تا تاریخ'), { target: { value: '' } })
    await submit(user)

    const fromField = screen.getByLabelText('از تاریخ').closest('.field')
    expect(await within(fromField).findByText('بازه نباید بیشتر از 366 روز باشد.')).toBeInTheDocument()
  })

  it('صفر معتبر است، بازه‌ی پاسخ را نشان می‌دهد و نتیجه‌ی خالی پیام درست دارد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderReports()
    await screen.findByRole('heading', { name: 'مصرف در بازه' })

    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '2020-01-01' } })
    fireEvent.change(screen.getByLabelText('تا تاریخ'), { target: { value: '2020-01-01' } })
    await user.selectOptions(screen.getByLabelText('شاخص'), 'download')
    await submit(user)

    await waitFor(() => expect(within(cardFor('مشاهده‌ی صفحه')).getByText('۰')).toBeInTheDocument())
    expect(
      document.querySelector('time[datetime="2020-01-01T00:00:00Z"]'),
    ).toBeInTheDocument()
    expect(
      document.querySelector('time[datetime="2020-01-01T23:59:59Z"]'),
    ).toBeInTheDocument()

    expect(await screen.findByText('در این بازه رویدادی ثبت نشده')).toBeInTheDocument()
  })

  it('رتبه‌بندی منابع را با شاخص و limit انتخاب‌شده نشان می‌دهد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderReports()

    const table = await screen.findByRole('table', { name: 'پرمراجعه‌ترین منابع بر اساس مشاهده‌ی صفحه' })
    expect(within(table).getAllByRole('row')).toHaveLength(7)
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('تاریخ معاصر ایران')
    expect(within(within(table).getAllByRole('row')[1]).getByText('۲')).toBeInTheDocument()

    const metricField = screen.getByLabelText('شاخص').closest('.field')
    expect(within(metricField).getByText(/تعداد دفعاتی که صفحه‌ی یک منبع/)).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('شاخص'), 'download')
    fireEvent.change(screen.getByLabelText('تعداد نمایش'), { target: { value: '1' } })
    await submit(user)

    const downloadTable = await screen.findByRole('table', {
      name: 'پرمراجعه‌ترین منابع بر اساس دانلود موفق',
    })
    expect(within(downloadTable).getAllByRole('row')).toHaveLength(2)
    expect(within(downloadTable).getAllByRole('row')[1]).toHaveTextContent('تاریخ معاصر ایران')
    expect(within(downloadTable).getAllByRole('row')[1]).toHaveTextContent('۲')
    expect(within(metricField).getByText(/تعداد دانلودهای موفق/)).toBeInTheDocument()
  })

  it('کتابدار پیام «فقط برای مدیر» می‌بیند', async () => {
    signInAs(2)
    renderReports()

    expect(await screen.findByText('گزارش‌ها بارگذاری نشد')).toBeInTheDocument()
    expect((await screen.findAllByText('این بخش فقط برای مدیر سامانه است.')).length).toBeGreaterThan(0)
  })
})
