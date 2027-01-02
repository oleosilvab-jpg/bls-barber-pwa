import { createClient, type SupabaseClientOptions } from '@supabase/supabase-js'
import { arquivoDemo, DEMO, DEMO_URL } from './demo'

export const ORG_SLUG = import.meta.env.VITE_ORG_SLUG as string
export const TIMEZONE = 'America/Sao_Paulo'

const OPCOES: SupabaseClientOptions<'public'> = { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true } }
// Demonstração: endereço que não existe e respostas do servidor de mentira, carregado só nela.
const OPCOES_DEMO: SupabaseClientOptions<'public'> = {
  auth: { storageKey: 'bls-demo-login', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: async (u, init) => (await import('../demo/servidor')).responder(new Request(u, init)) },
}

export const supabase = createClient(
  DEMO ? DEMO_URL : import.meta.env.VITE_SUPABASE_URL as string,
  DEMO ? 'demonstracao' : import.meta.env.VITE_SUPABASE_KEY as string,
  DEMO ? OPCOES_DEMO : OPCOES,
)

if (DEMO) {
  const { storage } = supabase
  Object.defineProperty(supabase, 'storage', { value: { from: (balde: string) => Object.assign(storage.from(balde), { getPublicUrl: (p: string) => ({ data: { publicUrl: arquivoDemo(p) } }) }) } })
  const canal = { on: () => canal, subscribe: () => canal }
  Object.assign(supabase, { channel: () => canal, removeChannel: async () => 'ok' })
  Object.assign(supabase.auth, { signInWithOAuth: () => supabase.auth.signInWithPassword({ email: 'demo@exemplo.invalid', password: 'demonstracao' }) })
}

/** Mensagem legível a partir de um erro do Supabase ou da rede. */
export function errorMessage(e: unknown): string {
  if (!e) return 'Algo deu errado. Tente novamente.'
  const m = typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sem conexão. Verifique a internet e tente novamente.'
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.'
  if (/Email not confirmed/i.test(m)) return 'Confirme seu e-mail pelo link que enviamos antes de entrar.'
  if (/User already registered/i.test(m)) return 'Este e-mail já tem conta. Use "Entrar".'
  if (/Password should be at least/i.test(m)) return 'A senha precisa ter pelo menos 6 caracteres.'
  if (/permission denied/i.test(m)) return 'Você não tem permissão para isso. Entre com sua conta.'
  // Mensagem do banco, que chama de região a cidade atendida.
  if (/^Região não encontrada/.test(m)) return m.replace('Região', 'Cidade')
  if (/^Só dá para mudar a região/.test(m)) return m.replace('região', 'cidade')
  return m
}

export function isNetworkError(e: unknown): boolean {
  const m = typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  return /Failed to fetch|NetworkError|network|timeout|aborted/i.test(m)
}

/** URL para onde o Supabase volta depois do login Google / e-mail. */
export function appUrl(): string {
  return window.location.origin + window.location.pathname
}
