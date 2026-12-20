import { faNumber } from '../utils/format.js'
import { CALENDAR_LABELS, FILE_TYPE_LABELS, LANGUAGE_LABELS, label } from '../utils/labels.js'
import './resource-list.css'

const ORDERING_LABELS = {
  relevance: 'مرتبط‌ترین',
  '-created_at': 'جدیدترین',
  created_at: 'قدیمی‌ترین',
  title: 'عنوان (الفبا)',
  '-title': 'عنوان (برعکس الفبا)',
  publication_year: 'سال انتشار (صعودی)',
  '-publication_year': 'سال انتشار (نزولی)',
}

export default function ActiveFilters({ filters, categories = [], onChange, onClear }) {
  const categoryName = (id) => categories.find((category) => String(category.id) === String(id))?.name
  const chips = []

  const addChip = (key, text, changes) => {
    chips.push({ key, text, changes })
  }

  if (filters.search) {
    addChip('search', `جست‌وجو: ${filters.search}`, { search: '', in_text: '', page: '' })
  }
  for (const categoryId of filters.category ?? []) {
    addChip(
      `category-${categoryId}`,
      `دسته‌بندی: ${categoryName(categoryId) ?? categoryId}`,
      {
        category: (filters.category ?? []).filter((id) => id !== categoryId),
        page: '',
      },
    )
  }
  if (filters.language) {
    addChip('language', `زبان: ${label(LANGUAGE_LABELS, filters.language)}`, { language: '', page: '' })
  }
  if (filters.file_type) {
    addChip('file_type', `قالب: ${label(FILE_TYPE_LABELS, filters.file_type)}`, {
      file_type: '',
      page: '',
    })
  }
  if (filters.calendar) {
    const changes = { calendar: '', year_from: '', year_to: '', page: '' }
    if (filters.ordering === 'publication_year' || filters.ordering === '-publication_year') {
      changes.ordering = ''
    }
    addChip('calendar', `تقویم: ${label(CALENDAR_LABELS, filters.calendar)}`, changes)
  }
  if (filters.year_from) {
    addChip('year_from', `از سال ${faNumber(filters.year_from)}`, { year_from: '', page: '' })
  }
  if (filters.year_to) {
    addChip('year_to', `تا سال ${faNumber(filters.year_to)}`, { year_to: '', page: '' })
  }
  if (filters.in_text === 'true') {
    addChip('in_text', 'جست‌وجو در متن فایل', { in_text: '', page: '' })
  }
  if (filters.accessible === 'true') {
    addChip('accessible', 'فقط منابع قابل‌دسترس', { accessible: '', page: '' })
  }
  if (filters.ordering) {
    addChip('ordering', `ترتیب: ${ORDERING_LABELS[filters.ordering] ?? filters.ordering}`, {
      ordering: '',
      page: '',
    })
  }

  if (chips.length === 0) return null

  return (
    <div className="active-filters" aria-label="فیلترهای فعال">
      <span className="active-filters__label">فیلترهای فعال:</span>
      <ul className="active-filters__list">
        {chips.map((chip) => (
          <li key={chip.key} className="active-filter">
            <span>{chip.text}</span>
            <button
              type="button"
              className="active-filter__remove"
              aria-label={`حذف فیلتر ${chip.text}`}
              onClick={() => onChange(chip.changes)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="link-button active-filters__clear" onClick={onClear}>
        پاک کردن همه
      </button>
    </div>
  )
}
