import { supabase } from './supabase'

export type ShowcasePost = { id: string; image_path: string; caption: string | null; created_at: string }
export type PublicPost = ShowcasePost & { professional_id: string; professional_name: string }

const BUCKET = 'showcase'
const MAX_SIDE = 1440

export const showcaseUrl = (path: string) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl

/** Reduz a foto do celular antes de enviar (JPG, lado maior com até maxSide px). Isso também tira a localização gravada na foto. */
export async function shrink(file: File, maxSide = MAX_SIDE): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null)
  if (!img) throw new Error('Não foi possível abrir esta foto. Use uma imagem JPG, PNG ou WEBP.')
  const k = Math.min(1, maxSide / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.width * k); canvas.height = Math.round(img.height * k)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height) // PNG transparente não vira preto
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  img.close()
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Não foi possível preparar esta foto. Tente outra.')
  return blob
}

export async function publishPost(org: string, professionalId: string, file: File, caption: string) {
  const blob = await shrink(file)
  const path = `${org}/${professionalId}/${crypto.randomUUID()}.jpg`
  const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })
  if (up.error) throw up.error
  const { error } = await supabase.rpc('add_showcase_post_v1', { p_organization_id: org, p_professional_id: professionalId, p_image_path: path, p_caption: caption.trim() || null })
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]) // não deixa arquivo solto
    throw error
  }
}

/** Apaga primeiro o arquivo: se falhar, a foto continua na lista e dá para tentar de novo. */
export async function deletePost(post: ShowcasePost) {
  const rm = await supabase.storage.from(BUCKET).remove([post.image_path])
  if (rm.error) throw rm.error
  const { error } = await supabase.rpc('delete_showcase_post_v1', { p_post_id: post.id })
  if (error) throw error
}

const setProPhoto = async (professionalId: string, path: string | null) => {
  const { error } = await supabase.rpc('set_professional_photo_v1', { p_professional_id: professionalId, p_photo_path: path })
  if (error) throw error
}

/** Foto de perfil do barbeiro da equipe. Devolve o caminho novo; o arquivo anterior não fica guardado. */
export async function saveProPhoto(org: string, professionalId: string, file: File, old: string | null) {
  const blob = await shrink(file, 640)
  const path = `${org}/${professionalId}/perfil-${crypto.randomUUID()}.jpg`
  const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })
  if (up.error) throw up.error
  try { await setProPhoto(professionalId, path) } catch (e) {
    await supabase.storage.from(BUCKET).remove([path])
    throw e
  }
  if (old) await supabase.storage.from(BUCKET).remove([old])
  return path
}

export async function removeProPhoto(professionalId: string, path: string) {
  await setProPhoto(professionalId, null)
  await supabase.storage.from(BUCKET).remove([path])
}
