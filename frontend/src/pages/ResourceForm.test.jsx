import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

const api = vi.hoisted(() => ({
  createResource: vi.fn(),
  updateResource: vi.fn(),
  getResource: vi.fn(),
  listAuthors: vi.fn(),
  listCategories: vi.fn(),
  listTags: vi.fn(),
  uploadResourceFile: vi.fn(),
  uploadResourceCover: vi.fn(),
  getResourceCover: vi.fn(),
  listSimilarResources: vi.fn(),
}))

vi.mock('../api/resources.js', () => api)

const auth = vi.hoisted(() => ({
  user: { id: 1, username: 'admin', role: 'admin' },
}))

vi.mock('../context/useAuth.js', () => ({
  useAuth: () => ({ user: auth.user }),
}))

import ResourceForm from './ResourceForm.jsx'

const existingResource = {
  id: '123',
  title: 'منبع آزمایشی',
  publisher: '',
  authors: [],
  categories: [],
  language: 'fa',
  publication_year: null,
  calendar: '',
  description: '',
  keywords: '',
  isbn: '',
  access_policy: 'public',
  updated_at: '2026-12-09T10:30:00Z',
  files: [],
}

function DetailStub() {
  const location = useLocation()
  const warnings = location.state?.warnings || []
  return (
    <div>
      <p>صفحه جزئیات</p>
      {warnings.map((warning) => <p key={warning.code}>{warning.message}</p>)}
    </div>
  )
}

function renderForm(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/resources/new" element={<ResourceForm />} />
        <Route path="/resources/:id/edit" element={<ResourceForm />} />
        <Route path="/resources/:id" element={<DetailStub />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ResourceForm file validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.listTags.mockResolvedValue([])
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
  })

  it('reloads a conflicted resource and preserves the draft and file', async () => {
    const latest = {
      ...existingResource,
      title: 'عنوان جدید سرور',
      publisher: 'ناشر جدید سرور',
      updated_at: '2026-12-09T11:00:00Z',
    }
    api.getResource.mockResolvedValueOnce(existingResource).mockResolvedValueOnce(latest)
    api.updateResource.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { code: 'edit_conflict', message: 'نسخهٔ جدیدتری وجود دارد.' },
      },
    })
    const user = userEvent.setup()
    renderForm('/resources/123/edit')
    await screen.findByRole('heading', { name: 'ویرایش منبع' })
    const title = screen.getByLabelText('عنوان *')
    await user.clear(title)
    await user.type(title, 'عنوان ویرایش من')
    const file = new File(['pdf'], 'resource.pdf', { type: 'application/pdf' })
    await user.upload(screen.getByLabelText('جایگزینی فایل'), file)
    const save = screen.getByRole('button', { name: 'ذخیره تغییرات' })
    await user.click(save)

    expect(api.updateResource).toHaveBeenNthCalledWith(1, '123', {
      title: 'عنوان ویرایش من',
      updated_at: existingResource.updated_at,
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('نسخهٔ جدیدتری وجود دارد.')
    expect(save).toBeDisabled()
    expect(api.uploadResourceFile).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'بارگذاری دوبارهٔ منبع' }))
    const keep = await screen.findByRole('button', { name: 'نگه داشتن مقادیر فرم برای این فیلدها' })
    expect(screen.getByRole('alert')).toHaveTextContent('عنوان')
    expect(title).toHaveValue('عنوان ویرایش من')
    expect(screen.getByLabelText('ناشر')).toHaveValue(latest.publisher)
    expect(save).toBeDisabled()

    await user.click(keep)
    await user.click(save)
    expect(api.updateResource).toHaveBeenNthCalledWith(2, '123', {
      title: 'عنوان ویرایش من',
      updated_at: latest.updated_at,
    })
    expect(api.uploadResourceFile).toHaveBeenCalledWith('123', file)
    await screen.findByText('صفحه جزئیات')
  })

  it.each([
    {
      path: '/resources/new',
      heading: 'ثبت منبع جدید',
      button: 'ثبت منبع',
      request: 'createResource',
    },
    {
      path: '/resources/123/edit',
      heading: 'ویرایش منبع',
      button: 'ذخیره تغییرات',
      request: 'updateResource',
    },
  ])(
    'does not submit an invalid file in $path',
    async ({ path, heading, button, request }) => {
      const user = userEvent.setup()
      renderForm(path)

      await screen.findByRole('heading', { name: heading })
      await user.type(screen.getByLabelText('عنوان *'), 'منبع آزمایشی')

      const invalidFile = new File(
        ['invalid content'],
        'document.txt',
        { type: 'text/plain' },
      )

      fireEvent.change(screen.getByLabelText(
        path.includes('/edit') ? 'جایگزینی فایل' : 'فایل منبع',
      ), {
        target: { files: [invalidFile] },
      })

      expect(screen.getByRole('alert')).toHaveTextContent(
        'فقط فایل‌های PDF و EPUB پذیرفته می‌شوند.',
      )

      await user.click(screen.getByRole('button', { name: button }))

      expect(screen.getByRole('alert')).toHaveTextContent(
        'فقط فایل‌های PDF و EPUB پذیرفته می‌شوند.',
      )
      expect(api[request]).not.toHaveBeenCalled()
      expect(api.uploadResourceFile).not.toHaveBeenCalled()
    },
  )
})

