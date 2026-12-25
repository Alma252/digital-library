import { NavLink } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { menuSectionsFor } from '../utils/navigation.js'
import Icon from './Icon.jsx'
import './dashboard.css'

const MENU_ICONS = {
  '/dashboard': 'dashboard',
  '/': 'book',
  '/resources/new': 'pencil',
  '/panel/bulk': 'list',
  '/dashboard/users': 'gear',
  '/dashboard/grants': 'check',
  '/dashboard/activity': 'clock',
  '/dashboard/categories': 'list',
  '/dashboard/tags': 'bookmark',
  '/dashboard/reports': 'bars',
  '/dashboard/account': 'heart',
  '/change-password': 'gear',
}

/** منوی داشبورد. آیتم‌ها بر اساس نقش کاربر فیلتر می‌شوند. */
export default function RoleMenu() {
  const { user } = useAuth()
  const sections = menuSectionsFor(user)

  return (
    <nav className="dash-menu" aria-label="منوی داشبورد">
      {sections.map((section) => (
        <div key={section.id} className="dash-menu__section">
          <h2 className="dash-menu__title">{section.title}</h2>
          <ul>
            {section.items.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end}>
                  <Icon name={MENU_ICONS[item.to] || 'book'} size={20} />
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}
