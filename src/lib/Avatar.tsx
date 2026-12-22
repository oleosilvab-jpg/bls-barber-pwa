import { useState } from 'react'

/** Foto redonda; sem foto (ou se ela não abrir), as iniciais do nome. */
export default function Avatar({ url, name }: { url?: string | null; name: string }) {
  const [broken, setBroken] = useState<string | null>(null)
  return (
    <span className="avatar">
      {url && url !== broken
        ? <img src={url} alt={`Foto de ${name}`} onError={() => setBroken(url)} />
        : <span aria-hidden="true">{name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>}
    </span>
  )
}
