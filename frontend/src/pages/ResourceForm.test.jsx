import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({
  createResource: vi.fn(),
  updateResource: vi.fn(),
  getResource: vi.fn(),
  listAuthors: vi.fn(),
  listCategories: vi.fn(),
  uploadResourceFile: vi.fn(),
}))

vi.mock('../api/resources.js', () => api)

vi.mock('../context/useAuth.js', () => ({
  useAuth: () => ({
    user: { id: 1, username: 'admin', role: 'admin' },
  }),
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

function renderForm(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/resources/new" element={<ResourceForm />} />
        <Route path="/resources/:id/edit" element={<ResourceForm />} />
        <Route path="/resources/:id" element={<p>صفحه جزئیات</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ResourceForm file validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.listAuthors.mockResolvedValue([])
    api.listCategories.mockResolvedValue([])
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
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
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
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
    api.getResource.mockResolvedValue(existingResource)
    api.createResource.mockResolvedValue({ id: '456' })
    api.updateResource.mockResolvedValue({ id: '123' })
    api.uploadResourceFile.mockResolvedValue({})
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
