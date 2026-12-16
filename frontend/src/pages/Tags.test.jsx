import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import Tags from './Tags.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderPage() {
  return render(
    <MemoryRouter>
      <Tags />
    </MemoryRouter>,
  )
}

describe('پنل برچسب‌ها (F10)', () => {
  beforeEach(() => clearTokens())

  it('فهرست برچسب‌ها را با تعداد منابع نشان می‌دهد و برچسب جدید می‌سازد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByRole('heading', { name: 'برچسب‌ها' })).toBeInTheDocument()
    const row = (await screen.findByText('آموزشی')).closest('tr')
    expect(within(row).getByText(/منبع/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'ساخت برچسب جدید' }))
    await user.type(screen.getByLabelText(/نام/), 'برچسب صفحه آزمون')
    await user.click(screen.getByRole('button', { name: 'ساخت برچسب' }))

    expect(await screen.findByText(/برچسب «برچسب صفحه آزمون» ساخته شد/)).toBeInTheDocument()
    expect(await screen.findByText('برچسب صفحه آزمون')).toBeInTheDocument()
  })

  it('نام تکراری زیر name خطا می‌دهد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('آموزشی')

    await user.click(screen.getByRole('button', { name: 'ساخت برچسب جدید' }))
    await user.type(screen.getByLabelText(/نام/), 'آموزشي')
    await user.click(screen.getByRole('button', { name: 'ساخت برچسب' }))

    expect(await screen.findByText(/این نام قبلاً ثبت شده است/)).toBeInTheDocument()
  })

  it('حذف برچسب با هشدار تعداد منابع تأیید می‌شود و پیوند را برمی‌دارد', async () => {
    signInAs(1)
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('ادبی')

    await user.click(screen.getByRole('button', { name: 'حذف ادبی' }))
    const dialog = screen.getByRole('dialog', { name: 'حذف برچسب' })
    expect(within(dialog).getByText(/روی ۱ منبع حذف‌نشده استفاده شده است/)).toBeInTheDocument()
    expect(within(dialog).getByText(/پیوند برچسب از این منابع برداشته می‌شود/)).toBeInTheDocument()

    // انصراف چیزی را عوض نمی‌کند
    await user.click(within(dialog).getByRole('button', { name: 'انصراف' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('ادبی')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'حذف ادبی' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'بله، حذف کن' }))

    expect(await screen.findByText(/برچسب «ادبی» حذف شد/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('ادبی')).not.toBeInTheDocument())
  })
})
