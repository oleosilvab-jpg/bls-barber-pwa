// Visagismo: diagnóstico e fotos do cliente, guardados na ficha. As fotos ficam num bucket privado:
// o app baixa cada uma com o login de quem está vendo e nunca cria um link para elas.
import { strToU8, zipSync } from 'fflate'
import { shrink } from './showcase'
import { supabase } from './supabase'

export const CAMPOS = [
  ['rosto', 'Formato do rosto'], ['cabelo', 'Tipo de cabelo'], ['barba', 'Barba'],
  ['objetivo', 'Imagem que o cliente quer passar'], ['recomendacao', 'Recomendação'], ['observacoes', 'Observações'],
] as const
export type Campo = (typeof CAMPOS)[number][0]
export const ROSTOS = ['Oval', 'Redondo', 'Quadrado', 'Retangular', 'Triangular', 'Triângulo invertido', 'Losango']
/** Fotos da ficha, todas obrigatórias para finalizar a comanda com visagismo. */
export const FOTOS = [['antes1', 'Antes: frente'], ['antes2', 'Antes: lado'], ['antes3', 'Antes: costas'], ['resultado', 'Resultado']] as const
export type Slot = (typeof FOTOS)[number][0]
export type Diagnostico = Partial<Record<Campo, string>>

export type Visagismo = {
  id: string; comanda_id: string; mgmt_client_id: string; client_id: string | null; attended_on: string; professional_name: string | null
  diagnosis: Diagnostico; photos: Partial<Record<Slot, string>>; photo_consent_at: string | null
}
export type VisagismoResumo = {
  id: string; client_id: string; client_name: string; attended_on: string; professional_name: string | null
  face_shape: string | null; recommendation: string | null; result_path: string | null
}

const BUCKET = 'visagismo'
const COLUNAS = 'id, comanda_id, mgmt_client_id, client_id, attended_on, professional_name, diagnosis, photos, photo_consent_at'

/** Rótulos das fotos que ainda faltam. */
export const fotosQueFaltam = (...tem: Partial<Record<Slot, unknown>>[]) => FOTOS.filter(([s]) => !tem.some((t) => t[s])).map(([, r]) => r.toLowerCase())

export async function visagismoDaComanda(org: string, comandaId: string): Promise<Visagismo | null> {
  const { data, error } = await supabase.from('visagismo').select(COLUNAS).eq('organization_id', org).eq('comanda_id', comandaId).limit(1)
  if (error) throw error
  return (data?.[0] as Visagismo | undefined) ?? null
}

/** Histórico do cliente. O registro pode ter sido feito antes de o cliente da Gestão ganhar cadastro no app. */
export async function visagismosDoCliente(org: string, clienteId: string, appId?: string): Promise<Visagismo[]> {
  const base = () => supabase.from('visagismo').select(COLUNAS).eq('organization_id', org)
  const r = await Promise.all([base().eq('mgmt_client_id', clienteId), ...(appId ? [base().eq('client_id', appId)] : [])])
  for (const x of r) if (x.error) throw x.error
  const todos = new Map(r.flatMap((x) => (x.data ?? []) as Visagismo[]).map((v) => [v.id, v]))
  return [...todos.values()].sort((a, b) => b.attended_on.localeCompare(a.attended_on))
}

/** Últimos registros da barbearia, de comandas e avulsos. */
export async function ultimosVisagismos(org: string): Promise<Visagismo[]> {
  const { data, error } = await supabase.from('visagismo').select(COLUNAS).eq('organization_id', org).order('attended_on', { ascending: false }).order('created_at', { ascending: false }).limit(500)
  if (error) throw error
  return (data ?? []) as Visagismo[]
}

export async function resumosVisagismo(org: string): Promise<VisagismoResumo[]> {
  const { data, error } = await supabase.rpc('list_visagismo_summary_v1', { p_organization_id: org })
  if (error) throw error
  return (data ?? []) as VisagismoResumo[]
}

export const prepararFoto = (f: File) => shrink(f)

