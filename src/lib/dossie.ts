// Dossiê de visagismo: junta o diagnóstico, a ficha do projeto e as fotos do antes e do depois. O PDF é montado no aparelho de quem abre.
import { PARTES, respostasProjeto, type Projeto } from './projetoVisagismo'
import { supabase } from './supabase'
import { FOTOS, baixarFoto, imagensDe, respostas, respostasImagens, type Diagnostico, type Slot } from './visagismo'

export type Dossie = {
  id: string; shop: string; client_name: string; attended_on: string; professional_name: string | null
  diagnosis: Diagnostico; project: Projeto; photos: Partial<Record<Slot, string>>
  allow_archive: boolean | null; allow_promo: boolean | null
}

/** Dossiês que a barbearia liberou para a conta de quem está vendo. */
export async function meusDossies(): Promise<Dossie[]> {
  const { data, error } = await supabase.rpc('list_my_visagismos_v1')
  if (error) throw error
  return data as Dossie[]
}
export async function dossieDoAtendimento(id: string): Promise<Dossie> {
  const { data, error } = await supabase.rpc('get_visagismo_dossier_v1', { p_id: id })
  if (error) throw error
  return data as Dossie
}
/** Conta do app ligada ao cadastro do cliente. in_app falso: cliente só na Gestão. account nulo: ele ainda não tem conta. */
export type ContaDoCliente = { in_app: boolean; account: { user_id: string; name: string; email: string; confirmed: boolean; released: boolean } | null }
export async function gerarDossie(id: string) {
  const { error } = await supabase.rpc('finish_visagismo_v1', { p_id: id })
  if (error) throw error
}
export async function contaDoCliente(id: string): Promise<ContaDoCliente> {
  const { data, error } = await supabase.rpc('get_visagismo_account_v1', { p_id: id })
  if (error) throw error
  return data as ContaDoCliente
}
/** Vale para a conta que está na tela: se ela mudou, o banco recusa. */
export async function liberarDossie(id: string, conta: string, liberar: boolean): Promise<ContaDoCliente> {
  const { data, error } = await supabase.rpc('release_visagismo_v1', { p_id: id, p_user_id: conta, p_release: liberar })
  if (error) throw error
  return data as ContaDoCliente
}

export const dataBR = (iso: string) => iso.split('-').reverse().join('/')
/** "Antes: frente" vira "Frente". */
export const rotuloFoto = (rot: string) => rot.split(': ')[1].replace(/^./, (l) => l.toUpperCase())
export const GRUPOS_FOTOS = [['Antes', FOTOS.slice(0, 3)], ['Depois', FOTOS.slice(3)]] as const
export const secoes = (d: Dossie): [string, [string, string][]][] =>
  ([['Diagnóstico', respostas({ ...d.diagnosis, observacoes: '' })], ...PARTES.map(([p, t]) => [t, respostasProjeto(d.project, d.diagnosis.servico, p)]), ['Autorização de imagens', respostasImagens(imagensDe(d))]] as [string, [string, string][]][])
    .filter(([, l]) => l.length)

const dataUrl = (b: Blob) => new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => erro(r.error); r.readAsDataURL(b) })

export async function baixarPdf(d: Dossie) {
  const { jsPDF } = await import('jspdf')
  const fotos = new Map(await Promise.all(FOTOS.flatMap(([s]) => d.photos[s] ? [baixarFoto(d.photos[s]).then(dataUrl).then((u) => [s, u] as const)] : [])))
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const M = 18, L = 210 - 2 * M, FIM = 297 - M
  let y = M
  const cabe = (h: number) => { if (y + h > FIM) { pdf.addPage(); y = M } }
  const escreve = (t: string, x: number, larg: number, tam: number, negrito = false, cor = 30) => {
    pdf.setFont('helvetica', negrito ? 'bold' : 'normal').setFontSize(tam).setTextColor(cor)
    const alt = tam * 0.48
    for (const linha of pdf.splitTextToSize(t, larg) as string[]) { cabe(alt); pdf.text(linha, x, y + alt * 0.75); y += alt }
  }
  pdf.setProperties({ title: 'Dossiê de visagismo' })
  escreve('Dossiê de visagismo', M, L, 22, true)
  y += 1
  escreve(`${d.client_name}, ${dataBR(d.attended_on)}${d.professional_name ? `, com ${d.professional_name}` : ''}`, M, L, 11)
  escreve(d.shop, M, L, 11)
  y += 2
  pdf.setDrawColor(184, 147, 42).setLineWidth(0.8).line(M, y, M + L, y)
  y += 6
  const col = (L - 8) / 3, altMax = 62
  for (const [titulo, slots] of GRUPOS_FOTOS) {
    const tem = slots.filter(([s]) => fotos.has(s))
    if (!tem.length) continue
    cabe(altMax + 15)
    escreve(titulo, M, L, 14, true)
    y += 1
    const topo = y
    slots.forEach(([s, rot], i) => {
      const u = fotos.get(s)
      if (!u) return
      const p = pdf.getImageProperties(u), k = Math.min(col / p.width, altMax / p.height), x = M + i * (col + 4)
      pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90).text(rotuloFoto(rot), x, topo + 3)
      pdf.addImage(u, 'JPEG', x, topo + 5, p.width * k, p.height * k)
    })
    y = topo + altMax + 9
  }
  for (const [titulo, linhas] of secoes(d)) {
    cabe(20)
    y += 3
    escreve(titulo, M, L, 14, true)
    y += 1.5
    for (const [rot, t] of linhas) {
      // Rótulo à esquerda e resposta à direita, começando na mesma altura.
      cabe(12)
      const topo = y, pagina = pdf.getNumberOfPages()
      escreve(rot, M, 52, 9.5, false, 100)
      const fim = y
      y = topo
      escreve(t, M + 56, L - 56, 10.5)
      y = (pdf.getNumberOfPages() === pagina ? Math.max(y, fim) : y) + 1
      pdf.setDrawColor(222).setLineWidth(0.2).line(M, y, M + L, y)
      y += 1.6
    }
  }
  const url = URL.createObjectURL(pdf.output('blob')), a = document.createElement('a')
  a.href = url
  a.download = `visagismo-${d.client_name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}-${d.attended_on}.pdf`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
