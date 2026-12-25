import { useEffect, useState } from 'react'
import { listPopularResources, listResources } from '../api/resources.js'

const SHELF_LIMIT = 10

function shelfItems(data) {
  return Array.isArray(data?.results) ? data.results.slice(0, SHELF_LIMIT) : []
}

/**
 * قفسه‌های صفحه‌ی اصلی را به‌صورت موازی می‌گیرد.
 * خطای یک قفسه فقط همان قفسه را پنهان می‌کند و به بقیه کاری ندارد.
 * محبوب‌ها از GET /resources/popular/ می‌آیند: مطالعهٔ موفق، سپس مشاهدهٔ صفحه.
 */
export default function useShelves(categories = [], enabled = true) {
  const topCategories = categories.filter((category) => category.parent == null).slice(0, 2)
  const topKey = topCategories.map((category) => `${category.id}:${category.name}`).join('|')
  const [popular, setPopular] = useState({ status: enabled ? 'loading' : 'idle', items: [] })
  const [latest, setLatest] = useState({ status: enabled ? 'loading' : 'idle', items: [] })
  const [categoryShelves, setCategoryShelves] = useState([])

  useEffect(() => {
    if (!enabled) {
      setPopular({ status: 'idle', items: [] })
      setLatest({ status: 'idle', items: [] })
      return undefined
    }
    let ignore = false
    setPopular({ status: 'loading', items: [] })
    setLatest({ status: 'loading', items: [] })
    listPopularResources({ page_size: SHELF_LIMIT })
      .then((data) => {
        if (!ignore) setPopular({ status: 'ready', items: shelfItems(data) })
      })
      .catch(() => {
        if (!ignore) setPopular({ status: 'error', items: [] })
      })
    listResources({ ordering: '-created_at', page_size: SHELF_LIMIT })
      .then((data) => {
        if (!ignore) setLatest({ status: 'ready', items: shelfItems(data) })
      })
      .catch(() => {
        if (!ignore) setLatest({ status: 'error', items: [] })
      })
    return () => {
      ignore = true
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled || topCategories.length === 0) {
      setCategoryShelves([])
      return undefined
    }
    let ignore = false
    const definitions = topCategories.map((category) => ({
      key: `category-${category.id}`,
      categoryId: String(category.id),
      title: category.name,
      status: 'loading',
      items: [],
    }))
    setCategoryShelves(definitions)

    Promise.allSettled(
      topCategories.map((category) =>
        listResources({ category: String(category.id), page_size: SHELF_LIMIT }),
      ),
    ).then((results) => {
      if (ignore) return
      setCategoryShelves(
        definitions.map((definition, index) => {
          const result = results[index]
          if (result.status === 'fulfilled') {
            return { ...definition, status: 'ready', items: shelfItems(result.value) }
          }
          return { ...definition, status: 'error', items: [] }
        }),
      )
    })
    return () => {
      ignore = true
    }
    // شناسه و نام سه دسته‌ی اول تغییرها را کنترل می‌کند.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, topKey])

  if (!enabled) return []

  const shelves = []
  if (popular.status === 'loading' || (popular.status === 'ready' && popular.items.length > 0)) {
    shelves.push({
      key: 'popular',
      title: 'کتاب‌های محبوب و پرطرفدار',
      viewAllTo: '/?popular=1',
      status: popular.status,
      items: popular.items,
    })
  }
  if (latest.status === 'loading' || (latest.status === 'ready' && latest.items.length > 0)) {
    shelves.push({
      key: 'latest',
      title: 'تازه‌ترین منابع',
      viewAllTo: '/?ordering=-created_at',
      status: latest.status,
      items: latest.items,
    })
  }
  for (const shelf of categoryShelves) {
    if (shelf.status === 'loading' || (shelf.status === 'ready' && shelf.items.length > 0)) {
      shelves.push({
        key: shelf.key,
        title: shelf.title,
        viewAllTo: `/?category=${encodeURIComponent(shelf.categoryId)}`,
        status: shelf.status,
        items: shelf.items,
      })
    }
  }
  return shelves
}
