import { Link } from 'react-router-dom'
import { useAuth } from '../context/useAuth.js'
import { menuSectionsFor } from '../utils/navigation.js'
import { roleLabel } from '../utils/roles.js'
import '../components/dashboard.css'

export default function Dashboard() {
  const { user } = useAuth()
  const shortcuts = menuSectionsFor(user)
    .flatMap((section) => section.items)
    .filter((item) => item.to !== '/dashboard')

  return (
    <section>
      <h1>پیشخوان</h1>
      <p className="dash-welcome">
        خوش آمدید، <bdi>{user.username}</bdi>. نقش شما: {roleLabel(user)}.
      </p>

      <h2>دسترسی سریع</h2>
      <ul className="dash-cards">
        {shortcuts.map((item) => (
          <li key={item.to}>
            <Link to={item.to} className="dash-card">
              <strong>{item.label}</strong>
              <span>{item.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
