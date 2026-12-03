import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import FormField from '../components/FormField.jsx'
import { useAuth } from '../context/useAuth.js'
import { formMessage, parseApiError } from '../utils/errors.js'

export default function ChangePassword() {
  const { user, changePassword } = useAuth()
  const navigate = useNavigate()

  const [values, setValues] = useState({
    old_password: '',
    new_password: '',
    confirm_password: '',
  })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  function handleChange(event) {
    const { name, value } = event.target
    setValues((current) => ({ ...current, [name]: value }))
    setErrors((current) => ({ ...current, [name]: '' }))
    setFormError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()

    const nextErrors = {}

    if (!values.old_password) {
      nextErrors.old_password = 'رمز عبور فعلی را وارد کنید.'
    }

    if (!values.new_password) {
      nextErrors.new_password = 'رمز عبور جدید را وارد کنید.'
    } else if (values.new_password.length < 8) {
      nextErrors.new_password = 'رمز عبور باید حداقل ۸ نویسه باشد.'
    }

    if (!values.confirm_password) {
      nextErrors.confirm_password = 'تکرار رمز عبور جدید را وارد کنید.'
    } else if (values.new_password !== values.confirm_password) {
      nextErrors.confirm_password = 'رمزهای عبور جدید یکسان نیستند.'
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setSubmitting(true)
    setFormError('')

    try {
      await changePassword({
        old_password: values.old_password,
        new_password: values.new_password,
      })

      navigate('/login', {
        replace: true,
        state: {
          username: user?.username || '',
          passwordChanged: true,
        },
      })
    } catch (error) {
      const parsed = parseApiError(error)
      setErrors(parsed.fieldErrors)
      setFormError(formMessage(parsed))
      setSubmitting(false)
    }
  }

  return (
    <section className="auth">
      <h1>تغییر رمز عبور</h1>
      <p className="auth__note">پس از تغییر موفق رمز، باید دوباره وارد شوید.</p>

      {formError && (
        <p className="form-alert" role="alert">
          {formError}
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate>
        <FormField
          label="رمز عبور فعلی"
          type="password"
          name="old_password"
          value={values.old_password}
          onChange={handleChange}
          error={errors.old_password}
          autoComplete="current-password"
          required
          ltr
        />

        <FormField
          label="رمز عبور جدید"
          type="password"
          name="new_password"
          value={values.new_password}
          onChange={handleChange}
          error={errors.new_password}
          autoComplete="new-password"
          required
          ltr
        />

        <FormField
          label="تکرار رمز عبور جدید"
          type="password"
          name="confirm_password"
          value={values.confirm_password}
          onChange={handleChange}
          error={errors.confirm_password}
          autoComplete="new-password"
          required
          ltr
        />

        <button type="submit" className="btn-submit" disabled={submitting}>
          {submitting ? 'در حال تغییر رمز…' : 'تغییر رمز عبور'}
        </button>
      </form>
    </section>
  )
}