export async function baixarFoto(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(BUCKET).download(path)
  if (error) throw error
  return data
}
async function apagarArquivos(paths: string[]) {
  if (!paths.length) return
  const { error } = await supabase.storage.from(BUCKET).remove(paths)
  if (error) throw error
}

/** Registro feito pela tela Visagismo, sem comanda: ocupa o lugar do ID da comanda, que é a chave do registro. */
export const novoIdAvulso = () => 'avulso-' + crypto.randomUUID()

/** Envia as fotos novas e grava o registro da comanda ou avulso (o mesmo, se já existir). */
export async function salvarVisagismo(org: string, p: {
  comandaId: string; clienteId: string; clienteAppId?: string; data: string; profissional: string
  diagnostico: Diagnostico; fotos: Partial<Record<Slot, Blob>>; autorizado: boolean; atual: Visagismo | null
}): Promise<Visagismo> {
  const enviadas: Partial<Record<Slot, string>> = {}
  try {
    for (const [slot, blob] of Object.entries(p.fotos) as [Slot, Blob][]) {
      const path = `${org}/${crypto.randomUUID()}.jpg`
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '0', upsert: false })
      if (error) throw error
      enviadas[slot] = path
    }
    const { error } = await supabase.rpc('save_visagismo_v1', {
      p_organization_id: org, p_comanda_id: p.comandaId, p_mgmt_client_id: p.clienteId, p_client_id: p.clienteAppId ?? null, p_attended_on: p.data,
      p_professional_name: p.profissional, p_diagnosis: p.diagnostico, p_photos: enviadas, p_photo_consent: p.autorizado,
    })
    if (error) throw error
  } catch (e) {
    await apagarArquivos(Object.values(enviadas)).catch(() => {}) // não deixa arquivo solto
    throw e
  }
  const trocadas = (Object.keys(enviadas) as Slot[]).flatMap((s) => p.atual?.photos[s] ?? [])
  await apagarArquivos(trocadas).catch(() => {})
  const novo = await visagismoDaComanda(org, p.comandaId)
  if (!novo) throw new Error('Não consegui conferir o visagismo gravado. Tente de novo.')
  return novo
}

/** Apaga primeiro o arquivo: se falhar, a foto continua na ficha e dá para tentar de novo. */
export async function removerFoto(v: Visagismo, slot: Slot) {
  await apagarArquivos([v.photos[slot]!])
  const { error } = await supabase.rpc('remove_visagismo_photo_v1', { p_id: v.id, p_slot: slot })
  if (error) throw error
}
export async function removerVisagismo(v: Visagismo) {
  await apagarArquivos(Object.values(v.photos))
  const { error } = await supabase.rpc('delete_visagismo_v1', { p_id: v.id })
  if (error) throw error
}

const dataBR = (iso: string) => iso.split('-').reverse().join('/')

/** Um .zip com uma pasta por atendimento: diagnostico.txt e as fotos. */
export async function exportarVisagismo(cliente: string, lista: Visagismo[]) {
  const arquivos: Record<string, Uint8Array> = {}
  for (const [i, v] of lista.entries()) {
    const pasta = `${v.attended_on}-${i + 1}/`
    arquivos[pasta + 'diagnostico.txt'] = strToU8(['\ufeffVisagismo', `Cliente: ${cliente}`, `Data: ${dataBR(v.attended_on)}`, `Profissional: ${v.professional_name ?? '-'}`, '',
      ...CAMPOS.map(([k, rot]) => `${rot}: ${v.diagnosis[k] ?? '-'}`)].join('\r\n'))
    for (const [slot, rot] of FOTOS) {
      const path = v.photos[slot]
      if (path) arquivos[pasta + rot.toLowerCase().replace(': ', '-') + '.jpg'] = new Uint8Array(await (await baixarFoto(path)).arrayBuffer())
    }
  }
  const url = URL.createObjectURL(new Blob([zipSync(arquivos, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `visagismo-${cliente.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}.zip`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
