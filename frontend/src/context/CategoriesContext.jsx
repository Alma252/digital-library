import { useEffect, useState } from 'react'
import { listCategories } from '../api/resources.js'
import { CategoriesContext } from './categories-context.js'

export default function CategoriesProvider({ children }) {
  const [state, setState] = useState({ categories: [], loaded: false })

  useEffect(() => {
    let cancelled = false
    listCategories()
      .then((categories) => {
        if (!cancelled) setState({ categories: Array.isArray(categories) ? categories : [], loaded: true })
      })
      .catch(() => {
        if (!cancelled) setState({ categories: [], loaded: true })
      })
    return () => {
      cancelled = true
    }
  }, [])

  return <CategoriesContext.Provider value={state}>{children}</CategoriesContext.Provider>
}
