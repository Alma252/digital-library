// درخت دسته‌ها از فهرست تخت GET /categories/ با فیلد parent ساخته می‌شود.
export function buildCategoryTree(categories = []) {
  const ids = new Set(categories.map((category) => category.id))
  const byParent = new Map()
  for (const category of categories) {
    const parent = category.parent != null && ids.has(category.parent) ? category.parent : null
    if (!byParent.has(parent)) byParent.set(parent, [])
    byParent.get(parent).push(category)
  }
  const build = (parent) =>
    (byParent.get(parent) || []).map((category) => ({
      ...category,
      children: build(category.id),
    }))
  return build(null)
}

// فهرست تخت به‌ترتیب درخت، همراه عمق برای نمایش تو‌رفته.
export function flattenCategoryTree(nodes, depth = 0, out = []) {
  for (const node of nodes) {
    out.push({ ...node, depth })
    flattenCategoryTree(node.children || [], depth + 1, out)
  }
  return out
}

// شناسه‌ی دسته‌های انتخاب‌شده به‌همراه همه‌ی نوادگان (محدوده‌ی کتابدار با زیرشاخه‌هاست).
export function expandCategoryIds(ids = [], categories = []) {
  const children = new Map()
  for (const category of categories) {
    if (category.parent == null) continue
    if (!children.has(category.parent)) children.set(category.parent, [])
    children.get(category.parent).push(category.id)
  }
  const result = new Set(ids.map(Number))
  const queue = [...result]
  while (queue.length > 0) {
    const current = queue.shift()
    for (const child of children.get(current) || []) {
      if (result.has(child)) continue
      result.add(child)
      queue.push(child)
    }
  }
  return result
}
