import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AuthProvider } from '../context/AuthContext.jsx'
import CategoriesProvider from '../context/CategoriesContext.jsx'
import ResourceList from './ResourceList.jsx'

// آدرس فعلی را در صفحه نشان می‌دهد تا بتوانیم «حالت در URL» را بررسی کنیم
function Where() {
  const location = useLocation()
  return <span data-testid="where">{location.pathname + location.search}</span>
}

function renderList(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <CategoriesProvider>
          <ResourceList />
          <Where />
        </CategoriesProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

const cards = () => screen.queryAllByRole('listitem').filter((item) => item.classList.contains('resource-card'))
const where = () => screen.getByTestId('where').textContent

describe('صفحه فهرست منابع (VIEW-01، VIEW-04، SRCH)', () => {
  it('اول اسکلت بارگذاری، بعد ۱۰ کارت و شمارنده', async () => {
    renderList()
    expect(screen.getByRole('status')).toHaveTextContent('در حال بارگذاری')
    expect(await screen.findByText('۱۶ منبع · صفحه ۱ از ۲')).toBeInTheDocument()
    expect(cards()).toHaveLength(10)
  })

  it('صفحه‌بندی: صفحه در URL می‌آید و صفحه ۲ شش کارت دارد', async () => {
    renderList()
    await screen.findByText(/صفحه ۱ از ۲/)
    await userEvent.click(screen.getByRole('button', { name: 'صفحه ۲' }))
    await screen.findByText(/صفحه ۲ از ۲/)
    expect(where()).toBe('/?page=2')
    expect(cards()).toHaveLength(6)
  })

  it('هنگام بارگذاری دوباره، نتیجه قبلی می‌ماند (صفحه نمی‌پرد)', async () => {
    renderList()
    await screen.findByText(/صفحه ۱ از ۲/)
    await userEvent.click(screen.getByRole('button', { name: 'صفحه ۲' }))
    expect(cards().length).toBeGreaterThan(0)
    await screen.findByText(/صفحه ۲ از ۲/)
  })

  it('فیلتر زبان در URL ذخیره و صفحه به ۱ برمی‌گردد', async () => {
    renderList('/?page=2')
    await screen.findByText(/صفحه ۲ از ۲/)
    await userEvent.selectOptions(screen.getByLabelText('زبان'), 'en')
    await screen.findByText('۳ منبع')
    expect(where()).toBe('/?language=en')
    expect(cards().every((card) => within(card).queryByText('انگلیسی'))).toBe(true)
  })

  it('فیلترها از URL خوانده می‌شوند (لینک قابل اشتراک)', async () => {
    renderList('/?language=en&category=3')
    await screen.findByText('۳ منبع')
    await userEvent.click(screen.getByText(/^دسته‌بندی/, { selector: 'summary' }))
    expect(screen.getByLabelText('زبان')).toHaveValue('en')
    expect(screen.getByRole('checkbox', { name: 'علوم کامپیوتر' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'ادبیات' })).not.toBeChecked()
  })

  it('دسته‌بندی چندانتخابی: هر انتخاب در URL تکرار می‌شود و شمارنده نشان داده می‌شود', async () => {
    renderList()
    await screen.findByText(/صفحه ۱ از ۲/)
    await userEvent.click(screen.getByText(/^دسته‌بندی/, { selector: 'summary' }))

    await userEvent.click(screen.getByRole('checkbox', { name: 'ادبیات' }))
    await waitFor(() => expect(where()).toBe('/?category=1'))
    await userEvent.click(screen.getByRole('checkbox', { name: 'تاریخ' }))
    await waitFor(() => expect(where()).toBe('/?category=1&category=2'))

    expect(screen.getByRole('checkbox', { name: 'ادبیات' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'تاریخ' })).toBeChecked()
    expect(document.querySelector('.multi-filter__badge')).toHaveTextContent('۲')
  })

  it('برداشتن تیک یک دسته، فقط همان را از URL برمی‌دارد', async () => {
    renderList('/?category=1&category=2&page=2')
    await userEvent.click(screen.getByText(/^دسته‌بندی/, { selector: 'summary' }))
    await screen.findByRole('checkbox', { name: 'ادبیات' })
    await userEvent.click(screen.getByRole('checkbox', { name: 'ادبیات' }))
    await waitFor(() => expect(where()).toBe('/?category=2'))
  })

  it('جست‌وجو بعد از مکث تایپ اعمال می‌شود و «ي» عربی هم پیدا می‌کند', async () => {
    renderList()
    await screen.findByText(/صفحه ۱ از ۲/)
    await userEvent.type(screen.getByRole('combobox', { name: /جست‌وجو در عنوان/ }), 'تاريخ')
    await waitFor(() => expect(where()).toContain('search='), { timeout: 2000 })
    expect((await screen.findAllByRole('link', { name: /تاریخ معاصر ایران/ })).length).toBeGreaterThan(0)
  })

  it('بدون نتیجه: پیام جدا + دکمه پاک‌کردن فیلترها که لیست را برمی‌گرداند', async () => {
    renderList('/?search=zzzz')
    expect(await screen.findByText('نتیجه‌ای پیدا نشد')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    const state = screen.getByText('نتیجه‌ای پیدا نشد').closest('section')
    await userEvent.click(within(state).getByRole('button', { name: 'پاک کردن همه‌ی فیلترها' }))

    await screen.findByText(/صفحه ۱ از ۲/)
    expect(where()).toBe('/')
    expect(screen.getByRole('combobox', { name: /جست‌وجو در عنوان/ })).toHaveValue('')
  })

  it('خطای سرور: پیام جدا با «تلاش دوباره»', async () => {
    renderList('/?search=__error__')
    expect(await screen.findByRole('alert')).toHaveTextContent('مشکلی در سرور پیش آمد')
    expect(screen.getByRole('button', { name: 'تلاش دوباره' })).toBeInTheDocument()
  })

  it('نبود مجوز (403): پیام جدا، بدون تلاش دوباره، با لینک ورود برای ناشناس', async () => {
    renderList('/?search=__forbidden__')
    expect(await screen.findByText('اجازه دیدن این فهرست را ندارید')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'تلاش دوباره' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'برای ادامه وارد شوید' })).toHaveAttribute('href', '/login')
  })

  it('قطع ارتباط: پیام مخصوص خودش', async () => {
    renderList('/?search=__offline__')
    expect(await screen.findByText('ارتباط با سرور برقرار نشد')).toBeInTheDocument()
  })

  it('شماره صفحه نامعتبر بی‌صدا به صفحه ۱ برمی‌گردد (SRCH-13)', async () => {
    renderList('/?page=99')
    await screen.findByText(/صفحه ۱ از ۲/, {}, { timeout: 3000 })
    expect(where()).toBe('/')
  })

  it('جست‌وجوی یک‌نویسه‌ای پیام حداقل ۲ نویسه می‌دهد و فیلتر اعمال نمی‌شود', async () => {
    renderList('/?search=ا')
    expect(await screen.findByText(/حداقل ۲ نویسه/)).toBeInTheDocument()
    expect(await screen.findByText(/صفحه ۱ از ۲/)).toBeInTheDocument()
  })
})

