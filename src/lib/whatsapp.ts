import { SITE_CLIENTE } from './siteLinks.ts'

/** Link do app do cliente (BLS Barber), usado nas mensagens de WhatsApp. Quando houver um link oficial de download, troque só aqui. */
export const CLIENT_APP_URL = SITE_CLIENTE + '/#/conta'

/** Número como o wa.me espera (com o 55 do Brasil), ou null se estiver vazio ou incompleto (ex.: sem DDD). */
export function numeroWhatsapp(telefone: string | null | undefined): string | null {
  const d = (telefone ?? '').replace(/\D/g, '').replace(/^0+/, '').replace(/^55(?=\d{10,11}$)/, '')
  if (d.length < 10 || d.length > 15) return null
  return d.length <= 11 ? '55' + d : d
}

/** O que falta no telefone do cadastro: null quando o número está completo, com DDD. */
export function faltaTelefone(telefone: string | null | undefined): 'sem telefone' | 'com telefone incompleto' | null {
  if (numeroWhatsapp(telefone)) return null
  return telefone?.trim() ? 'com telefone incompleto' : 'sem telefone'
}

/** Mensagem para depois do atendimento. O profissional revisa no WhatsApp antes de enviar. */
export function mensagemPosComanda(nome: string | null | undefined): string {
  const primeiro = nome?.trim().split(/\s+/)[0]
  return `Oi${primeiro ? `, ${primeiro}` : ''}! Como foi seu atendimento? Quero saber o que você achou. Pra marcar seu próximo horário, é só baixar o app, fazer seu cadastro e escolher um horário por lá: ${CLIENT_APP_URL}`
}

/** Abre a conversa com a mensagem preenchida (não envia nada). Null se o cliente não tem número válido. */
export function linkPosComanda(c: { nome: string; telefone: string | null | undefined }): string | null {
  const n = numeroWhatsapp(c.telefone)
  return n && `https://wa.me/${n}?text=${encodeURIComponent(mensagemPosComanda(c.nome))}`
}
