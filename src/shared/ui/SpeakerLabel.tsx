import { useState } from 'react'
import { BookOpen, UserRound } from 'lucide-react'
import { localImageUrl } from '../../../shared/works/gallery.ts'

export function SpeakerLabel({
  name,
  image,
  kind,
}: {
  name: string
  image?: string
  kind: 'user' | 'work' | 'character'
}) {
  const [failed, setFailed] = useState<string>()
  const show = image && image !== failed && localImageUrl.test(image)
  return (
    <div className={'speaker-label ' + (kind === 'user' ? 'me' : kind)}>
      {show ? (
        <img
          src={image}
          className="portrait"
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(image)}
        />
      ) : (
        <span className="portrait" aria-hidden="true">
          {kind === 'work' ? <BookOpen size={15} /> : <UserRound size={16} />}
        </span>
      )}
      <span className="speaker-name" title={name}>
        {name}
      </span>
    </div>
  )
}
