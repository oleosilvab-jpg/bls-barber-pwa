/** Ícones do app no mesmo estilo do menu da Gestão (emoji ao lado do nome). */
export const ICO = {
  inicio: '🏠', agendar: '✂️', meusHorarios: '🗓️', painel: '📊', agenda: '📅', gestao: '📊', conta: '👤', clientes: '👥',
  servicos: '✂️', equipe: '💈', regioes: '📍', caixa: '💰', horarios: '🕒', cadastro: '📝', acesso: '🔑', admin: '🛡️', apps: '📱',
  dados: '🏪', trabalhos: '📸', visagismo: '🪞', ajustes: '⚙️', plano: '💳', financeiro: '💰', config: '⚙️', aprovacoes: '✅', inadimplentes: '⏳',
  profissionais: '💈', relatorios: '📋', importar: '📥', videoaulas: '🎬', 'levar-clientes': '🔁',
} as const

export function Ico({ i }: { i: string }) {
  return <span className="ico" aria-hidden="true">{i}</span>
}

/** Pasta de ícones do app aberto, pelo endereço: /barbearia (PRO), /exclusive, /adm ou o app do cliente. */
function appIconDir(path = location.pathname): 'pro' | 'exclusive' | 'adm' | 'cliente' {
  return path.startsWith('/barbearia') ? 'pro' : path.startsWith('/exclusive') ? 'exclusive' : path.startsWith('/adm') ? 'adm' : 'cliente'
}

/** Logo redonda do app aberto (a mesma do ícone de instalação), antes do nome no cabeçalho. */
export function Selo({ className = 'selo selo-img' }: { className?: string }) {
  return <img className={className} src={`/icons/${appIconDir()}/icon-192.png`} alt="" aria-hidden="true" />
}
