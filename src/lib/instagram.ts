import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './supabase'

export type InstagramStatus = { available: boolean; username: string | null; photos: number }
export type InstagramPhoto = { id: string; url: string; caption: string | null; na_vitrine: boolean }
export type InstagramPage = { fotos: InstagramPhoto[]; legendas: boolean; mais: string | null }
export type InstagramResult = { trazidas: number; falhas: string[]; aviso: string | null }

/** Quantas fotos entram de uma vez (o servidor usa o mesmo número). */
export const MAX_FOTOS = 10

/** Erro em que só conectar de novo resolve. */
export class PrecisaConectar extends Error {}

export async function instagram<T>(acao: string, org: string, pro: string, dados: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('instagram', { body: { ...dados, acao, org, pro } })
  if (!error) return data as T
  if (!(error instanceof FunctionsHttpError)) throw new Error('Sem conexão. Verifique a internet e tente novamente.')
  const corpo = await (error.context as Response).json().catch(() => null) as { erro?: string; reconectar?: boolean } | null
  const texto = corpo?.erro ?? 'O Instagram não respondeu agora. Tente de novo em alguns minutos.'
  throw corpo?.reconectar ? new PrecisaConectar(texto) : new Error(texto)
}
