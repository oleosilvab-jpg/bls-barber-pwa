/** Ícones do app no mesmo estilo do menu da Gestão (emoji ao lado do nome). */
export const ICO = {
  inicio: '🏠', agendar: '✂️', meusHorarios: '🗓️', painel: '📊', agenda: '📅', gestao: '📊', conta: '👤', clientes: '👥',
  servicos: '✂️', equipe: '💈', regioes: '📍', horarios: '🕒', cadastro: '📝', acesso: '🔑', admin: '🛡️',
  dados: '🏪', ajustes: '⚙️', plano: '💳', financeiro: '💰', config: '⚙️', aprovacoes: '✅', inadimplentes: '⏳',
  profissionais: '💈', relatorios: '📋', importar: '📥',
} as const

export function Ico({ i }: { i: string }) {
  return <span className="ico" aria-hidden="true">{i}</span>
}

/** Selo redondo dourado "BLS", o mesmo da Gestão. */
export function Selo() {
  return <span className="selo" aria-hidden="true">BLS</span>
}
