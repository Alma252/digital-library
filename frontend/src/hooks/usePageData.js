import { useEffect, useState } from 'react'
import { parseApiError } from '../utils/errors.js'

// A new key hides the previous page immediately. Ignore late responses on navigation.
export default function usePageData(request, id, page = 1) {
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState(null)
  const key = JSON.stringify([id, page, version])
  useEffect(() => {
    let active = true
    request(id, page).then((data) => {
      if (active) setResult({ key, data })
    }).catch((reason) => {
      if (active) setResult({ key, error: parseApiError(reason) })
    })
    return () => { active = false }
  }, [request, key, id, page])
  return {
    ...(result?.key === key ? result : {}),
    reload: () => setVersion((number) => number + 1),
  }
}
