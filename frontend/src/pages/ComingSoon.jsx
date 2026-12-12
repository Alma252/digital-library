import { Link } from 'react-router-dom'
import StateMessage from '../components/StateMessage.jsx'

/** جای‌نگهدار بخش‌هایی که در تسک‌های بعدی ساخته می‌شوند. */
export default function ComingSoon({ title }) {
  return (
    <section>
      <h1>{title}</h1>
      <StateMessage title="این بخش هنوز ساخته نشده است" action={<Link to="/dashboard">بازگشت به پیشخوان</Link>}>
        این بخش در یک تسک بعدی اضافه می‌شود. در این مرحله فقط پوسته داشبورد و منوی نقش‌ها آماده است.
      </StateMessage>
    </section>
  )
}
