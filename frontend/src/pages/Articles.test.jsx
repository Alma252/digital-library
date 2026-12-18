import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { AuthProvider } from '../context/AuthContext.jsx'
import { clearTokens, setTokens } from '../api/tokens.js'

function openJournal(userId) {
  clearTokens()
  if (userId) setTokens({ access: 'mock-access-' + userId })
  return render(<MemoryRouter initialEntries={['/articles']}><AuthProvider><App /></AuthProvider></MemoryRouter>)
}

it('publishes a post, filters it, updates a single vote and displays the reader comment', async () => {
  const author = openJournal(1)
  await userEvent.click(await screen.findByText(/نوشتن مقاله/))
  await userEvent.type(await screen.findByLabelText('عنوان مقاله'), 'شعر فارسی')
  await userEvent.type(screen.getByLabelText('متن مقاله'), 'متن نوشته')
  await userEvent.selectOptions(screen.getByRole('combobox'), await screen.findByRole('option', { name: 'ادبیات' }))
  await userEvent.click(screen.getByText('انتشار مقاله'))
  expect(await screen.findByText('ویرایش مقاله')).toBeVisible()
  author.unmount()
  const reader = openJournal(3)
  await userEvent.click(await screen.findByRole('button', { name: 'تاریخ' }))
  expect(await screen.findByText(/هنوز در این موضوع/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'همه' }))
  await userEvent.click(await screen.findByText('شعر فارسی'))
  await userEvent.click(await screen.findByLabelText('۳ ستاره'))
  await userEvent.click(screen.getByLabelText('۵ ستاره'))
  expect(await screen.findByText('۵ از ۵ · ۱ رأی')).toBeVisible()
  await userEvent.type(screen.getByLabelText('نظر شما'), 'خواندم')
  await userEvent.click(screen.getByText('ثبت نظر'))
  expect(await screen.findByText('خواندم')).toBeVisible()
  expect(screen.queryByText('ویرایش مقاله')).toBeNull()
  reader.unmount()
  openJournal()
  await userEvent.click(await screen.findByText('شعر فارسی'))
  expect(await screen.findByText('برای امتیازدهی وارد شوید')).toBeVisible()
  expect(screen.queryByLabelText('۵ ستاره')).toBeNull()
})

it('previews, keeps and removes the featured image in the editor and list', async () => {
  const create = URL.createObjectURL
  const revoke = URL.revokeObjectURL
  let seq = 0
  URL.createObjectURL = vi.fn(() => 'blob:article-' + ++seq)
  URL.revokeObjectURL = vi.fn()
  try {
    openJournal(1)
    await userEvent.click(await screen.findByText(/نوشتن مقاله/))
    await userEvent.type(await screen.findByLabelText('عنوان مقاله'), 'نمونه تصویری')
    await userEvent.type(screen.getByLabelText('متن مقاله'), 'یک متن')
    const picker = screen.getByLabelText('تصویر شاخص مقاله')
    const large = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })
    await userEvent.upload(picker, large)
    expect(screen.getByText(/حجم تصویر نباید/)).toBeVisible()
    expect(screen.getByText('انتشار مقاله')).toBeDisabled()
    await userEvent.upload(picker, new File(['mock'], 'pic.jpg', { type: 'image/jpeg' }))
    expect(screen.getByAltText('پیش‌نمایش تصویر انتخاب‌شده')).toBeVisible()
    await userEvent.click(screen.getByText('انتشار مقاله'))
    const photo = await screen.findByAltText('تصویر مقاله «نمونه تصویری»')
    const src = photo.getAttribute('src')
    expect(src).toMatch(/^blob:/)
    await userEvent.click(screen.getByText('همه نوشته‌ها'))
    const title = await screen.findByText('نمونه تصویری')
    expect(title.closest('article').querySelector('img')).toHaveAttribute('src', src)
    await userEvent.click(title)
    await userEvent.click(await screen.findByText('ویرایش مقاله'))
    await userEvent.click(await screen.findByText('حذف تصویر'))
    await userEvent.click(screen.getByText('بازگرداندن تصویر'))
    expect(screen.getByAltText('تصویر فعلی مقاله')).toHaveAttribute('src', src)
    await userEvent.click(screen.getByText('حذف تصویر'))
    await userEvent.click(screen.getByText('ذخیره تغییرات'))
    expect(await screen.findByText('همه نوشته‌ها')).toBeVisible()
    expect(screen.queryByAltText('تصویر مقاله «نمونه تصویری»')).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(src)
  } finally {
    URL.createObjectURL = create
    URL.revokeObjectURL = revoke
  }
})
