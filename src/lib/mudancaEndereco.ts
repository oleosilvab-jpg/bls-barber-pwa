import { SITE_CLIENTE, SITE_PRO } from './siteLinks.ts'

/**
 * O app do cliente saiu de bls-barber-pro.vercel.app. A Vercel já redireciona, mas o navegador de quem visitou antes
 * abre a cópia guardada no aparelho, sem passar por ela: aqui esse caso também vai para o endereço novo.
 * Fica onde está quem tem o app instalado, quem já está com a conta aberta ou quem está voltando de um login.
 */
export function enderecoNovo(l: { origin: string; pathname: string; search: string; hash: string }, instalado: boolean, chaves: string[]): string | null {
  if (l.origin !== SITE_PRO || instalado) return null
  if (/^\/(barbearia|exclusive|adm|salon)(\/|$)/.test(l.pathname)) return null // apps profissionais ficam no PRO
  if (/[?&](code|error|error_code)=/.test(l.search) || chaves.some((k) => /^sb-.+-auth-token$/.test(k))) return null
  return SITE_CLIENTE + l.pathname + l.search + l.hash
}

if (typeof window !== 'undefined') {
  const instalado = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  const destino = enderecoNovo(location, instalado, Object.keys(localStorage))
  if (destino) location.replace(destino)
}
