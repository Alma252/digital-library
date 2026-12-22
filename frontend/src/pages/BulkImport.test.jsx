import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTokens, setTokens } from '../api/tokens.js'
import { authors, resources } from '../api/mock/data.js'
import BulkImport from './BulkImport.jsx'

const signInAs = (id) => setTokens({ access: `mock-access-${id}-1`, refresh: `mock-refresh-${id}` })

function renderBulk() {
  return render(
    <MemoryRouter initialEntries={['/panel/bulk']}>
      <BulkImport />
    </MemoryRouter>,
  )
}

const csvFile = (content, name = 'resources.csv') => new File([content], name, { type: 'text/csv' })

const upload = async (user, file) => {
  await user.upload(screen.getByLabelText('فایل CSV'), file)
  await user.click(screen.getByRole('button', { name: 'ثبت گروهی' }))
}

const initialResourceIds = new Set(resources.map((resource) => resource.id))
const initialAuthorIds = new Set(authors.map((author) => author.id))

beforeEach(() => clearTokens())

afterEach(() => {
  vi.unstubAllGlobals()
  for (let index = resources.length - 1; index >= 0; index -= 1) {
    if (!initialResourceIds.has(resources[index].id)) resources.splice(index, 1)
  }
  for (let index = authors.length - 1; index >= 0; index -= 1) {
    if (!initialAuthorIds.has(authors[index].id)) authors.splice(index, 1)
  }
})

describe('ثبت گروهی منابع (F12)', () => {
  it('قالب CSV با سرستون‌ها و UTF-8 BOM دریافت می‌شود', async () => {
    signInAs(2)
    const blobs = []
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn((blob) => {
        blobs.push(blob)
        return 'blob:template'
      }),
      revokeObjectURL: vi.fn(),
    })
    const user = userEvent.setup()
    renderBulk()

    await user.click(screen.getByRole('button', { name: 'دریافت قالب CSV' }))

    await waitFor(() => expect(blobs).toHaveLength(1))
    const text = await blobs[0].text()
    expect(text).toContain('title,authors,categories,tags')
    if (typeof blobs[0].arrayBuffer === 'function') {
      const bytes = new Uint8Array(await blobs[0].arrayBuffer())
      expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf])
    }
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:template')
  })

  it('ردیف ساخته‌شده، مشابه رد‌شده و ردیف نامعتبر را با شمارش نشان می‌دهد', async () => {
    signInAs(2)
    const user = userEvent.setup()
    renderBulk()

    const csv = [
      'title,authors,categories,tags,access_policy',
      'کتاب آزمایشی گروهی,سارا محمدی,ادبیات,آموزشی,public',
      'تاریخ معاصر ایران,سارا محمدی,تاریخ,,public',
      ',علی رضایی,دسته‌ی ناموجود,,public',
    ].join('\n')
    await upload(user, csvFile(csv))

    expect(await screen.findByText(/۳ ردیف بررسی شد/)).toBeInTheDocument()
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4)

    const created = rows[1]
    expect(within(created).getByText('کتاب آزمایشی گروهی')).toBeInTheDocument()
    expect(within(created).getByText('ساخته شد')).toBeInTheDocument()
    expect(within(created).getByRole('link', { name: 'مشاهده‌ی منبع' })).toBeInTheDocument()

    const skipped = rows[2]
    expect(within(skipped).getByText('مشابه؛ رد شد')).toBeInTheDocument()
    expect(within(skipped).getByText(/منبعی با عنوان مشابه وجود دارد/)).toBeInTheDocument()
    expect(within(skipped).getByRole('link', { name: 'منبع مشابه' })).toBeInTheDocument()

    const rejected = rows[3]
    expect(within(rejected).getByText('نامعتبر')).toBeInTheDocument()
    expect(within(rejected).getByText('این فیلد الزامی است.')).toBeInTheDocument()
    expect(within(rejected).getByText(/نام یافت نشد: دسته‌ی ناموجود/)).toBeInTheDocument()

    // منبع تازه در داده‌ی mock ساخته و پیش‌نویس است؛ ردیف مشابه منبعی نساخته است.
    const newResources = resources.filter((resource) => !initialResourceIds.has(resource.id))
    expect(newResources).toHaveLength(1)
    expect(newResources[0]).toMatchObject({
      title: 'کتاب آزمایشی گروهی',
      status: 'draft',
      access_policy: 'public',
    })
  })

  it('با گزینه‌ی «ساخت منابع مشابه» ردیف مشابه ساخته می‌شود و هشدار می‌گیرد', async () => {
    signInAs(2)
    const user = userEvent.setup()
    renderBulk()

    await user.click(screen.getByLabelText('ساخت منابع مشابه'))
    const csv = ['title,categories', 'تاریخ معاصر ایران,تاریخ'].join('\n')
    await upload(user, csvFile(csv))

    expect(await screen.findByText(/۱ ردیف بررسی شد/)).toBeInTheDocument()
    const result = screen.getByRole('table')
    expect(within(result).getByText('ساخته شد')).toBeInTheDocument()
    expect(within(result).queryByText('مشابه؛ رد شد')).not.toBeInTheDocument()
    expect(within(result).getByText(/منبعی با عنوان مشابه وجود دارد/)).toBeInTheDocument()
    expect(resources.filter((resource) => !initialResourceIds.has(resource.id))).toHaveLength(1)
  })

  it('بدون فایل یا با پسوند غیر CSV درخواستی نمی‌فرستد', async () => {
    signInAs(2)
    const user = userEvent.setup()
    renderBulk()

    await user.click(screen.getByRole('button', { name: 'ثبت گروهی' }))
    expect(await screen.findByText('فایل CSV را انتخاب کنید.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('فایل CSV'), {
      target: { files: [new File(['x'], 'resources.txt', { type: 'text/plain' })] },
    })
    await user.click(screen.getByRole('button', { name: 'ثبت گروهی' }))
    expect(await screen.findByText('فقط فایل CSV پذیرفته می‌شود.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('خطای کل فایل (ستون ناشناخته) زیر فیلد فایل نشان داده می‌شود', async () => {
    signInAs(2)
    const user = userEvent.setup()
    renderBulk()

    await upload(user, csvFile('title,unknown\nکتاب,مقدار'))

    expect(
      await screen.findByText(/ستون title الزامی است و ستون ناشناخته یا تکراری مجاز نیست/),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('فایل CSV')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('کاربر عادی اجازه‌ی ثبت گروهی ندارد', async () => {
    signInAs(3)
    const user = userEvent.setup()
    renderBulk()

    await upload(user, csvFile('title\nکتاب آزمایشی'))

    expect(await screen.findByRole('alert')).toHaveTextContent('شما اجازه‌ی ثبت گروهی ندارید.')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})
