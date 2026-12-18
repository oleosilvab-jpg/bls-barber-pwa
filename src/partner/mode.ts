/** Qual app de parceiro está aberto, pelo endereço: /barbearia (Pro), /adm (ADM BLS) ou /exclusive (a domicílio). */
export type PartnerMode = 'pro' | 'adm' | 'exclusive'
export const MODE: PartnerMode = location.pathname.startsWith('/adm') ? 'adm'
  : location.pathname.startsWith('/exclusive') ? 'exclusive' : 'pro'
export const APP_NAME: Record<PartnerMode, string> = { pro: 'Barber Pro', adm: 'Barber ADM', exclusive: 'Barber Exclusive' }
