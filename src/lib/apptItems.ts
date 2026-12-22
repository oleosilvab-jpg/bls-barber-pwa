/** Itens que a comanda levou para o agendamento (coluna appointments.items). Sem eles, vale o serviço agendado. */
export type ApptItem = { service_id: string | null; name: string; type: string; price: number }
type ComItens = { items: ApptItem[] | null; services: { name: string; price: number } | null }

/** O que aparece na agenda: tudo o que está na comanda ou, sem comanda, o serviço agendado. */
export const apptServices = (a: ComItens) => (a.items?.length ? a.items.map((i) => i.name).join(', ') : a.services?.name ?? '')
/** Valor do atendimento: o total da comanda ou, sem comanda, o preço do serviço agendado. */
export const apptPrice = (a: ComItens) => (a.items?.length ? a.items.reduce((s, i) => s + Number(i.price), 0) : Number(a.services?.price ?? 0))
/** Linha juntada em outra do mesmo atendimento: não aparece na agenda. */
export const apptMerged = (a: { items: ApptItem[] | null }) => a.items?.length === 0