describe('ResourceForm valid file selection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.listTags.mockResolvedValue([])
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
  })

  it('clears the invalid file error and uploads a valid PDF', async () => {
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'منبع آزمایشی')

    const fileInput = screen.getByLabelText('فایل منبع')

    fireEvent.change(fileInput, {
      target: {
        files: [new File(['bad'], 'invalid.txt', { type: 'text/plain' })],
      },
    })

    expect(screen.getByRole('alert')).toHaveTextContent(
      'فقط فایل‌های PDF و EPUB پذیرفته می‌شوند.',
    )

    const validFile = new File(
      ['valid pdf content'],
      'document.pdf',
      { type: 'application/pdf' },
    )

    fireEvent.change(fileInput, {
      target: { files: [validFile] },
    })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))

    await waitFor(() => {
      expect(api.createResource).toHaveBeenCalledOnce()
      expect(api.uploadResourceFile).toHaveBeenCalledWith('456', validFile)
    })
  })
})

describe('ResourceForm file picker cancellation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.listTags.mockResolvedValue([])
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
  })

  it('clears an invalid file error when the picker is canceled', async () => {
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'منبع آزمایشی')

    const fileInput = screen.getByLabelText('فایل منبع')

    fireEvent.change(fileInput, {
      target: {
        files: [new File(['bad'], 'invalid.txt', { type: 'text/plain' })],
      },
    })

    expect(screen.getByRole('alert')).toHaveTextContent(
      'فقط فایل‌های PDF و EPUB پذیرفته می‌شوند.',
    )

    fireEvent(fileInput, new Event('cancel', { bubbles: true }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))

    await waitFor(() => {
      expect(api.createResource).toHaveBeenCalledOnce()
    })
    expect(api.uploadResourceFile).not.toHaveBeenCalled()
  })

  it('preserves a valid file when the picker is canceled', async () => {
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'منبع آزمایشی')

    const fileInput = screen.getByLabelText('فایل منبع')
    const validFile = new File(
      ['valid pdf content'],
      'document.pdf',
      { type: 'application/pdf' },
    )

    fireEvent.change(fileInput, {
      target: { files: [validFile] },
    })

    fireEvent(fileInput, new Event('cancel', { bubbles: true }))

    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))

    await waitFor(() => {
      expect(api.uploadResourceFile).toHaveBeenCalledWith('456', validFile)
    })
  })
})

