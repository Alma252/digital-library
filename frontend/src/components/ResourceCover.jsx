import { useEffect, useState } from 'react'
import { getResourceCover } from '../api/resources.js'

function coverIndex(title) {
  let hash = 0
  for (const char of title) hash = (hash * 31 + char.codePointAt(0)) >>> 0
  return hash % 6
}

export default function ResourceCover({ id, title = '', image, className = '' }) {
  const [loaded, setLoaded] = useState(null)

  useEffect(() => {
    if (!image) return undefined
    const controller = new AbortController()
    let objectUrl
    getResourceCover(id, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      objectUrl = URL.createObjectURL(blob)
      setLoaded({ image, objectUrl })
    }).catch(() => {
      // Keep the title placeholder when a cover is unavailable.
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id, image])

  const classNames = `resource-card__cover ${className}`
  if (loaded && loaded.image === image) {
    return <img className={classNames} src={loaded.objectUrl} alt={`جلد ${title}`}
      loading="lazy" decoding="async" onError={() => setLoaded(null)} />
  }
  return (
    <span className={`${classNames} resource-card__cover--${coverIndex(title) + 1}`} aria-hidden="true">
      <span className="resource-card__cover-letter">{Array.from(title.trim())[0] ?? 'ک'}</span>
    </span>
  )
}
