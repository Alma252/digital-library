import Avatar from './Avatar.jsx'
import Icon from './Icon.jsx'

/** بنر داشبورد شخصی. دکمه ویرایش همان state صفحه حساب را باز می‌کند. */
export default function DashboardBanner({ name, src, image, onEdit }) {
  return (
    <section
      className="dash-banner"
      style={{ '--banner-image': `url(${image})` }}
      aria-labelledby="dash-banner-title"
    >
      <div className="dash-banner__inner">
        <Avatar name={name} src={src} size={168} className="dash-banner__avatar" />
        <div className="dash-banner__text">
          <h1 id="dash-banner-title" className="dash-banner__title">
            <span aria-hidden="true">👋</span> سلام، <bdi>{name}</bdi>
          </h1>
          <p className="dash-banner__subtitle">به کتابخانه دیجیتال خوش آمدید!</p>
          <button type="button" className="dash-banner__edit" onClick={onEdit}>
            ویرایش پروفایل
            <Icon name="pencil" size={16} />
          </button>
        </div>
      </div>
    </section>
  )
}
