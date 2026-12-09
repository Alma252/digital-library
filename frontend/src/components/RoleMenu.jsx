import { NavLink } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { menuSectionsFor } from '../utils/navigation.js'
import './dashboard.css'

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
