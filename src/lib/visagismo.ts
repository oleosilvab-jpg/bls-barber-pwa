// Visagismo: diagnóstico e fotos do cliente, guardados na ficha. As fotos ficam num bucket privado:
// o app baixa cada uma com o login de quem está vendo e nunca cria um link para elas.
import { strToU8, zipSync } from 'fflate'
import { projetoDoServico, respostasProjeto, PARTES, type Projeto } from './projetoVisagismo'
import { shrink } from './showcase'
import { supabase } from './supabase'

/** Respostas do diagnóstico, na ordem em que aparecem na ficha. */
export const CAMPOS = [
  ['servico', 'Serviço'], ['rosto', 'Formato do rosto'], ['cabelo_tipo', 'Tipo de cabelo'], ['cabelo_cor', 'Cor do cabelo'], ['cabelo_brancos', 'Fios brancos no cabelo'], ['cabelo', 'Cabelo'],
  ['barba', 'Barba'], ['barba_cor', 'Cor da barba'], ['barba_brancos', 'Fios brancos na barba'], ['gosta', 'Gosta'], ['nao_gosta', 'Não gosta'],
  ['imagem', 'Imagem que quer passar'], ['caracteristicas', 'Características'], ['objetivo', 'Sobre a imagem'], ['vestimenta', 'Como se veste'], ['atividade', 'Atividade física'],
  ['arruma', 'Costuma arrumar'], ['usa', 'O que usa'], ['tempo_arrumar', 'Tempo para arrumar'], ['saude', 'Saúde'], ['saude_detalhes', 'Detalhes da saúde'],
  ['invest_tempo', 'Tempo por dia que quer investir'], ['invest_retorno', 'Volta à barbearia'], ['invest_dinheiro', 'Dinheiro no projeto'],
  ['recomendacao', 'Recomendação'], ['observacoes', 'Observações'],
] as const
export type CampoLista = 'caracteristicas' | 'vestimenta' | 'usa' | 'saude'
export type CampoTexto = Exclude<(typeof CAMPOS)[number][0], CampoLista>
export type Diagnostico = Partial<Record<CampoTexto, string> & Record<CampoLista, string[]>>

export const SERVICOS = ['Cabelo', 'Cabelo e barba', 'Barba']
export const ROSTOS = ['Oval', 'Redondo', 'Quadrado', 'Retangular', 'Triangular', 'Triângulo invertido', 'Losango']
export const CABELOS = [
  ['Liso', ['Bem liso e fino', 'Liso com algum volume', 'Liso e grosso']], ['Ondulado', ['Ondas leves', 'Ondas em S', 'Ondas marcadas']],
  ['Cacheado', ['Cachos largos', 'Cachos médios', 'Cachos fechados']], ['Crespo', ['Crespo em molas', 'Crespo em Z', 'Crespo bem fechado']],
] as const
/** Altura de tom, na numeração padrão das tinturas, com a cor do desenho. Os fios brancos ficam à parte: a pessoa pode ter as duas coisas. */
export const CORES = [
  ['1.0 Preto', '#17130f'], ['2.0 Castanho escuríssimo', '#2a1c14'], ['3.0 Castanho escuro', '#3b261a'], ['4.0 Castanho médio', '#533524'],
  ['5.0 Castanho claro', '#74502f'], ['6.0 Loiro escuro', '#94703f'], ['7.0 Loiro médio', '#b38f55'], ['8.0 Loiro claro', '#d3b47a'],
] as const
export const BRANCOS = ['25%', '50%', '75%', '100%']
/** Posições da régua, da mais disponível à mais austera, e as características de cada grupo. */
export const IMAGENS = ['Muito disponível', 'Disponível', 'Médio', 'Austero', 'Muito austero']
const CARACTERISTICAS = [
  ['Alegria', 'Comunicação', 'Simpatia', 'Acolhimento', 'Leveza', 'Espontaneidade', 'Criatividade', 'Jovialidade'],
  ['Confiança', 'Equilíbrio', 'Naturalidade', 'Elegância', 'Organização', 'Empatia', 'Maturidade', 'Versatilidade'],
  ['Seriedade', 'Responsabilidade', 'Autoridade', 'Liderança', 'Força', 'Disciplina', 'Determinação', 'Sofisticação'],
]
export const caracteristicasDe = (imagem: string | undefined) => { const i = IMAGENS.indexOf(imagem ?? ''); return i < 0 ? [] : CARACTERISTICAS[i < 2 ? 0 : i === 2 ? 1 : 2] }
export const NADA_NA_SAUDE = 'Nada a relatar'
export const OPCOES = {
  vestimenta: ['Social', 'Esporte fino', 'Casual', 'Despojado', 'Camiseta', 'Roupa esportiva', 'Uniforme de trabalho'],
  atividade: ['Sedentário', 'Pratica pouco (1 a 2 vezes por semana)', 'Pratica com frequência (3 ou mais)', 'Atleta'],
  tempo_arrumar: ['Até 5 minutos', '5 a 10 minutos', '10 a 20 minutos', 'Mais de 20 minutos'],
  invest_tempo: ['Quase nada', 'Até 10 minutos', 'Mais de 10 minutos'],
  invest_retorno: ['Toda semana', 'A cada 15 dias', 'Uma vez por mês'],
}
const SAUDE = [NADA_NA_SAUDE, 'Caspa', 'Irritação ou coceira', 'Oleosidade', 'Ressecamento', 'Queda', 'Falhas', 'Calvície', 'Alergia', 'Procedimento químico']
/** Opções que mudam com o serviço escolhido no começo do diagnóstico. */
const DO_CABELO = {
  arruma: ['Sim', 'Não'], usa: ['Secador', 'Escova ou pente', 'Pomada', 'Gel', 'Chapinha', 'Nada'], saude: SAUDE,
  invest_dinheiro: ['Só o corte', 'Corte e produtos', 'Projeto completo'],
}
const DA_BARBA: typeof DO_CABELO = {
  arruma: ['Sim', 'Não'], usa: ['Secador', 'Escova ou pente', 'Óleo de barba', 'Nada'], saude: SAUDE.filter((x) => x !== 'Queda' && x !== 'Calvície'),
  invest_dinheiro: ['Só a barba', 'Barba e produtos', 'Projeto completo'],
}
const DOS_DOIS: typeof DO_CABELO = {
  arruma: ['Só o cabelo', 'Só a barba', 'Os dois', 'Não arruma'], usa: ['Secador', 'Escova ou pente', 'Pomada', 'Gel', 'Óleo de barba', 'Chapinha', 'Nada'], saude: SAUDE,
  invest_dinheiro: ['Só corte e barba', 'Corte, barba e produtos', 'Projeto completo'],
}
export const opcoesDoServico = (servico: string | undefined) => servico === 'Cabelo' ? DO_CABELO : servico === 'Barba' ? DA_BARBA : DOS_DOIS

