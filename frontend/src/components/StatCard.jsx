import { Link } from 'react-router-dom'
import Icon from './Icon.jsx'

const BIG_NUMBER = new Intl.NumberFormat('en-US')

// tone: violet | green | blue | pink | amber
export default function StatCard({ icon, value, label, tone = 'violet', to }) {
  const body = (
    <>
      <span className="dash-stat__icon">
        <Icon name={icon} size={24} />
      </span>
      <span className="dash-stat__text">
        <strong className="dash-stat__value">{BIG_NUMBER.format(value ?? 0)}</strong>
        <span className="dash-stat__label">{label}</span>
      </span>
    </>
  )

  return (
    <li className={`dash-stat tone-${tone}`}>
      {to ? (
        <Link to={to} className="dash-stat__link">
          {body}
        </Link>
      ) : (
        <div className="dash-stat__link">{body}</div>
      )}
      <svg className="dash-stat__wave" viewBox="0 0 200 48" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d="M0 30C30 10 60 44 100 28S170 8 200 24V48H0Z" fill="currentColor" />
      </svg>
    </li>
  )
}
