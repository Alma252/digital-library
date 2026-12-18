import { useState } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ResourceFilters from './ResourceFilters.jsx'

const api = vi.hoisted(() => ({ suggestResources: vi.fn() }))
vi.mock('../api/resources.js', () => api)

const baseValues = {
  search: '',
  category: [],
  language: '',
  file_type: '',
  in_text: '',
  accessible: '',
  calendar: '',
  year_from: '',
  year_to: '',
  ordering: '',
}

function renderFilters({ values = baseValues, onChange = vi.fn(), onClear = vi.fn() } = {}) {
  render(
    <ResourceFilters
      values={values}
      categories={[]}
      hasFilters={false}
      onChange={onChange}
      onClear={onClear}
    />,
  )
  return { onChange, onClear }
}

const combobox = () => screen.getByRole('combobox', { name: /جست‌وجو/ })

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function StatefulFilters({ onChange }) {
  const [values, setValues] = useState(baseValues)
  return (
    <ResourceFilters
      values={values}
      categories={[]}
      hasFilters={Boolean(values.search)}
      onChange={(changes) => {
        onChange(changes)
        setValues((current) => ({ ...current, ...changes }))
      }}
      onClear={() => setValues(baseValues)}
    />
  )
}

describe('پیشنهاد عبارت (F13)', () => {
  beforeEach(() => {
    api.suggestResources.mockReset()
  })

  it('برای کمتر از دو نویسه درخواست نمی‌فرستد و درخواست قبلی را با تایپ تازه لغو می‌کند', async () => {
    api.suggestResources.mockResolvedValue({ query: 'تار', corrections: [], related: [] })
    const user = userEvent.setup()
    renderFilters()

    await user.type(combobox(), 'ت')
    await wait(350)
    expect(api.suggestResources).not.toHaveBeenCalled()

    await user.type(combobox(), 'ار')
    await wait(350)
    expect(api.suggestResources).toHaveBeenCalledTimes(1)
    expect(api.suggestResources).toHaveBeenCalledWith({ q: 'تار' }, expect.anything())
  })

  it('بعد از به‌روزرسانی آدرس توسط همان تایپ، پیشنهادها بسته نمی‌شوند', async () => {
    api.suggestResources.mockResolvedValue({
      query: 'تار',
      corrections: [],
      related: [{ text: 'تاریخ معاصر ایران', type: 'title' }],
    })
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(<StatefulFilters onChange={onChange} />)

    await user.type(combobox(), 'تار')
    await screen.findByRole('listbox')
    await wait(250)
    expect(onChange).toHaveBeenCalledWith({ search: 'تار', page: '' })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(combobox()).toHaveValue('تار')
  })

  it('تغییر بیرونی آدرس، کادر را هماهنگ و پیشنهادها را می‌بندد', async () => {
    api.suggestResources.mockResolvedValue({
      query: 'تار',
      corrections: [],
      related: [{ text: 'تاریخ معاصر ایران', type: 'title' }],
    })
    const user = userEvent.setup()
    const { unmount } = render(
      <ResourceFilters
        values={baseValues}
        categories={[]}
        hasFilters={false}
        onChange={vi.fn()}
        onClear={vi.fn()}
      />,
    )
    await user.type(combobox(), 'تار')
    await screen.findByRole('listbox')
    unmount()

    const external = { ...baseValues, search: 'تاریخ' }
    render(
      <ResourceFilters
        values={external}
        categories={[]}
        hasFilters
        onChange={vi.fn()}
        onClear={vi.fn()}
      />,
    )
    expect(combobox()).toHaveValue('تاریخ')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('درخواست در حال اجرا با تغییر عبارت لغو می‌شود', async () => {
    let firstSignal = null
    api.suggestResources.mockImplementationOnce((params, signal) => {
      firstSignal = signal
      return new Promise(() => {})
    })
    api.suggestResources.mockResolvedValueOnce({ query: 'تاری', corrections: [], related: [] })
    const user = userEvent.setup()
    renderFilters()

    await user.type(combobox(), 'تار')
    await waitFor(() => expect(api.suggestResources).toHaveBeenCalledTimes(1))
    expect(firstSignal.aborted).toBe(false)

    await user.type(combobox(), 'ی')
    await waitFor(() => expect(firstSignal.aborted).toBe(true))
    await waitFor(() => expect(api.suggestResources).toHaveBeenCalledTimes(2))
    expect(api.suggestResources).toHaveBeenLastCalledWith({ q: 'تاری' }, expect.anything())
  })

  it('عبارت را خودکار عوض نمی‌کند؛ اصلاح و پیشنهادها را با نوع و دکمه نشان می‌دهد و با کلیک اعمال می‌شود', async () => {
    api.suggestResources.mockResolvedValue({
      query: 'تاریح معاصر',
      corrections: [{ text: 'تاریخ معاصر', source: 'title' }],
      related: [
        { text: 'تاریخ معاصر ایران', type: 'title' },
        { text: 'سارا محمدی', type: 'author' },
        { text: 'واژه آزمایشی', type: 'keyword' },
      ],
    })
    const user = userEvent.setup()
    const { onChange } = renderFilters()

    await user.type(combobox(), 'تاریح معاصر')
    const listbox = await screen.findByRole('listbox', { name: 'پیشنهادهای جست‌وجو' })

    expect(combobox()).toHaveValue('تاریح معاصر')
    expect(combobox()).toHaveAttribute('aria-expanded', 'true')
    expect(combobox()).toHaveAttribute('aria-autocomplete', 'list')
    expect(combobox()).toHaveAttribute('aria-controls', 'filter-search-listbox')

    expect(screen.getByText('آیا منظورتان این بود؟')).toBeInTheDocument()
    expect(screen.getByText('جست‌وجوهای مرتبط')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ search: 'تاریخ معاصر' }))

    const options = within(listbox).getAllByRole('option')
    expect(options).toHaveLength(4)
    expect(within(options[0]).getByText('تاریخ معاصر')).toBeInTheDocument()
    expect(within(options[0]).getByText('عنوان')).toBeInTheDocument()
    expect(within(options[1]).getByText('تاریخ معاصر ایران')).toBeInTheDocument()
    expect(within(options[1]).getByText('عنوان')).toBeInTheDocument()
    expect(within(options[2]).getByText('سارا محمدی')).toBeInTheDocument()
    expect(within(options[2]).getByText('نویسنده')).toBeInTheDocument()
    expect(within(options[3]).getByText('واژه آزمایشی')).toBeInTheDocument()
    expect(within(options[3]).getByText('کلیدواژه')).toBeInTheDocument()

    await user.click(options[0])
    expect(combobox()).toHaveValue('تاریخ معاصر')
    expect(onChange).toHaveBeenCalledWith({ search: 'تاریخ معاصر', page: '' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(combobox()).toHaveAttribute('aria-expanded', 'false')
  })

  it('با صفحه‌کلید در پیشنهادها حرکت می‌کند و Enter مورد فعال را اعمال می‌کند؛ Escape می‌بندد', async () => {
    api.suggestResources.mockResolvedValue({
      query: 'تار',
      corrections: [],
      related: [
        { text: 'تاریخ معاصر ایران', type: 'title' },
        { text: 'تاریخ‌نگاری', type: 'keyword' },
      ],
    })
    const user = userEvent.setup()
    const { onChange } = renderFilters()

    await user.type(combobox(), 'تار')
    await screen.findByRole('listbox')

    await user.keyboard('{ArrowDown}')
    expect(combobox()).toHaveAttribute('aria-activedescendant', 'filter-search-option-0')
    const options = screen.getAllByRole('option')
    expect(options[0]).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{ArrowDown}')
    expect(combobox()).toHaveAttribute('aria-activedescendant', 'filter-search-option-1')
    expect(options[1]).toHaveAttribute('aria-selected', 'true')
    expect(options[0]).toHaveAttribute('aria-selected', 'false')

    await user.keyboard('{ArrowUp}')
    expect(combobox()).toHaveAttribute('aria-activedescendant', 'filter-search-option-0')

    await user.keyboard('{Enter}')
    expect(combobox()).toHaveValue('تاریخ معاصر ایران')
    expect(onChange).toHaveBeenCalledWith({ search: 'تاریخ معاصر ایران', page: '' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    await user.clear(combobox())
    await user.type(combobox(), 'تار')
    await screen.findByRole('listbox')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(combobox()).toHaveAttribute('aria-expanded', 'false')
    expect(combobox()).toHaveValue('تار')
  })

  it('نتیجه‌ی خالی «پیشنهادی یافت نشد» نشان می‌دهد و ۴۲۹ و قطع شبکه فقط پیشنهادها را پنهان می‌کند', async () => {
    api.suggestResources.mockResolvedValue({ query: 'خالی', corrections: [], related: [] })
    const user = userEvent.setup()
    renderFilters()

    await user.type(combobox(), 'خالی')
    await wait(350)
    expect(screen.getByText('پیشنهادی یافت نشد')).toBeInTheDocument()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(combobox()).toHaveAttribute('aria-expanded', 'true')

    api.suggestResources.mockRejectedValueOnce({
      response: { status: 429, data: { code: 'throttled', message: 'زیاد' } },
    })
    await user.clear(combobox())
    await user.type(combobox(), 'تار')
    await wait(350)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(combobox()).toHaveAttribute('aria-expanded', 'false')

    api.suggestResources.mockRejectedValueOnce(new Error('Network Error'))
    await user.clear(combobox())
    await user.type(combobox(), 'تاری')
    await wait(350)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('متن پیشنهاد را همان‌طور که هست و به‌صورت متن ساده نشان می‌دهد', async () => {
    api.suggestResources.mockResolvedValue({
      query: 'خطر',
      corrections: [{ text: '<b>خطر</b>', source: 'title' }],
      related: [{ text: '<img src=x onerror=alert(1)>', type: 'title' }],
    })
    const user = userEvent.setup()
    renderFilters()

    await user.type(combobox(), 'خطر')
    const listbox = await screen.findByRole('listbox')
    expect(within(listbox).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
    const options = within(listbox).getAllByRole('option')
    expect(options[0].textContent).toContain('<b>خطر</b>')
    expect(within(options[0]).getByText('خطر', { selector: 'strong' })).toBeInTheDocument()
    expect(document.querySelector('.search-suggest img, .search-suggest b')).not.toBeInTheDocument()
  })
})