describe('ResourceForm similar warning (F9)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.listTags.mockResolvedValue([])
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
  })

  it('shows a similar title warning and still allows saving', async () => {
    api.listSimilarResources.mockResolvedValue({
      title_matches: [{ id: '999', title: 'کتاب مشابه', status: 'published' }],
      isbn_matches: [],
    })
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'کتاب')

    expect(await screen.findByText('منبعی با عنوان مشابه وجود دارد.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'کتاب مشابه' })).toHaveAttribute('href', '/resources/999')
    expect(api.listSimilarResources).toHaveBeenLastCalledWith({ title: 'کتاب', isbn: '' })
    expect(screen.getByText('این هشدار مانع ذخیره نیست.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))
    await waitFor(() => expect(api.createResource).toHaveBeenCalledOnce())
  })

  it('checks similar ISBN in edit mode and excludes the current resource', async () => {
    api.listSimilarResources.mockResolvedValue({
      title_matches: [],
      isbn_matches: [{ id: '888', title: 'کتاب با شابک مشابه', status: 'draft' }],
    })
    const user = userEvent.setup()
    renderForm('/resources/123/edit')

    await screen.findByRole('heading', { name: 'ویرایش منبع' })
    await user.type(screen.getByLabelText('شابک (ISBN)'), '978-123')

    expect(await screen.findByText('منبعی با شابک مشابه وجود دارد.')).toBeInTheDocument()
    await waitFor(() => expect(api.listSimilarResources).toHaveBeenLastCalledWith({
      title: 'منبع آزمایشی',
      isbn: '978-123',
      exclude: '123',
    }))
  })

  it('shows warnings returned by the save response on the detail page', async () => {
    api.createResource.mockResolvedValue({
      id: '456',
      warnings: [{ code: 'similar_title', message: 'منبعی با عنوان مشابه وجود دارد.', resource_ids: ['999'] }],
    })
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'منبع آزمایشی')
    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))

    expect(await screen.findByText('صفحه جزئیات')).toBeInTheDocument()
    expect(screen.getByText('منبعی با عنوان مشابه وجود دارد.')).toBeInTheDocument()
  })

  it('shows warnings returned by an edit save response on the detail page', async () => {
    api.updateResource.mockResolvedValue({
      id: '123',
      updated_at: '2026-12-09T11:00:00Z',
      warnings: [{ code: 'similar_isbn', message: 'منبعی با شابک مشابه وجود دارد.', resource_ids: ['888'] }],
    })
    const user = userEvent.setup()
    renderForm('/resources/123/edit')

    await screen.findByRole('heading', { name: 'ویرایش منبع' })
    await user.type(screen.getByLabelText('شابک (ISBN)'), '978-123')
    await user.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))

    expect(await screen.findByText('صفحه جزئیات')).toBeInTheDocument()
    expect(screen.getByText('منبعی با شابک مشابه وجود دارد.')).toBeInTheDocument()
  })

  it('sends no similar request when title and ISBN are empty', async () => {
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'کتاب')
    await user.clear(screen.getByLabelText('عنوان *'))
    await new Promise((resolve) => setTimeout(resolve, 450))
    expect(api.listSimilarResources).not.toHaveBeenCalled()
  })

  it('tells the user when the similar check fails', async () => {
    api.listSimilarResources.mockRejectedValue(new Error('network'))
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'کتاب')

    expect(await screen.findByText('بررسی مشابه ممکن نشد.')).toBeInTheDocument()
  })
})

