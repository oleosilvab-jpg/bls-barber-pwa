import { useEffect, useState } from 'react'
import { baixarFoto } from './visagismo'

/** Foto do bucket privado: baixada com o login de quem está vendo. O endereço só existe nesta tela e some ao sair dela. */
export default function FotoPrivada({ path, alt, className }: { path: string; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [falhou, setFalhou] = useState(false)
  useEffect(() => {
    let vivo = true, u = ''
    setUrl(null); setFalhou(false)
    baixarFoto(path).then((b) => { if (vivo) { u = URL.createObjectURL(b); setUrl(u) } }, () => { if (vivo) setFalhou(true) })
    return () => { vivo = false; if (u) URL.revokeObjectURL(u) }
  }, [path])
  if (falhou) return <small>Não consegui abrir a foto.</small>
  return url ? <img className={className} src={url} alt={alt} /> : <small>Carregando…</small>
}
