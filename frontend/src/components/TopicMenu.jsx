import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { listCategories } from '../api/resources.js'
import { buildCategoryTree, expandCategoryIds, flattenCategoryTree } from '../utils/categoryTree.js'
import { normalizeFa } from '../utils/normalizeFa.js'
import Icon from './Icon.jsx'
import './topic-menu.css'

function TopicLink({ node, categories, close }) {
  const params = new URLSearchParams()
  for (const id of expandCategoryIds([node.id], categories)) params.append('category', String(id))
  return <Link to={'/?' + params + '#books'} onClick={close}>
    <span>{node.name}</span>
    <svg className="topics__chevron" aria-hidden="true" focusable="false"
      width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M15 5 8 12 15 19" />
    </svg>
  </Link>
}

function TopicPanel({ close }) {
  const [categories, setCategories] = useState(null)
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const input = useRef(null)
  useEffect(() => {
    input.current?.focus()
    let active = true
    listCategories().then((items) => {
      if (active) setCategories(items)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [attempt])
  const roots = buildCategoryTree(categories || [])
  const term = normalizeFa(query)
  const matches = term ? flattenCategoryTree(roots).filter(c => normalizeFa(c.name).includes(term)) : roots
  return (
    <section className="topics__panel" id="book-topics" aria-label="موضوعات کتاب">
      <div className="topics__head">
        <input ref={input} type="search" aria-label="جست‌وجوی موضوع" placeholder="جست‌وجوی موضوع…"
          value={query} onChange={(event) => setQuery(event.target.value)} />
        <Link to="/#books" onClick={close}>همه کتاب‌ها</Link>
        <button type="button" aria-label="بستن دسته‌بندی‌ها" onClick={close}>×</button>
      </div>
      {failed ? <button type="button" className="btn btn--secondary" onClick={() => {
        setFailed(false)
        setAttempt(n => n + 1)
      }}>تلاش دوباره برای دریافت دسته‌ها</button> : !categories ? <p>در حال دریافت دسته‌ها…</p>
        : !matches.length ? <p>{term ? 'موضوعی پیدا نشد.' : 'هنوز دسته‌ای ثبت نشده است.'}</p>
        : <div className="topics__columns">
          {matches.map(root => <div key={root.id} className="topics__group">
            <TopicLink node={root} categories={categories} close={close} />
            {!term && flattenCategoryTree(root.children).map(child => (
              <div key={child.id} style={{ paddingInlineStart: Math.min(child.depth, 4) * 14 }}>
                <TopicLink node={child} categories={categories} close={close} />
              </div>
            ))}
          </div>)}
        </div>}
    </section>
  )
}

export default function TopicMenu() {
  const [open, setOpen] = useState(false)
  const wrapper = useRef(null)
  const toggle = useRef(null)
  function close() {
    setOpen(false)
    toggle.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const outside = event => {
      if (!wrapper.current?.contains(event.target)) setOpen(false)
    }
    function onKey(event) {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return <div ref={wrapper} className="topics">
    <button className="topics__toggle header__link" type="button" ref={toggle}
      aria-expanded={open} aria-controls={open ? 'book-topics' : undefined} onClick={() => setOpen(!open)}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
        <path d="M4 5h11M4 12h11M4 19h11M19 5h1M19 12h1M19 19h1" />
      </svg>
      دسته‌بندی‌ها
      <Icon name="chevronDown" size={16} />
    </button>
    {open && <TopicPanel close={close} />}
  </div>
}