describe('جست‌وجوی پیشرفته (F3)', () => {
  it('جست‌وجو در متن فایل نتیجه را با برچسب «یافت‌شده در متن فایل» نشان می‌دهد', async () => {
    renderList('/?search=شناخت&in_text=true')

    expect(await screen.findByRole('link', { name: /فلسفه علم برای همه/ })).toBeInTheDocument()
    expect(screen.getByText('یافت‌شده در متن فایل')).toBeInTheDocument()
  })

  it('همان جست‌وجو بدون in_text نتیجه‌ای ندارد', async () => {
    renderList('/?search=شناخت')

    expect(await screen.findByText('نتیجه‌ای پیدا نشد')).toBeInTheDocument()
  })

  it('فیلتر تقویم و بازه سال از URL اعمال می‌شود', async () => {
    renderList('/?calendar=gregorian&year_from=2019&year_to=2019')

    await screen.findByText('۱ منبع')
    expect(where()).toBe('/?calendar=gregorian&year_from=2019&year_to=2019')
  })
})

describe('کتاب‌های محبوب', () => {
  it('ردیف محبوب با پرمطالعه‌ترین کتاب شروع می‌شود و مشاهده همه فهرست محبوب را باز می‌کند', async () => {
    renderList()
    const popular = await screen.findByRole('heading', { name: 'کتاب‌های محبوب و پرطرفدار' })
    const shelf = popular.closest('section')
    expect((await within(shelf).findAllByRole('link', { name: /تاریخ معاصر ایران/ })).length).toBeGreaterThan(0)
    expect(within(shelf).getByRole('link', { name: 'مشاهده‌ی همه ←' })).toHaveAttribute('href', '/?popular=1')

    await userEvent.click(within(shelf).getByRole('link', { name: 'مشاهده‌ی همه ←' }))
    expect(await screen.findByRole('heading', { name: 'کتاب‌های محبوب و پرطرفدار', level: 2 })).toBeInTheDocument()
    expect(where()).toBe('/?popular=1')
    await screen.findByText('۴ منبع')
    expect(screen.getByText('مرتب‌شده بر اساس مطالعهٔ موفق، و در صورت تساوی مشاهدهٔ صفحه.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'کتاب‌های جدید' })).not.toBeInTheDocument()
  })
})