describe('ResourceForm librarian scope (F15)', () => {
  const scopedUser = {
    id: 7,
    username: 'librarian_scoped',
    role: 'librarian',
    scope_restricted: true,
    scope_categories: [{ id: 1, name: 'ادبیات' }],
  }
  const categoryRows = [
    { id: 1, name: 'ادبیات', parent: null },
    { id: 2, name: 'تاریخ', parent: null },
    { id: 6, name: 'رمان', parent: 1 },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
    auth.user = { id: 1, username: 'admin', role: 'admin' }
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue(categoryRows)
    api.getResource.mockResolvedValue({ ...existingResource, can_manage: true })
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
  })

  it('برای کتابدار محدود فقط داخل محدوده (و نوادگان) قابل انتخاب است و دسته‌ی قبلی بیرونی می‌ماند', async () => {
    auth.user = scopedUser
    api.getResource.mockResolvedValue({
      ...existingResource,
      categories: [
        { id: 1, name: 'ادبیات' },
        { id: 2, name: 'تاریخ' },
      ],
      can_manage: true,
    })
    const user = userEvent.setup()
    renderForm('/resources/123/edit')
    await screen.findByRole('heading', { name: 'ویرایش منبع' })

    expect(screen.getByRole('checkbox', { name: 'ادبیات' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'ادبیات' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'رمان' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'رمان' })).not.toBeChecked()
    const outside = screen.getByRole('checkbox', { name: /تاریخ/ })
    expect(outside).toBeEnabled()
    expect(outside).toBeChecked()
    expect(screen.getByText(/خارج از محدوده/)).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'رمان' }))
    await user.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))
    await waitFor(() =>
      expect(api.updateResource).toHaveBeenCalledWith('123', {
        category_ids: [1, 2, 6],
        updated_at: existingResource.updated_at,
      }),
    )
  })

  it('در ساخت منبع، دسته‌ی بیرون محدوده غیرفعال است', async () => {
    auth.user = scopedUser
    const user = userEvent.setup()
    renderForm('/resources/new')
    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })

    expect(screen.getByRole('checkbox', { name: 'ادبیات' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'رمان' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'تاریخ' })).toBeDisabled()

    await user.type(screen.getByLabelText('عنوان *'), 'منبع محدوده')
    await user.click(screen.getByRole('checkbox', { name: 'ادبیات' }))
    await user.click(screen.getByRole('checkbox', { name: 'رمان' }))
    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))
    await waitFor(() =>
      expect(api.createResource).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'منبع محدوده', category_ids: [1, 6] }),
      ),
    )
  })

  it('منبعی که مدیریت نمی‌شود فرم ندارد و پیام ۴۰۳ نشان می‌دهد', async () => {
    auth.user = scopedUser
    api.getResource.mockResolvedValue({ ...existingResource, can_manage: false })
    renderForm('/resources/123/edit')

    expect(await screen.findByRole('alert')).toHaveTextContent('این منبع در محدوده‌ی مدیریت شما نیست.')
    expect(screen.queryByLabelText('عنوان *')).not.toBeInTheDocument()
  })

  it('خطای ۴۰۳ در ذخیره، پیام محدوده‌ی مدیریت را نشان می‌دهد', async () => {
    api.updateResource.mockRejectedValueOnce({
      response: {
        status: 403,
        data: { code: 'forbidden', message: 'شما مجوز این عملیات را ندارید.' },
      },
    })
    const user = userEvent.setup()
    renderForm('/resources/123/edit')
    await screen.findByRole('heading', { name: 'ویرایش منبع' })
    await user.type(screen.getByLabelText('عنوان *'), ' ویرایش')
    await user.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('این منبع در محدوده‌ی مدیریت شما نیست.')
  })
})

