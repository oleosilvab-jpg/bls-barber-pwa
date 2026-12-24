// Dados do próprio cliente (tela Minha conta). A foto fica num bucket privado, numa pasta que só a conta dele lê e grava.
import { shrink } from './showcase'
import { supabase } from './supabase'

export type Account = {
  name: string; phone: string; contact_email: string
  address: string; number: string; neighborhood: string; city: string
  photo_path: string | null
}
export type AccountForm = Omit<Account, 'photo_path'>

const BUCKET = 'client-photos'

export async function getAccount(): Promise<Account> {
  const { data, error } = await supabase.rpc('get_my_account_v1')
  if (error) throw error
  return data as Account
}

export async function saveAccount(f: AccountForm): Promise<Account> {
  const { data, error } = await supabase.rpc('save_my_account_v1', {
    p_name: f.name, p_phone: f.phone, p_contact_email: f.contact_email, p_address: f.address,
    p_number: f.number, p_neighborhood: f.neighborhood, p_city: f.city,
  })
  if (error) throw error
  return data as Account
}

const setPhoto = async (path: string | null) => {
  const { error } = await supabase.rpc('set_my_photo_v1', { p_photo_path: path })
  if (error) throw error
}

export async function accountPhoto(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(BUCKET).download(path)
  if (error) throw error
  return data
}

/** Devolve o caminho novo; o arquivo anterior não fica guardado. */
export async function saveAccountPhoto(uid: string, file: File, old: string | null): Promise<string> {
  const path = `${uid}/${crypto.randomUUID()}.jpg`
  const up = await supabase.storage.from(BUCKET).upload(path, await shrink(file, 640), { contentType: 'image/jpeg', upsert: false })
  if (up.error) throw up.error
  try { await setPhoto(path) } catch (e) {
    await supabase.storage.from(BUCKET).remove([path])
    throw e
  }
  if (old) await supabase.storage.from(BUCKET).remove([old])
  return path
}

export async function removeAccountPhoto(path: string) {
  await setPhoto(null)
  await supabase.storage.from(BUCKET).remove([path])
}
