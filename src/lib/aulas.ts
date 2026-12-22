/** Videoaulas para assinantes: categorias e leitura do link do YouTube. */
export const CATEGORIAS_AULA = [
  ['app', 'Tutoriais do app'],
  ['gestao', 'Gestão'],
  ['corte', 'Técnicas de corte'],
  ['vendas_marketing', 'Vendas e marketing'],
] as const
export type CategoriaAula = (typeof CATEGORIAS_AULA)[number][0]
export type Aula = { id: string; title: string; description: string | null; category: CategoriaAula; youtube_id: string }

export const nomeCategoria = (c: string) => CATEGORIAS_AULA.find(([k]) => k === c)?.[1] ?? c

const ID = /^[A-Za-z0-9_-]{11}$/
/** ID do vídeo a partir de qualquer formato de link do YouTube (watch, youtu.be, shorts, live, embed). null se não for um vídeo. */
export function youtubeId(link: string): string | null {
  const s = link.trim()
  if (ID.test(s)) return s
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s) } catch { return null }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '')
  const partes = u.pathname.split('/').filter(Boolean)
  const id = host === 'youtu.be' ? partes[0]
    : host === 'youtube.com' || host === 'youtube-nocookie.com'
      ? (partes[0] === 'watch' ? u.searchParams.get('v') : ['shorts', 'live', 'embed'].includes(partes[0]) ? partes[1] : null)
      : null
  return id && ID.test(id) ? id : null
}

export const linkYoutube = (id: string) => `https://www.youtube.com/watch?v=${id}`
export const capaYoutube = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`
