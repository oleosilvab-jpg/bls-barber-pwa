import { TIMEZONE } from './supabase'

export const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Data de hoje (AAAA-MM-DD) no fuso da barbearia. */
export function todayISO(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date())
}

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function weekdayOf(iso: string): number {
  return new Date(iso + 'T12:00:00Z').getUTCDay()
}

const WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
export const WEEKDAYS_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']

export function dayLabel(iso: string) {
  const d = new Date(iso + 'T12:00:00Z')
  return { wd: WD[d.getUTCDay()], day: d.getUTCDate(), month: d.toLocaleString('pt-BR', { month: 'short', timeZone: 'UTC' }).replace('.', '') }
}

export function longDate(iso: string): string {
  return new Date(iso + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
}

/** Formata um timestamptz no fuso da barbearia. */
export function fmtDateTime(ts: string): string {
  return new Date(ts).toLocaleString('pt-BR', { timeZone: TIMEZONE, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
export function fmtTime(ts: string): string {
  return new Date(ts).toLocaleTimeString('pt-BR', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit' })
}
/** AAAA-MM-DD de um timestamptz, no fuso da barbearia. */
export function localDateOf(ts: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date(ts))
}

/** Converte data+hora locais de São Paulo em ISO com fuso explícito (-03:00). Brasil não tem horário de verão desde 2019. */
export function spToIso(date: string, time: string): string {
  return `${date}T${time.length === 5 ? time + ':00' : time}-03:00`
}

export const STATUS_LABEL: Record<string, string> = {
  pending: 'Aguardando aprovação',
  approved: 'Confirmado',
  rejected: 'Recusado',
  cancelled: 'Cancelado',
  completed: 'Concluído',
}

/** Encaixe: create_manual_appointment_v2 com p_fit_in marca a observação com "Encaixe". */
export const ehEncaixe = (notes: string | null | undefined) => /^Encaixe( ·|$)/.test(notes ?? '')

export function onlyDigits(s: string) { return s.replace(/\D/g, '') }

export function fmtPhone(s: string): string {
  const d = onlyDigits(s).slice(0, 11)
  if (d.length <= 2) return d
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

export function whatsappLink(phone: string, text: string): string {
  let d = onlyDigits(phone)
  if (d.length <= 11) d = '55' + d
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`
}

/** Link curto do app do cliente (BLS Barber), onde ele confirma e acompanha o horário. */
export const CLIENT_APP_URL = 'https://bls-barber-pro.vercel.app/conta'

/** Data por extenso com hora, no fuso da barbearia: "sábado, 21/12 às 14:30". */
export function fmtDateAt(ts: string): string {
  const d = new Date(ts).toLocaleDateString('pt-BR', { timeZone: TIMEZONE, weekday: 'long', day: '2-digit', month: '2-digit' })
  return `${d} às ${fmtTime(ts)}`
}

/** Mensagem de WhatsApp para o cliente sobre o agendamento. */
export function appointmentMessage(a: { clientName?: string | null; orgName?: string | null; proName?: string | null; startsAt: string; service?: string | null }): string {
  const first = a.clientName?.trim().split(' ')[0]
  return [
    `Olá${first ? `, ${first}` : ''}! Aqui é da ${a.orgName || 'barbearia'}. Seu horário está agendado:`,
    '',
    a.proName ? `👤 Profissional: ${a.proName}` : null,
    `📅 Data: ${fmtDateAt(a.startsAt)}`,
    a.service ? `✂️ Serviço: ${a.service}` : null,
    '',
    'Confirme e acompanhe pelo app BLS Barber:',
    CLIENT_APP_URL,
  ].filter((l): l is string => typeof l === 'string').join('\n')
}