/** Tira as respostas que não valem para o serviço escolhido: na tela elas somem, mas voltam se a pessoa trocar de novo antes de salvar. */
export function soDoServico(d: Diagnostico): Diagnostico {
  if (!d.servico) return d
  const r: Diagnostico = { ...d }, op = opcoesDoServico(d.servico)
  if (d.servico === 'Cabelo') { delete r.barba; delete r.barba_cor; delete r.barba_brancos }
  if (d.servico === 'Barba') { delete r.cabelo_tipo; delete r.cabelo_cor; delete r.cabelo_brancos; delete r.cabelo }
  for (const k of ['arruma', 'invest_dinheiro'] as const) if (r[k] && !op[k].includes(r[k])) delete r[k]
  for (const k of ['usa', 'saude'] as const) if (r[k]) r[k] = r[k].filter((x) => op[k].includes(x))
  return r
}

const descricaoCabelo = (t: string) => { const c = CABELOS[Number(t[0]) - 1]; return c ? `${t} · ${c[1]['ABC'.indexOf(t[1])] ?? c[0]}` : t }
/** Só o que foi respondido, pronto para mostrar: [rótulo, texto]. */
export function respostas(d: Diagnostico): [string, string][] {
  return CAMPOS.flatMap(([k, rot]): [string, string][] => {
    const v = d[k], t = Array.isArray(v) ? v.join(', ') : k === 'cabelo_tipo' && v ? descricaoCabelo(v) : v?.trim()
    return t ? [[rot, t]] : []
  })
}
/** Saúde é dado sensível: guardar estas respostas pede a autorização do cliente. */
export const temSaude = (d: Diagnostico) => !!soDoServico(d).saude?.length || !!d.saude_detalhes?.trim()

/** Fotos da ficha, todas obrigatórias para finalizar a comanda com visagismo e para gerar o dossiê. */
export const FOTOS = [['antes1', 'Antes: frente'], ['antes2', 'Antes: lado'], ['antes3', 'Antes: costas'], ['resultado', 'Depois: frente'], ['depois2', 'Depois: lado'], ['depois3', 'Depois: costas']] as const
/** Foto do papel que o cliente assina autorizando guardar as imagens. Opcional; fica só com a barbearia, fora do PDF e da conta do cliente. */
export const TERMO = ['termo', 'Termo assinado'] as const
export const FOTOS_E_TERMO = [...FOTOS, TERMO]
export type Slot = (typeof FOTOS_E_TERMO)[number][0]

export type Visagismo = {
  id: string; comanda_id: string; mgmt_client_id: string; client_id: string | null; attended_on: string; professional_name: string | null
  diagnosis: Diagnostico; photos: Partial<Record<Slot, string>>; photo_consent_at: string | null; health_consent_at: string | null
  allow_archive: boolean | null; allow_promo: boolean | null
  project: Projeto; dossier_at: string | null
}
export type VisagismoResumo = {
  id: string; client_id: string; client_name: string; attended_on: string; professional_name: string | null
  face_shape: string | null; recommendation: string | null; result_path: string | null; has_dossier: boolean; allow_archive: boolean; allow_promo: boolean
}

