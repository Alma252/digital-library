import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Categories from './Categories.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderPage() {
  return render(
    <MemoryRouter>
      <Categories />
    </MemoryRouter>,
  )
}

describe('پنل دسته‌بندی (F10)', () => {
  beforeEach(() => clearTokens())

  it('درخت را با شمارش زیردسته و منبع نشان می‌دهد و فقط تا سطح سوم زیردسته اضافه می‌شود', async () => {
    signInAs(1)
    renderPage()

    expect(await screen.findByRole('heading', { name: 'دسته‌بندی‌ها' })).toBeInTheDocument()
    expect(await screen.findByText('ادبیات')).toBeInTheDocument()
    expect(await screen.findByText('شعر معاصر')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'افزودن زیردسته به ادبیات' })).toBeInTheDocument()
    // «شعر معاصر» سطح سوم است و زیردسته نمی‌گیرد
    expect(screen.queryByRole('button', { name: 'افزودن زیردسته به شعر معاصر' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'افزودن زیردسته به شعر' })).toBeInTheDocument()
  })

  it('نام تکراری با املای دیگر زیر نام خطا می‌دهد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('ادبیات')

    await user.click(screen.getByRole('button', { name: 'ساخت دسته جدید' }))
    await user.type(screen.getByLabelText(/نام/), 'کتاب آزمون صفحه')
    await user.click(screen.getByRole('button', { name: 'ساخت دسته' }))
    expect(await screen.findByText(/دسته «کتاب آزمون صفحه» ساخته شد/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'ساخت دسته جدید' }))
    await user.type(screen.getByLabelText(/نام/), 'كتاب آزمون صفحه')
    await user.click(screen.getByRole('button', { name: 'ساخت دسته' }))

    expect(
      await screen.findByText(/این نام قبلاً ثبت شده است/),
    ).toBeInTheDocument()
  })

  it('عمق بیشتر از سه سطح با خطای parent_id رد می‌شود', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('شعر')

    await user.click(screen.getByRole('button', { name: 'ویرایش شعر' }))
    // «شعر» یک زیردسته دارد؛ بردنش زیر «تاریخ معاصر» (سطح ۲) عمق ۴ می‌سازد
    await user.selectOptions(screen.getByLabelText('دسته‌ی والد'), '8')
    await user.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))

    expect(await screen.findByText('درخت دسته‌ها حداکثر 3 سطح می‌تواند باشد.')).toBeInTheDocument()
  })

  it('حذف دسته‌ی در حال استفاده خطوط فارسی usage را نشان می‌دهد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('ادبیات')

    await user.click(screen.getByRole('button', { name: 'حذف ادبیات' }))
    const dialog = screen.getByRole('dialog', { name: 'حذف دسته' })
    expect(within(dialog).getByText(/ادبیات/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'بله، حذف کن' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('این دسته در حال استفاده است و حذف نمی‌شود:')
    expect(alert).toHaveTextContent(/زیردسته/)
    expect(alert).toHaveTextContent(/منبع/)
    expect(alert).toHaveTextContent(/طرح اشتراک/)
    // librarians فعلاً همیشه صفر است و خطی برایش نمی‌آید
    expect(alert).not.toHaveTextContent(/کتابدار/)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('در حالت جست‌وجو والدِ خارج از نتایج درست نمایش داده می‌شود و تغییر والد غیرفعال است', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('ادبیات')

    await user.type(screen.getByLabelText('جست‌وجو'), 'شعر')
    await user.click(screen.getByRole('button', { name: 'جست‌وجو' }))
    await screen.findByText('شعر معاصر')
    await user.click(screen.getByRole('button', { name: 'ویرایش شعر' }))

    const parentSelect = screen.getByLabelText('دسته‌ی والد')
    expect(parentSelect).toBeDisabled()
    expect(parentSelect).toHaveValue('1')
    expect(within(parentSelect).getByRole('option', { name: 'ادبیات' })).toBeInTheDocument()
    expect(screen.getByText('در حالت جست‌وجو تغییر والد غیرفعال است.')).toBeInTheDocument()
  })

  it('حذف دسته‌ی بدون استفاده با تأیید انجام می‌شود', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('ادبیات')

    await user.click(screen.getByRole('button', { name: 'ساخت دسته جدید' }))
    await user.type(screen.getByLabelText(/نام/), 'دسته موقت حذف')
    await user.click(screen.getByRole('button', { name: 'ساخت دسته' }))
    await screen.findByText(/دسته «دسته موقت حذف» ساخته شد/)

    await user.click(await screen.findByRole('button', { name: 'حذف دسته موقت حذف' }))
    const dialog = screen.getByRole('dialog', { name: 'حذف دسته' })
    await user.click(within(dialog).getByRole('button', { name: 'بله، حذف کن' }))

    expect(await screen.findByText(/دسته «دسته موقت حذف» حذف شد/)).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'حذف دسته موقت حذف' })).not.toBeInTheDocument(),
    )
  })
})
