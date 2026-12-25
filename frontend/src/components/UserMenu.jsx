import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAvatar } from '../api/auth.js'
import { roleLabel } from '../utils/roles.js'
import Avatar, { avatarOf } from './Avatar.jsx'
import Icon from './Icon.jsx'

export default function UserMenu({ user, canCreate = false, onLogout }) {
  const [open, setOpen] = useState(false)
  const [avatarSrc, setAvatarSrc] = useState('')
  const rootRef = useRef(null)
  const buttonRef = useRef(null)

  useEffect(() => {
    if (!user?.has_avatar) {
      setAvatarSrc('')
      return undefined
    }
    let objectUrl = ''
    let ignore = false
    getAvatar()
      .then((blob) => {
        if (ignore) return
        objectUrl = URL.createObjectURL(blob)
        setAvatarSrc(objectUrl)
      })
      .catch(() => {
        if (!ignore) setAvatarSrc('')
      })
    return () => {
      ignore = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [user])

  useEffect(() => {
    if (!open) return undefined
    function onPointerDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const close = () => setOpen(false)

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="user-menu__button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? 'user-menu-panel' : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Avatar name={user.username} src={avatarSrc || avatarOf(user)} size={52} />
        <span className="user-menu__name">
          <bdi>{user.username}</bdi>
        </span>
        <Icon name="chevronDown" size={18} />
      </button>

      {open && (
        <div id="user-menu-panel" className="user-menu__panel">
          <div className="user-menu__head">
            <strong>
              <bdi>{user.username}</bdi>
            </strong>
            <span>{roleLabel(user)}</span>
          </div>
          <ul className="user-menu__list">
            <li>
              <Link to="/dashboard" onClick={close}>
                <Icon name="grid" size={18} />
                داشبورد
              </Link>
            </li>
            <li>
              <Link to="/dashboard/account" onClick={close}>
                <Icon name="user" size={18} />
                حساب شخصی
              </Link>
            </li>
            <li>
              <Link to="/dashboard/account" onClick={close}>
                <Icon name="settings" size={18} />
                تنظیمات حساب
              </Link>
            </li>
            {canCreate && (
              <li>
                <Link to="/resources/new" onClick={close}>
                  <Icon name="plus" size={18} />
                  ثبت منبع
                </Link>
              </li>
            )}
          </ul>
          <button
            type="button"
            className="user-menu__logout"
            onClick={() => {
              close()
              onLogout()
            }}
          >
            <Icon name="logout" size={18} />
            خروج از حساب
          </button>
        </div>
      )}
    </div>
  )
}