const BUCKET = 'visagismo'
const COLUNAS = 'id, comanda_id, mgmt_client_id, client_id, attended_on, professional_name, diagnosis, photos, photo_consent_at, health_consent_at, allow_archive, allow_promo, project, dossier_at'

/** O que o cliente aceitou. Sem marcar, vale como não. As imagens de divulgação são outras, que não ficam no app. */
export type Imagens = { arquivo: boolean; divulgacao: boolean }
export const imagensDe = (v: Pick<Visagismo, 'allow_archive' | 'allow_promo'> & { photo_consent_at?: string | null } | null): Imagens =>
  ({ arquivo: v?.allow_archive ?? !!v?.photo_consent_at, divulgacao: !!v?.allow_promo })
export const ESCOLHAS = [
  ['arquivo', 'Arquivamento das fotos', 'Frente, lado e costas, antes e depois do atendimento. Ficam no cadastro e no dossiê e não são usadas para divulgação.'],
  ['divulgacao', 'Divulgação das fotos', 'Outras fotos e vídeos, para as redes sociais e os materiais de divulgação da barbearia. Não ficam guardados aqui.'],
] as const
export const respostasImagens = (i: Imagens) => ESCOLHAS.map(([k, rot]): [string, string] => [rot, i[k] ? 'Autorizou' : 'Não autorizou'])

/** O que falta nas fotos. Quem não autorizou o arquivo segue sem elas. */
export const fotosQueFaltam = (i: Imagens, ...tem: Partial<Record<Slot, unknown>>[]) => !i.arquivo ? [] : FOTOS.filter(([s]) => !tem.some((t) => t[s])).map(([, r]) => r.toLowerCase())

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

/** O termo vai maior, para dar para ler o texto e a assinatura. */
export const prepararFoto = (f: File, slot: Slot) => shrink(f, slot === 'termo' ? 2200 : undefined)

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
  diagnostico: Diagnostico; fotos: Partial<Record<Slot, Blob>>; imagens: Imagens; saudeAutorizada: boolean; projeto?: Projeto
}): Promise<Visagismo> {
  const enviadas: Partial<Record<Slot, string>> = {}
  let salvo = ''
  // As fotos trocadas saem do que está gravado agora, não do que a tela tinha: vale também ao tentar de novo.
  const guarda = p.imagens.arquivo, fotos = (Object.entries(p.fotos) as [Slot, Blob][]).filter(([s]) => guarda || s === 'termo')
  const antes = fotos.length || !guarda ? await visagismoDaComanda(org, p.comandaId) : null
  // Sem a autorização de arquivo, as fotos já salvas são apagadas antes: se falhar, nada muda e dá para tentar de novo.
  const tirar = guarda ? [] : FOTOS.map(([s]) => s).filter((s) => antes?.photos[s])
  await apagarArquivos(tirar.map((s) => antes!.photos[s]!))
  try {
    for (const [slot, blob] of fotos) {
      const path = `${org}/${crypto.randomUUID()}.jpg`
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '0', upsert: false })
      if (error) throw error
      enviadas[slot] = path
    }
    const { data: id, error } = await supabase.rpc('save_visagismo_v2', {
      p_organization_id: org, p_comanda_id: p.comandaId, p_mgmt_client_id: p.clienteId, p_client_id: p.clienteAppId ?? null, p_attended_on: p.data,
      p_professional_name: p.profissional, p_diagnosis: soDoServico(p.diagnostico), p_photos: { ...Object.fromEntries(tirar.map((s) => [s, null])), ...enviadas },
      p_allow_archive: p.imagens.arquivo, p_allow_promo: p.imagens.divulgacao, p_health_consent: p.saudeAutorizada,
    })
    if (error) throw error
    salvo = id as string
  } catch (e) {
    await apagarArquivos(Object.values(enviadas)).catch(() => {}) // não deixa arquivo solto
    throw e
  }
  const trocadas = (Object.keys(enviadas) as Slot[]).flatMap((s) => antes?.photos[s] ?? [])
  await apagarArquivos(trocadas).catch(() => {})
  if (p.projeto) {
    const { error } = await supabase.rpc('save_visagismo_project_v1', { p_id: salvo, p_project: projetoDoServico(p.projeto, p.diagnostico.servico) })
    if (error) throw error
  }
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
      ...[...respostas(v.diagnosis), ...respostasImagens(imagensDe(v))].map(([rot, t]) => `${rot}: ${t}`),
      ...PARTES.flatMap(([parte, titulo]) => { const r = respostasProjeto(v.project, v.diagnosis.servico, parte); return r.length ? ['', `Projeto, ${titulo.toLowerCase()}`, ...r.map(([rot, t]) => `${rot}: ${t}`)] : [] })].join('\r\n'))
    for (const [slot, rot] of FOTOS_E_TERMO) {
      const path = v.photos[slot]
      if (path) arquivos[pasta + rot.toLowerCase().replace(/:? /, '-') + '.jpg'] = new Uint8Array(await (await baixarFoto(path)).arrayBuffer())
    }
  }
  const url = URL.createObjectURL(new Blob([zipSync(arquivos, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `visagismo-${cliente.normalize('NFD').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}.zip`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
