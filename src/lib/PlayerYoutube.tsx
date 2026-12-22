/** Vídeo do YouTube dentro do app. O referrerPolicy é exigido pelo YouTube para liberar o player incorporado. */
export default function PlayerYoutube({ id, titulo }: { id: string; titulo: string }) {
  return (
    <iframe
      style={{ display: 'block', width: '100%', aspectRatio: '16 / 9', border: 0, borderRadius: 8, background: '#000' }}
      src={`https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1`}
      title={titulo}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  )
}