describe('ResourceForm tags (بخش ۱ قرارداد ۲.۱)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.listTags.mockResolvedValue([
      { id: 1, name: 'آموزشی' },
      { id: 2, name: 'تاریخی' },
    ])
    api.getResource.mockResolvedValue({ ...existingResource, tags: [{ id: 2, name: 'تاریخی' }] })
    api.createResource.mockResolvedValue({ id: '456', tags: [] })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
  })

  it('sends selected tag_ids on create', async () => {
    const user = userEvent.setup()
    renderForm('/resources/new')

    await screen.findByRole('heading', { name: 'ثبت منبع جدید' })
    await user.type(screen.getByLabelText('عنوان *'), 'کتاب برچسب‌دار')
    await user.click(await screen.findByLabelText('آموزشی'))
    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))

    await waitFor(() =>
      expect(api.createResource).toHaveBeenCalledWith(expect.objectContaining({ tag_ids: [1] })),
    )
  })

  it('loads existing tags on edit and replaces them when changed', async () => {
    const user = userEvent.setup()
    renderForm('/resources/123/edit')

    await screen.findByRole('heading', { name: 'ویرایش منبع' })
    expect(await screen.findByLabelText('تاریخی')).toBeChecked()
    await user.click(await screen.findByLabelText('آموزشی'))
    await user.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))

    await waitFor(() =>
      expect(api.updateResource).toHaveBeenCalledWith(
        '123',
        expect.objectContaining({ tag_ids: [2, 1], updated_at: existingResource.updated_at }),
      ),
    )
  })

  it('searches tags with GET /tags/?search= and keeps selected tags visible', async () => {
    api.listTags.mockImplementation((params = {}) => {
      const all = [{ id: 1, name: 'آموزشی' }, { id: 2, name: 'تاریخی' }]
      return Promise.resolve(params.search ? all.filter((tag) => tag.name.includes(params.search)) : all)
    })
    const user = userEvent.setup()
    renderForm('/resources/123/edit')

    await screen.findByRole('heading', { name: 'ویرایش منبع' })
    await user.type(screen.getByLabelText('جست‌وجوی برچسب'), 'آموزش')
    await waitFor(() => expect(api.listTags).toHaveBeenLastCalledWith({ search: 'آموزش' }))
    expect(await screen.findByLabelText('آموزشی')).toBeInTheDocument()
    // برچسب انتخاب‌شده‌ی منبع حتی وقتی در نتیجه‌ی جست‌وجو نیست دیده می‌شود
    expect(screen.getByLabelText('تاریخی')).toBeChecked()
  })
})


it('retries a rejected cover on the same draft without creating a second resource', async () => {
  const originalCreateUrl = URL.createObjectURL
  const originalRevokeUrl = URL.revokeObjectURL
  URL.createObjectURL = vi.fn(() => 'blob:cover-preview')
  URL.revokeObjectURL = vi.fn()

  try {
    vi.clearAllMocks()
    auth.user = { id: 1, username: 'admin', role: 'admin' }
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.listSimilarResources.mockResolvedValue({ title_matches: [], isbn_matches: [] })
    api.listTags.mockResolvedValue([])
    api.createResource.mockResolvedValue(existingResource)
    api.updateResource.mockResolvedValue(existingResource)
    api.getResourceCover.mockResolvedValue(new Blob(['cover'], { type: 'image/webp' }))
    api.uploadResourceCover.mockReset()
      .mockRejectedValueOnce({ response: { status: 400, data: { errors: { cover: ['تصویر نامعتبر است.'] } } } })
      .mockResolvedValueOnce({ cover_image: '/api/resources/123/cover/', updated_at: existingResource.updated_at })
    const user = userEvent.setup()
    renderForm('/resources/new')
    await user.type(await screen.findByLabelText('عنوان *'), existingResource.title)
    const cover = new File(['cover'], 'book.png', { type: 'image/png' })
    await user.upload(screen.getByLabelText('تصویر جلد (اختیاری)'), cover)
    expect(screen.getByRole('img', { name: 'پیش‌نمایش تصویر جلد' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'ثبت منبع' }))
    expect(await screen.findByText('تصویر نامعتبر است.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'ذخیره تغییرات' }))
    expect(await screen.findByText('صفحه جزئیات')).toBeVisible()
    expect(api.createResource).toHaveBeenCalledTimes(1)
    expect(api.uploadResourceCover.mock.calls).toEqual([['123', cover], ['123', cover]])
  } finally {
    URL.createObjectURL = originalCreateUrl
    URL.revokeObjectURL = originalRevokeUrl
  }
})
