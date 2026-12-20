import { useContext } from 'react'
import { CategoriesContext } from '../context/categories-context.js'

export default function useCategories() {
  return useContext(CategoriesContext)
}
