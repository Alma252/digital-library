import { useEffect, useState } from 'react'
import { listPopularResources, listResources } from '../api/resources.js'

const SHELF_LIMIT = 12

function shelfItems(data) {
  return Array.isArray(data?.results) ? data.results.slice(0, SHELF_LIMIT) : []
}

/**
 * ردیف‌های کتاب صفحه‌ی اصلی.
 * محبوب‌ها از GET /resources/popular/ می‌آیند: مطالعهٔ موفق، سپس مشاهدهٔ صفحه.
 */
export default function useShelves(enabled = true) {
  const [popular, setPopular] = useState({ status: enabled ? 'loading' : 'idle', items: [] })
  const [latest, setLatest] = useState({ status: enabled ? 'loading' : 'idle', items: [] })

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
      title: 'کتاب‌های جدید',
      viewAllTo: '/?ordering=-created_at',
      status: latest.status,
      items: latest.items,
    })
  }
  return shelves
}
