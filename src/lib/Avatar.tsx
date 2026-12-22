import { useState } from 'react'
import { logoUrl } from './catalog'

/** Foto redonda salva em Minha Conta; sem foto (ou se ela não abrir), as iniciais do nome. */
export default function Avatar({ path, name }: { path?: string | null; name: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  const url = path && path !== broken ? logoUrl(path) : null
  return (
    <span className="avatar">
      {url
        ? <img src={url} alt={`Foto de ${name}`} onError={() => setBroken(path!)} />
        : <span aria-hidden="true">{name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>}
    </span>
  )
}
