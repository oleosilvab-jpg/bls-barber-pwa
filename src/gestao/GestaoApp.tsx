// Gestão do BLS Barber Pro. Organização e visual da página de referência de gestão BLS
// (Agenda, Comanda, Clientes, Caixa, Resumo, Config), mais os módulos financeiros do modelo de planilha.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import './gestao.css'
import * as calc from './calc.ts'
import * as st from './store.ts'
import type { Dados, FormaPagamento, Pagamento, Papel, Perfil, PermissoesBarbeiro, Ponte, TaxaForma, TipoForma } from './types.ts'
import { CATEGORIAS_POR_PERFIL, PAGAMENTOS_ESPECIAIS, PERFIS, TIPOS_FORMA } from './types.ts'
import Parametros from './Parametros.tsx'
import { HistoricoVisagismo, VisagismoComanda, useVisagismo } from './Visagismo.tsx'
import { errorMessage } from '../lib/supabase'
import { acharRegiao, avisoRegiao, nomeRegiao, precosComAjuste, rotuloAjuste } from '../lib/regioes.ts'
import Videoaulas from './Videoaulas.tsx'
import { DateBar, DateField, Field, Metrics, Modal, MESES, SyncBadge, br, diaSemana, hh, minutos, money, options, pct, somaDias } from './ui.tsx'
import { Selo } from '../lib/icones'
import { EnviarWhatsApp, PosComanda } from './EnviarWhatsApp.tsx'

const PRINCIPAIS = ['Dashboard', 'Agenda', 'Comanda', 'Clientes', 'Caixa', 'Resumo', 'Config', 'Parâmetros', 'Videoaulas'] as const
const FINANCEIRO = ['Despesas', 'Entradas', 'Taxas', 'A receber', 'Pacotes', 'Estoque', 'Comissões', 'Metas', 'Dias do mês', 'Sincronização'] as const
type Tela = (typeof PRINCIPAIS)[number] | (typeof FINANCEIRO)[number]
const TELAS_BARBEIRO: Tela[] = ['Agenda', 'Comanda', 'Clientes', 'Comissões']
const ICONES: Record<Tela, string> = {
  Agenda: '📅', Comanda: '🧾', Clientes: '👥', Caixa: '💰', Resumo: '📋', Config: '⚙️', Parâmetros: '🎛️', Videoaulas: '🎬', Dashboard: '📊', Despesas: '💸', Entradas: '📥', Taxas: '💳',
  'A receber': '⏳', Pacotes: '🎟️', Estoque: '📦', Comissões: '✂️', Metas: '🎯', 'Dias do mês': '🗓️', Sincronização: '🔄',
}

type Ctx = {
  d: Dados; day: string; setDay: (s: string) => void; hoje: string; ro: boolean; papel: Papel; eu: string
  say: (s: string, erro?: boolean) => void; go: (t: Tela) => void; abrirComanda: (p: { agendamentoId?: string; comandaId?: string; reabrir?: boolean }) => void
  /** Comanda aberta pela agenda do app: depois de salvar ou finalizar, volta para ela. */
  voltarApp?: () => void
  /** Comanda finalizada (e já enviada ao app): oferece o WhatsApp para o cliente. */
  finalizou: (clienteId: string) => void
  /** Barbearia real (id do cadastro). Sem ele, na demonstração, não há visagismo: as fotos precisam do Supabase. */
  orgId?: string
}
const NUVEM: Record<st.Nuvem, string> = { off: '', carregando: '☁ Carregando…', salvando: '☁ Salvando…', salvo: '☁ Salvo', offline: '☁ Sem internet · envia quando voltar', erro: '☁ Não salvou ainda · tentando de novo' }
const nome = (xs: { id: string; nome: string }[], id: string) => xs.find((x) => x.id === id)?.nome ?? '–'
/** Taxa com até duas casas (1,99%). */
const pctTaxa = (v: number) => `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
const numCmd = (c?: { numero?: number }) => (c?.numero ? `Comanda nº ${c.numero}` : 'Comanda')
/** Formas de pagamento ativas cadastradas pela barbearia ('caixa' = só as que viram dinheiro no caixa). Mantém a atual na lista. */
function formas(d: Dados, tipo: 'todas' | 'caixa', atual?: string) {
  const l = d.config.formasPagamento.filter((f) => f.ativa).map((f) => f.nome).filter((n) => tipo === 'todas' || !PAGAMENTOS_ESPECIAIS.includes(n))
  return atual && !l.includes(atual) ? [...l, atual] : l
}

function tentar(ctx: Ctx, f: () => unknown, ok: string) {
  try { f(); ctx.say(ok); return true } catch (e) { ctx.say(st.ErroMsg(e), true); return false }
}

/** abrirAgendamento: id do agendamento no app (tocado na agenda do app): a gestão abre direto na comanda dele. */
export default function GestaoApp({ orgName = 'Barbearia piloto', papelInicial = 'owner' as Papel, voltar, permissoes, perfilConta, orgId, remoto, ponte, abrirAgendamento, avisos }: { avisos?: ReactNode; orgName?: string; papelInicial?: Papel; voltar?: string; permissoes?: PermissoesBarbeiro; perfilConta?: Perfil | null; orgId?: string; remoto?: st.Remoto; ponte?: Ponte; abrirAgendamento?: string }) {
  if (orgId) st.abrirBarbearia(orgId) // gestão real: dados da própria barbearia, sem fictícios
  const { dados: d, hoje, modo, producao, nuvem } = st.useGestao()
  // Supabase da Gestão primeiro; depois o app principal (agenda, clientes, serviços, profissionais, horários) por cima
  useEffect(() => {
    if (!remoto && !ponte) return
    let vivo = true
    const carregar = async (inicio: boolean) => {
      if (remoto) { if (inicio) await st.conectarNuvem(remoto); else st.atualizarDaNuvem() }
      if (ponte && vivo) { if (inicio) await st.conectarApp(ponte); else st.atualizarDoApp() }
    }
    void carregar(true)
    const ver = () => { if (document.visibilityState === 'visible') void carregar(false) }
    document.addEventListener('visibilitychange', ver)
    const t = ponte ? setInterval(() => st.atualizarDoApp(), 60000) : undefined
    return () => { vivo = false; document.removeEventListener('visibilitychange', ver); clearInterval(t); st.desconectarApp(); st.desconectarNuvem() }
  }, [remoto, ponte])
  // O tipo de conta escolhido no cadastro manda no perfil da gestão.
  useEffect(() => { if (perfilConta && perfilConta !== st.getEstado().dados.config.perfil) st.salvarPerfil(perfilConta, false) }, [perfilConta])
  // Sem equipe, o dono é o único barbeiro: criado sozinho, sem a tela de adicionar barbeiros.
  useEffect(() => { if (d.config.perfil !== 'equipe' && !d.barbeiros.some((b) => b.ativo) && st.getEstado().nuvem !== 'carregando') st.garantirBarbeiroSolo(orgName === 'Sua barbearia' || orgName === 'Barbearia piloto' ? 'Eu' : orgName) }, [d.config.perfil, d.barbeiros, orgName])
  const [tela, setTelaBruta] = useState<Tela>(papelInicial === 'barber' ? 'Agenda' : 'Dashboard') // a Gestão abre no Dashboard
  const [historico, setHistorico] = useState<Tela[]>([])
  const [menuAberto, setMenuAberto] = useState(false)
  const [minimizado, setMinimizado] = useState(() => { try { return localStorage.getItem('bls-gestao-menu') === 'min' } catch { return false } })
  const setTela = (t: Tela) => {
    if (t !== tela) setHistorico((h) => [...h.slice(-29), tela])
    setTelaBruta(t)
    setMenuAberto(false)
  }
  const minimizar = (v: boolean) => { setMinimizado(v); try { localStorage.setItem('bls-gestao-menu', v ? 'min' : '') } catch { /* ignora */ } }
  const [day, setDay] = useState(hoje)
  const [ro, setRo] = useState(false)
  const [papel, setPapel] = useState<Papel>(papelInicial)
  const [msg, setMsg] = useState<{ s: string; erro: boolean }>({ s: '', erro: false })
  const [form, setForm] = useState<st.FormComanda | null>(null)
  const [posComanda, setPosComanda] = useState<string | null>(null) // cliente da comanda que acabou de ser finalizada
  const eu = d.barbeiros[0]?.id ?? ''
  const equipe = d.config.perfil === 'equipe'
  // Comissões e visão de barbeiro só fazem sentido para dono com equipe (pedido da Talita).
  // Permissões que o gestor dá ao barbeiro (sem informação = padrão da demonstração: tudo liberado).
  // Parâmetros gravam no Supabase: só para o dono ou gestor de uma barbearia real (id do cadastro).
  const contaReal = !!orgId && /^[0-9a-f-]{36}$/i.test(orgId)
  const telasBarbeiro = TELAS_BARBEIRO.filter((t) => !permissoes || (t === 'Comissões' ? permissoes.view_own_commissions !== false : t === 'Clientes' ? permissoes.view_clients !== false : t === 'Comanda' ? permissoes.view_own_sales !== false : true))
  const permitidas: Tela[] = papel === 'barber' && equipe ? telasBarbeiro : [...PRINCIPAIS, ...FINANCEIRO].filter((t) => !(ro && t === 'Comanda') && (equipe || t !== 'Comissões') && !(producao && t === 'Sincronização') && (t !== 'Parâmetros' || (contaReal && papel !== 'barber' && !ro)) && (t !== 'Videoaulas' || (contaReal && papel !== 'barber')))

  const ctx: Ctx = {
    d, day, setDay, hoje, ro, papel, eu, orgId: contaReal ? orgId : undefined, voltarApp: abrirAgendamento && voltar ? () => { location.href = voltar } : undefined,
    say: (s, erro = false) => setMsg({ s, erro }), finalizou: setPosComanda,
    go: (t) => { setMsg({ s: '', erro: false }); if (t === 'Comanda') ctx.abrirComanda({}); else setTela(t); window.scrollTo(0, 0) },
    abrirComanda: ({ agendamentoId, comandaId, reabrir }) => {
      if (ro) return
      const a = d.agenda.find((x) => x.id === agendamentoId)
      const c = d.comandas.find((x) => x.id === comandaId) ?? d.comandas.find((x) => x.agendamentoId === agendamentoId && x.status !== 'cancelada')
      // Reabrir: a comanda volta a ficar aberta e só fecha de novo no Finalizar comanda.
      if (reabrir && c?.status === 'finalizada') { try { st.reabrirComanda(c.id) } catch (e) { setMsg({ s: st.ErroMsg(e), erro: true }); return } }
      setForm(formDaComanda(d, a, c, day, papel === 'barber' ? eu : d.barbeiros[0]?.id ?? ''))
      setMsg({ s: '', erro: false })
      setTela('Comanda')
      window.scrollTo(0, 0)
    },
  }

  // Veio da agenda do app: espera o agendamento chegar do app e abre a comanda dele (uma vez).
  const abriu = useRef<string | null>(null)
  const appLido = st.getEstado().appLido
  useEffect(() => {
    if (!abrirAgendamento || abriu.current === abrirAgendamento) return
    const a = d.agenda.find((x) => x.id === abrirAgendamento || x.appIds?.includes(abrirAgendamento))
    if (a) { abriu.current = abrirAgendamento; ctx.setDay(a.data); ctx.abrirComanda({ agendamentoId: a.id, reabrir: true }) }
    else if (appLido || !ponte) { abriu.current = abrirAgendamento; setTela('Agenda'); ctx.say('Agendamento não encontrado na gestão.', true) }
  }) // roda a cada atualização dos dados até achar o agendamento

  const telaAtual: Tela = permitidas.includes(tela) ? tela : 'Agenda'
  const conteudo: Record<Tela, () => ReactNode> = {
    Agenda: () => <Agenda ctx={ctx} />,
    Comanda: () => (form ? <><BuscaComanda ctx={ctx} /><ComandaTela ctx={ctx} form={form} setForm={setForm} /></> : null),
    Clientes: () => <Clientes ctx={ctx} />,
    Caixa: () => <Caixa ctx={ctx} />,
    Resumo: () => <Resumo ctx={ctx} />,
    Config: () => <Config ctx={ctx} />,
    Parâmetros: () => (contaReal ? <Parametros orgId={orgId!} domicilio={d.config.perfil === 'domicilio'} say={ctx.say} /> : null),
    Videoaulas: () => (contaReal ? <Videoaulas orgId={orgId!} /> : null),
    Dashboard: () => <Dashboard ctx={ctx} />,
    Despesas: () => <Despesas ctx={ctx} />,
    Entradas: () => <Entradas ctx={ctx} />,
    Taxas: () => <Taxas ctx={ctx} />,
    'A receber': () => <AReceber ctx={ctx} />,
    Pacotes: () => <Pacotes ctx={ctx} />,
    Estoque: () => <Estoque ctx={ctx} />,
    Comissões: () => <Comissoes ctx={ctx} />,
    Metas: () => <Metas ctx={ctx} />,
    'Dias do mês': () => <DiasDoMes ctx={ctx} />,
    Sincronização: () => <Sincronizacao ctx={ctx} />,
  }
  // Nome do app pela categoria: Exclusive para atendimento a domicílio, Pro para dono e barbeiro e dono com equipe.
  const appNome = d.config.perfil === 'domicilio' ? 'BLS Barber Exclusive' : 'BLS Barber Pro'
  const nomeLimpo = orgName.replace(/^\s*BLS Barber( Pro| Exclusive)?\s*[-–—·:]\s*/i, '').trim() || orgName
  const semWhats = d.clientes.filter((c) => c.ativo && !c.telefone).length

  return (
    <div className={`gestao g-layout${minimizado ? ' g-min' : ''}${menuAberto ? ' g-menu-open' : ''}`}>
      <aside className="g-side" aria-label="Menu da gestão">
        <div className="g-side-head">
          <Selo className="g-mark g-mark-sm g-mark-img" />
          <span className="g-side-title">Gestão</span>
          <button className="g-icon g-only-desktop" onClick={() => minimizar(!minimizado)} aria-label={minimizado ? 'Expandir menu' : 'Minimizar menu'} title={minimizado ? 'Expandir menu' : 'Minimizar menu'}>{minimizado ? '»' : '«'}</button>
          <button className="g-icon g-only-mobile" onClick={() => setMenuAberto(false)} aria-label="Fechar menu">×</button>
        </div>
        <nav className="g-menu" aria-label="Telas de gestão">
          {voltar && <a className="g-home" href={voltar} title="Voltar ao app" aria-label="Voltar ao app"><span className="g-ico" aria-hidden="true">⌂</span><span className="g-txt">Voltar ao app</span></a>}
          {PRINCIPAIS.filter((t) => permitidas.includes(t)).map((t) => (
            <button key={t} className={telaAtual === t ? 'active' : ''} aria-current={telaAtual === t ? 'page' : undefined} aria-label={t} title={t} onClick={() => ctx.go(t)}><span className="g-ico" aria-hidden="true">{ICONES[t]}</span><span className="g-txt">{t}</span></button>
          ))}
          <div className="g-sep" role="presentation"><span className="g-txt">Financeiro e relatórios</span></div>
          {FINANCEIRO.filter((t) => permitidas.includes(t)).map((t) => {
            const rot = papel === 'barber' && t === 'Comissões' ? 'Minhas comissões' : t
            return <button key={t} className={telaAtual === t ? 'active' : ''} aria-current={telaAtual === t ? 'page' : undefined} aria-label={rot} title={rot} onClick={() => ctx.go(t)}><span className="g-ico" aria-hidden="true">{ICONES[t]}</span><span className="g-txt">{rot}</span></button>
          })}
        </nav>
      </aside>
      <div className="g-scrim" onClick={() => setMenuAberto(false)} aria-hidden="true" />
      <main>
        <div className="g-topbar">
          <button className="g-only-mobile" onClick={() => setMenuAberto(true)} aria-label="Abrir menu" aria-expanded={menuAberto}>☰ Menu</button>
          <button onClick={() => { const h = [...historico]; const t = h.pop(); if (t) { setHistorico(h); setTelaBruta(t); setMsg({ s: '', erro: false }) } else if (voltar) location.href = voltar }} disabled={!historico.length && !voltar} aria-label="Voltar">← Voltar</button>
          <span className="g-crumb">{telaAtual}</span>
          {nuvem && nuvem !== 'off' && <span className={`g-nuvem g-nuvem-${nuvem}`} role="status" title={st.getEstado().nuvemErro}>{NUVEM[nuvem]}</span>}
          {avisos && <div className="topbar-acoes">{avisos}</div>}
        </div>
        {!producao && <div className="g-banner">{modo === 'demo'
          ? <>Versão piloto com dados fictícios. Para cadastrar a sua barbearia, use <b>Começar do zero</b> em Config.</>
          : <>Versão piloto. Os dados ficam só neste aparelho e a sincronização com o Google Sheets é simulada.</>}</div>}
        <header className="g-brand"><Selo className="g-mark g-mark-img" /><div><h1>{appNome} – {nomeLimpo}</h1><small>{appNome} · Gestão</small></div></header>
        <div className="g-actions g-mode">
          {!producao && <label className="g-label" style={{ minWidth: 190 }}>Ver como
            <select value={papel} onChange={(e) => { setPapel(e.target.value as Papel); setRo(false); setTela('Agenda') }}>
              <option value="owner">Proprietário</option><option value="admin">Administrador</option>{equipe && <option value="barber">Barbeiro ({nome(d.barbeiros, eu)})</option>}
            </select>
          </label>}
          {papel !== 'barber' && <button onClick={() => { setRo(!ro); ctx.say(!ro ? 'Consulta: somente leitura.' : '') }} aria-pressed={ro}>{ro ? 'Voltar à gestão' : 'Ver consulta do dono'}</button>}
        </div>
        {st.getEstado().appErro && <p className="g-status err">{st.getEstado().appErro}</p>}
        <p className={`g-status${msg.erro ? ' err' : ''}`} role="status" aria-live="polite">{msg.s}</p>
        {telaAtual === 'Agenda' && !ro && papel !== 'barber' && semWhats > 0 && <button className="g-alert" onClick={() => ctx.go('Clientes')}>{semWhats} clientes sem WhatsApp</button>}
        <section aria-label="Área de trabalho">{conteudo[telaAtual]()}</section>
        <Modal title="WhatsApp para o cliente" open={!!posComanda} onClose={() => { setPosComanda(null); if (posComanda) ctx.voltarApp?.() }}>
          {posComanda && <PosComanda clienteId={posComanda} fechar="Agora não" onClose={() => { setPosComanda(null); ctx.voltarApp?.() }} />}
        </Modal>
        <footer className="g-foot">{appNome} · Gestão</footer>
      </main>
    </div>
  )
}

// ---------------- Agenda ----------------
function Agenda({ ctx }: { ctx: Ctx }) {
  const { d, day, ro, papel, eu } = ctx
  const [barb, setBarb] = useState(papel === 'barber' ? eu : d.barbeiros[0]?.id ?? '')
  const [sel, setSel] = useState<string | null>(null)
  const [book, setBook] = useState<{ hora: string; id?: string; encaixe?: boolean } | null>(null)
  const [cancelar, setCancelar] = useState<string | null>(null)
  const cfg = d.config
  const hd = st.horarioDoDia(day, d)
  const ini = minutos(hd.inicio), turnos = st.turnosDoDia(hd).map((t) => ({ ini: minutos(t.inicio), fim: minutos(t.fim) }))
  // Intervalo entre turnos: aparece como uma linha só, no lugar dos horários livres.
  const intervalos = new Map(turnos.slice(1).map((t, i) => [turnos[i].fim, t.ini]))
  const ativos = d.barbeiros.filter((b) => b.ativo)
  if (!ativos.some((b) => b.id === barb) && ativos[0] && papel !== 'barber') setBarb(ativos[0].id)
  const doDia = d.agenda.filter((x) => x.data === day && x.barbeiroId === barb && x.status !== 'Cancelado')
  const tempos = new Set<number>(doDia.flatMap((x) => [minutos(x.hora), minutos(x.hora) + x.duracaoMin]))
  for (const n of intervalos.keys()) tempos.add(n)
  for (const t of turnos) for (let i = t.ini; i < t.fim; i += cfg.agendaIntervalo) tempos.add(i)
  // Encaixe pode começar fora do expediente: o início de todo agendamento sempre aparece.
  const inicios = new Set(doDia.map((x) => minutos(x.hora)))
  const lista = [...tempos].filter((x) => turnos.some((t) => x >= t.ini && x < t.fim) || intervalos.has(x) || inicios.has(x)).sort((a, b) => a - b)

  return (
    <>
      <h2>Agenda</h2>
      <DateBar day={day} setDay={(s) => { ctx.setDay(s); setSel(null) }} hoje={ctx.hoje} />
      {!ativos.length && <p className="g-evidence">Cadastre {cfg.perfil === 'equipe' ? 'os barbeiros' : 'você como barbeiro'} e os serviços em <button onClick={() => ctx.go('Config')}>Config</button> para usar a agenda.</p>}
      {!hd.aberto && <p className="g-evidence">Fechado neste dia. O horário de atendimento fica em Config.</p>}
      {papel !== 'barber' && ativos.length > 1 && (
        <div className="g-chips" style={{ marginBottom: 10 }}>
          {ativos.map((b) => <button key={b.id} className={barb === b.id ? 'active' : ''} onClick={() => setBarb(b.id)}>{b.nome}</button>)}
        </div>
      )}
      {!ro && ativos.length > 0 && <button className="g-encaixe" onClick={() => setBook({ hora: hh(ini), encaixe: true })}>Encaixe</button>}
      <p className="g-sub">Horários por dia · toque no agendamento para editar, abrir a comanda ou cancelar. Pedidos feitos pelo app do cliente aparecem aqui sem mudar o fluxo de agendamento.</p>
      {lista.map((n) => {
        const hits = doDia.filter((x) => minutos(x.hora) === n)
        if (hits.length) return hits.map((hit) => {
          const c = d.comandas.find((x) => x.agendamentoId === hit.id && x.status === 'finalizada')
          const aberta = d.comandas.some((x) => x.agendamentoId === hit.id && x.status === 'aberta')
          const saldo = calc.saldoCliente(d, hit.clienteId)
          const fora = st.motivoForaDoApp(hit)
          const servs = hit.servicos.map((s) => nome(d.catalogo, s)).join(' + ') || 'Serviço não informado'
          return (
            <div key={hit.id}>
              <div className={`g-slot booked${hit.status === 'Feito' ? ' feito' : hit.status === 'Solicitado' ? ' solicitado' : ''}${hit.encaixe ? ' encaixe' : ''}`} onClick={() => setSel(sel === hit.id ? null : hit.id)}>
                <time>{hh(n)}</time>
                <button aria-expanded={sel === hit.id}>
                  {nome(d.clientes, hit.clienteId)}{hit.encaixe && <span className="g-tag-encaixe">Encaixe</span>}
                  <small>{servs}{c ? ` · ${money(calc.totalComanda(c))} · ${c.pagamento}` : ` · ${hit.duracaoMin} min`}{aberta ? ' · comanda aberta' : ''}<br />até {hh(n + hit.duracaoMin)}{hit.origem === 'app do cliente' ? ' · pelo app' : ''}{hit.endereco ? ` · ${hit.endereco}` : ''}</small>
                </button>
                <span className={`g-badge ${hit.status === 'Feito' ? 'done' : ''}`}>{hit.status.toLowerCase()}</span>
              </div>
              {fora && <p className="g-status err" role="alert">{fora}</p>}
              {sel === hit.id && (
                <div className="g-detail">
                  <b className={saldo < 0 ? 'g-neg' : saldo > 0 ? 'g-pos' : ''}>Saldo do cliente: {money(saldo)}</b>
                  <div className="g-sub">{servs} · {hit.duracaoMin} min · {hit.hora} até {hh(n + hit.duracaoMin)} <SyncBadge s={hit.sync} /></div>
                  {!ro && (
                    <div className="g-actions">
                      {hit.status === 'Solicitado' && <button className="g-primary" onClick={() => tentar(ctx, () => st.confirmarAgendamento(hit.id), 'Agendamento confirmado.')}>Confirmar</button>}
                      <button onClick={() => ctx.abrirComanda({ agendamentoId: hit.id, reabrir: true })}>{c ? 'Reabrir comanda' : 'Abrir comanda'}</button>
                      {!c && <button onClick={() => setBook({ hora: hit.hora, id: hit.id, encaixe: hit.encaixe })}>Editar agendamento</button>}
                      {!c && <button className="g-danger" onClick={() => setCancelar(hit.id)}>Cancelar</button>}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })
        const hold = doDia.find((x) => n > minutos(x.hora) && n < minutos(x.hora) + x.duracaoMin)
        if (hold) return <div key={n} className="g-slot held"><time>{hh(n)}</time><small>Ocupado até {hh(minutos(hold.hora) + hold.duracaoMin)}</small></div>
        const volta = intervalos.get(n)
        if (volta !== undefined) return <div key={n} className="g-slot held"><time>{hh(n)}</time><span>Intervalo até {hh(volta)}</span></div>
        return ro
          ? <div key={n} className="g-slot held"><time>{hh(n)}</time><span>Livre</span></div>
          : <button key={n} className="g-slot free" onClick={() => setBook({ hora: hh(n) })}><time>{hh(n)}</time><span>Livre</span><b>+</b></button>
      })}
      <Modal title={book?.id ? 'Remarcar horário' : book?.encaixe ? 'Encaixe' : 'Novo agendamento'} open={!!book} onClose={() => setBook(null)}>
        {book && <BookForm ctx={ctx} hora={book.hora} id={book.id} barbeiroId={barb} encaixe={!!book.encaixe} onEncaixe={() => setBook({ ...book, encaixe: true })} onDone={() => setBook(null)} />}
      </Modal>
      <Modal title="Cancelar agendamento" open={!!cancelar} onClose={() => setCancelar(null)}>
        <p>O horário será liberado. O registro continua no histórico como cancelado.</p>
        <button className="g-danger" onClick={() => { if (tentar(ctx, () => st.cancelarAgendamento(cancelar!), 'Agendamento cancelado.')) setCancelar(null) }}>Confirmar cancelamento</button>
      </Modal>
    </>
  )
}

function BookForm({ ctx, hora, id, barbeiroId, encaixe, onEncaixe, onDone }: { ctx: Ctx; hora: string; id?: string; barbeiroId: string; encaixe: boolean; onEncaixe: () => void; onDone: () => void }) {
  const { d } = ctx
  const x = d.agenda.find((a) => a.id === id)
  const [data, setData] = useState(x?.data ?? ctx.day)
  const [h, setH] = useState(hora)
  const [cli, setCli] = useState(x?.clienteId ?? '')
  const [serv, setServ] = useState(x?.servicos[0] ?? '')
  const [dur, setDur] = useState(x?.duracaoMin ?? 30)
  const [barb, setBarb] = useState(x?.barbeiroId ?? barbeiroId)
  const [end, setEnd] = useState(x?.endereco ?? '')
  const [novo, setNovo] = useState({ nome: '', tel: '' })
  const regioes = st.getEstado().regioes ?? []
  const regiaoDe = (clienteId: string) => { const c = d.clientes.find((y) => y.id === clienteId); return acharRegiao(regioes, c?.bairro, c?.cidade)?.id ?? '' }
  const [reg, setReg] = useState('')
  const regiao = regioes.find((r) => r.id === reg)
  const servico = d.catalogo.find((c) => c.id === serv)
  const comAjuste = precosComAjuste(regiao, [servico?.preco ?? 0])[0]
  const [erro, setErro] = useState('')
  const domicilio = d.config.perfil === 'domicilio'
  const doApp = !!x?.appIds?.length // agendamento que já está no app: muda data, hora, duração e status
  return (
    <>
      {encaixe && <p className="g-evidence">Encaixe: entra na agenda mesmo se o horário já estiver ocupado ou bloqueado.</p>}
      {doApp && <p className="g-sub">Este agendamento está no app: aqui você muda o dia, o horário e a duração. Para trocar o cliente ou o serviço, cancele e agende de novo.</p>}
      <div className="g-grid2"><DateField label="Data" value={data} onChange={setData} /><Field label="Hora"><input type="time" value={h} onChange={(e) => setH(e.target.value)} /></Field></div>
      <Field label="Cliente"><select disabled={doApp} value={cli} onChange={(e) => { setCli(e.target.value); setReg(regiaoDe(e.target.value)); const c = d.clientes.find((y) => y.id === e.target.value); if (c?.endereco && !end) setEnd(c.endereco) }}>{options([{ v: '__novo', l: '+ Cliente novo' }, ...opcoesCliente(d, x?.clienteId)], 'Selecionar')}</select></Field>
      {cli === '__novo' && <div className="g-grid2"><Field label="Nome do cliente"><input value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></Field><Field label="WhatsApp"><input inputMode="tel" value={novo.tel} onChange={(e) => setNovo({ ...novo, tel: e.target.value })} /></Field></div>}
      {d.config.perfil === 'equipe' && d.barbeiros.filter((b) => b.ativo).length > 1 && ctx.papel !== 'barber' && <Field label="Barbeiro"><select value={barb} onChange={(e) => setBarb(e.target.value)}>{options(d.barbeiros.filter((b) => b.ativo).map((b) => ({ v: b.id, l: b.nome })))}</select></Field>}
      {domicilio && <Field label="Endereço do atendimento"><input value={end} onChange={(e) => setEnd(e.target.value)} placeholder="Rua, número, bairro" /></Field>}
      {domicilio && !doApp && regioes.length > 0 && <Field label="Cidade do atendimento"><select value={reg} onChange={(e) => setReg(e.target.value)}>{options(regioes.map((r) => ({ v: r.id, l: `${nomeRegiao(r)} · ${rotuloAjuste(r.adjustment_type, r.adjustment_value)}` })), 'Preço normal')}</select></Field>}
      <Field label="Serviço"><select disabled={doApp} value={serv} onChange={(e) => { setServ(e.target.value); const s = d.catalogo.find((c) => c.id === e.target.value); if (s?.duracaoMin) setDur(s.duracaoMin) }}>
        {options(d.catalogo.filter((c) => c.tipo === 'Serviço' && c.ativo).map((c) => ({ v: c.id, l: c.nome })), '')}</select></Field>
      {regiao?.adjustment_type && servico && <p className="g-evidence">Valor em {nomeRegiao(regiao)}: {money(comAjuste)}</p>}
      <Field label="Duração (min)"><input type="number" min={15} step={15} value={dur} onChange={(e) => setDur(Number(e.target.value))} /></Field>
      <p className="g-sub" role="alert">{erro}</p>
      {!id && !encaixe && /sobrepõe|não abre/.test(erro) && <button className="g-encaixe" onClick={() => { onEncaixe(); setErro('') }}>Fazer como encaixe</button>}
      <button className={encaixe ? 'g-encaixe' : 'g-primary'} onClick={() => {
        try {
          const sv = x && x.servicos[0] === serv ? x.servicos : serv ? [serv] : []
          if (domicilio && !end.trim()) throw new st.ErroGestao('Informe o endereço do atendimento.')
          const ag = { id, data, hora: h, clienteId: cli, barbeiroId: barb, servicos: sv, duracaoMin: dur, endereco: domicilio ? end.trim() : undefined, ...(regiao?.adjustment_type && servico ? { regiao: { id: regiao.id, nome: nomeRegiao(regiao), tipo: regiao.adjustment_type, ajuste: Number(regiao.adjustment_value), valor: comAjuste, servico: servico.id } } : {}), ...(encaixe ? { encaixe: true } : {}) }
          st.conferirAgendamento(ag, cli === '__novo' ? novo.tel : undefined) // antes de cadastrar o cliente novo, para não repetir o cadastro a cada tentativa
          st.salvarAgendamento({ ...ag, clienteId: cli === '__novo' ? st.salvarCliente({ nome: novo.nome, telefone: novo.tel, endereco: domicilio ? end : '' }) : cli })
          ctx.setDay(data); ctx.say('Horário salvo.'); onDone()
        } catch (e) { setErro(st.ErroMsg(e)) }
      }}>Salvar na agenda</button>
    </>
  )
}

// ---------------- Comanda ----------------
/** Formulário da comanda a partir da comanda já gravada ou, sem ela, do agendamento. */
export function formDaComanda(d: Dados, a: Dados['agenda'][number] | undefined, c: Dados['comandas'][number] | undefined, day: string, barbeiroPadrao: string): st.FormComanda {
  const usos = c ? d.usosPacote.filter((u) => u.comandaId === c.id && u.status === 'ativo') : []
  // pagou só uma parte: mantém o valor pago (em branco = pagou tudo)
  const parcial = !!c && !calc.semDinheiro(c.pagamento) && c.pago > 0 && c.pago < calc.totalComanda(c)
  return {
    // O id nasce com o formulário: o visagismo é gravado com ele antes de a comanda ser finalizada.
    id: c?.id ?? st.novoId('cmd'), agendamentoId: c?.agendamentoId ?? a?.id ?? null, data: c?.data ?? a?.data ?? day, hora: c?.hora ?? a?.hora ?? '',
    clienteId: c?.clienteId ?? a?.clienteId ?? '', barbeiroId: c?.barbeiroId ?? a?.barbeiroId ?? barbeiroPadrao,
    itens: c ? c.itens.map((i) => ({ id: i.id, itemId: i.itemId, valor: c.pagamento === 'Pacote' && i.tipo === 'Serviço' ? 0 : i.valor }))
      : a?.servicos.length ? a.servicos.map((s, i) => ({ id: st.novoId('ci'), itemId: s, valor: st.precoNaRegiao(a, s, d.catalogo.find((x) => x.id === s)?.preco ?? 0, i === 0) }))
        : [{ ...st.novoItemForm(), tipo: 'Serviço' }],
    pagamento: c?.pagamento ?? '', pagoInformado: parcial ? c!.pago : '', recebidoEm: c?.recebidoEm ?? a?.data ?? day,
    pacoteId: c?.pacoteId ?? null, usoPacote: usos.length > 1 ? 'ambos' : usos[0]?.tipo ?? 'cabelo',
    regiaoId: c?.regiaoId ?? a?.regiao?.id ?? '',
  }
}

/** Encontra a comanda pelo número (o que aparece na saída da taxa) ou pelo cliente. O barbeiro só vê as dele. */
function BuscaComanda({ ctx }: { ctx: Ctx }) {
  const { d, papel, eu } = ctx
  const [busca, setBusca] = useState('')
  const [recentes, setRecentes] = useState(false)
  const minhas = papel === 'barber' ? { ...d, comandas: d.comandas.filter((c) => c.barbeiroId === eu) } : d
  const lista = busca.trim() || recentes ? calc.buscarComandas(minhas, busca) : []
  return (
    <div className="g-box" role="search">
      <div className="g-inline" style={{ marginTop: 0 }}>
        <input type="search" aria-label="Buscar comanda" placeholder="Número da comanda ou cliente" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <button aria-expanded={recentes} onClick={() => setRecentes(!recentes)}>{recentes ? 'Ocultar comandas' : 'Ver comandas'}</button>
      </div>
      {lista.map((c) => (
        <div className="g-record" key={c.id}>
          <button onClick={() => { setBusca(''); setRecentes(false); ctx.abrirComanda({ comandaId: c.id }) }}>{numCmd(c)} · {nome(d.clientes, c.clienteId)}<small>{br(c.data)}{c.pagamento ? ` · ${c.pagamento}` : ''} · {c.status}</small></button>
          <b className="g-money">{money(calc.totalComanda(c))}</b>
        </div>
      ))}
      {busca.trim() && !lista.length && <p className="g-sub">Nenhuma comanda encontrada para “{busca.trim()}”.</p>}
      {recentes && !busca.trim() && !lista.length && <p className="g-sub">Ainda não há comandas.</p>}
    </div>
  )
}

export type { Ctx as CtxGestao }
export function ComandaTela({ ctx, form, setForm }: { ctx: Ctx; form: st.FormComanda; setForm: (f: st.FormComanda | null) => void }) {
  const { d, papel } = ctx
  const set = (p: Partial<st.FormComanda>) => setForm({ ...form, ...p })
  const total = calc.round2(form.itens.reduce((a, i) => a + (Number(i.valor) || 0), 0))
  const pagoEf = calc.pagoEfetivo(form.pagamento, form.pagoInformado, total)
  const pacotes = d.pacotes.filter((p) => p.clienteId === form.clienteId && p.status === 'Ativo')
  const editando = !!form.id && d.comandas.some((c) => c.id === form.id)
  const atual = d.comandas.find((c) => c.id === form.id)
  const [salvando, setSalvando] = useState(false)
  const vis = useVisagismo(ctx.orgId, d, form)
  const falta = [...st.faltaParaFinalizar(form), ...vis.falta]
  const semDinheiro = calc.semDinheiro(form.pagamento)
  const [cancel, setCancel] = useState(false)
  const [motivo, setMotivo] = useState('')
  const tipoDe = (itemId: string) => d.catalogo.find((c) => c.id === itemId)?.tipo
  const pacote = form.pagamento === 'Pacote'
  // Dentro do pacote o serviço fica zerado; ao sair do Pacote, volta o preço do catálogo.
  // No Exclusive, o preço já vem com o ajuste da região do agendamento.
  const agendado = d.agenda.find((x) => x.id === form.agendamentoId)
  const regioes = st.getEstado().regioes ?? []
  const regiao = st.regiaoDaComanda(form, agendado)
  /** Troca a cidade e refaz o preço dos serviços pela tabela; produtos e gorjeta não mudam. */
  const comRegiao = (regiaoId: string): Partial<st.FormComanda> => {
    const servicos = form.itens.filter((i) => tipoDe(i.itemId) === 'Serviço')
    const precos = precosComAjuste(regioes.find((r) => r.id === regiaoId), servicos.map((i) => d.catalogo.find((c) => c.id === i.itemId)!.preco))
    return { regiaoId, itens: pacote ? form.itens : form.itens.map((i) => { const k = servicos.indexOf(i); return k < 0 ? i : { ...i, valor: precos[k] } }) }
  }
  /** O cliente novo traz a cidade do cadastro dele; na mesma cidade, os valores ficam como estão. */
  const mudarCliente = (clienteId: string) => {
    const c = d.clientes.find((x) => x.id === clienteId)
    const nova = acharRegiao(regioes, c?.bairro, c?.cidade)?.id ?? ''
    const ajusta = (id: string) => (regioes.find((r) => r.id === id)?.adjustment_type ? id : '')
    set({ clienteId, pacoteId: null, ...(!regioes.length || nova === (form.regiaoId ?? '') ? {} : ajusta(nova) === ajusta(form.regiaoId ?? '') ? { regiaoId: nova } : comRegiao(nova)) })
  }
  const precoDe = (itemId: string, noPacote: boolean, i: number) => {
    const c = d.catalogo.find((x) => x.id === itemId)
    if (c?.tipo !== 'Serviço') return c?.preco ?? 0
    return noPacote ? 0 : st.precoNaRegiao({ regiao }, itemId, c.preco, i === form.itens.findIndex((x) => (tipoDe(x.itemId) ?? x.tipo ?? 'Serviço') === 'Serviço'))
  }
  const mudarForma = (p: Pagamento) => set({
    pagamento: p, ...(calc.semDinheiro(p) ? { pagoInformado: '' as const } : {}),
    itens: (p === 'Pacote') === pacote ? form.itens : form.itens.map((i, k) => (i.itemId && tipoDe(i.itemId) === 'Serviço' ? { ...i, valor: precoDe(i.itemId, p === 'Pacote', k) } : i)),
  })
  const noFiado = semDinheiro ? (form.pagamento === 'Fiado' ? total : 0) : Math.max(0, calc.round2(total - pagoEf))
  /** Guarda o visagismo pendente. Se falhar, avisa e fica na comanda com tudo preenchido. */
  const salvarVisagismo = async (falhou: string) => {
    if (!vis.mudou) return true
    setSalvando(true); ctx.say('Salvando o visagismo…')
    try { await vis.salvar(); return true } catch (e) { ctx.say(`${falhou}: ${errorMessage(e)}`, true); return false } finally { setSalvando(false) }
  }
  const add = (tipo: 'Serviço' | 'Produto' | 'Gorjeta') => set({ itens: [...form.itens, { ...st.novoItemForm(), tipo }] })

  return (
    <>
      <h2>{atual ? numCmd(atual) : 'Comanda'}</h2>
      <p className="g-sub">{ctx.voltarApp && atual?.numero ? `${numCmd(atual)}. ` : ''}{editando ? 'Edição de registro existente · não cria uma nova venda.' : 'Data do atendimento e data de recebimento são separadas.'} {atual && <SyncBadge s={atual.sync} erro={atual.syncErro} />}</p>
      <div className="g-grid3">
        <DateField label="Data do atendimento" value={form.data} onChange={(v) => set({ data: v })} />
        <Field label="Hora"><input type="time" value={form.hora} onChange={(e) => set({ hora: e.target.value })} /></Field>
        {d.config.perfil === 'equipe' && <Field label="Barbeiro">
          <select value={form.barbeiroId} disabled={papel === 'barber'} onChange={(e) => set({ barbeiroId: e.target.value })}>{options(d.barbeiros.filter((b) => b.ativo).map((b) => ({ v: b.id, l: b.nome })))}</select>
        </Field>}
      </div>
      <Field label="Cliente"><select value={form.clienteId} onChange={(e) => mudarCliente(e.target.value)}>{options(opcoesCliente(d, form.clienteId), '')}</select></Field>
      {regioes.length > 0 && <Field label="Cidade do atendimento"><select value={form.regiaoId ?? ''} onChange={(e) => set(comRegiao(e.target.value))}>
        {options([...regioes.map((r) => ({ v: r.id, l: `${nomeRegiao(r)} · ${rotuloAjuste(r.adjustment_type, r.adjustment_value)}` })),
          ...(regiao?.id && !regioes.some((r) => r.id === regiao.id) ? [{ v: regiao.id, l: regiao.nome }] : [])], 'Preço normal')}
      </select></Field>}
      <div>
        {form.itens.map((it, i) => {
          const tipo = tipoDe(it.itemId) ?? it.tipo ?? 'Serviço'
          return (
            <div className="g-item" key={it.id}>
              <Field label={tipo}>
                <select aria-label={tipo} value={it.itemId} onChange={(e) => { const itens = [...form.itens]; itens[i] = { ...it, itemId: e.target.value, valor: precoDe(e.target.value, pacote, i) }; set({ itens }) }}>
                  {options(d.catalogo.filter((c) => c.tipo === tipo && (c.ativo || c.id === it.itemId)).map((c) => ({ v: c.id, l: c.nome })), '')}
                </select>
              </Field>
              <Field label="Valor (R$)"><input type="number" min={0} step=".01" disabled={pacote && tipo === 'Serviço'} value={pacote && tipo === 'Serviço' ? 0 : it.valor} onChange={(e) => { const itens = [...form.itens]; itens[i] = { ...it, valor: e.target.value === '' ? '' : Number(e.target.value) }; set({ itens }) }} /></Field>
              <button aria-label="Remover item" onClick={() => set({ itens: form.itens.filter((_, j) => j !== i) })}>×</button>
            </div>
          )
        })}
      </div>
      <div className="g-actions"><button onClick={() => add('Serviço')}>+ serviço</button><button onClick={() => add('Produto')}>+ produto</button><button onClick={() => add('Gorjeta')}>+ gorjeta</button></div>
      {regiao && !pacote && <p className="g-evidence">{avisoRegiao(regiao.fora ? { outside: true } : { name: regiao.nome, type: regiao.tipo ?? undefined, value: regiao.ajuste })}</p>}
      <VisagismoComanda v={vis} ocupado={salvando} say={ctx.say} />
      <Metrics items={[['Total', total], ['Pago efetivo', pagoEf], ['Fica no fiado', noFiado]]} />
      <div className="g-grid2">
        <Field label="Forma de pagamento"><select value={form.pagamento} onChange={(e) => mudarForma(e.target.value as Pagamento)}>{options(formas(d, 'todas', form.pagamento).map((p) => ({ v: p, l: p })), '')}</select></Field>
        <Field label="Valor pago (R$)"><input type="number" min={0} step=".01" placeholder="Em branco = total" disabled={semDinheiro} value={form.pagoInformado} onChange={(e) => set({ pagoInformado: e.target.value === '' ? '' : Number(e.target.value) })} /></Field>
      </div>
      {form.pagamento === 'Pacote' && (
        <div className="g-grid2">
          <Field label="Pacote do cliente"><select value={form.pacoteId ?? ''} onChange={(e) => set({ pacoteId: e.target.value || null })}>
            {options(pacotes.map((p) => { const s = calc.saldoPacote(d, p.id); return { v: p.id, l: `${p.nome} · restam ${s.restamCabelo} cabelo / ${s.restamBarba} barba` } }), pacotes.length ? 'Selecionar' : 'Cliente sem pacote ativo')}
          </select></Field>
          <Field label="Desconta do pacote"><select value={form.usoPacote} onChange={(e) => set({ usoPacote: e.target.value as st.UsoCredito })}><option value="cabelo">Cabelo</option><option value="barba">Barba</option><option value="ambos">Cabelo e barba</option></select></Field>
        </div>
      )}
      {!semDinheiro && <DateField label="Recebido em" value={form.recebidoEm} onChange={(v) => set({ recebidoEm: v })} />}
      <PreviaTaxa valor={pagoEf} data={form.recebidoEm} taxa={calc.taxaDaForma(d, form.pagamento, atual)} />
      {form.pagamento === 'Fiado' && <p className="g-sub">Fiado não entra no caixa: fica em A receber até a entrada de saldo do cliente. Se ele pagou uma parte, escolha a forma dessa parte e informe o valor pago.</p>}
      {!semDinheiro && form.pagamento && noFiado > 0 && <p className="g-evidence">{pagoEf > 0 ? `${money(pagoEf)} em ${form.pagamento} e ${money(noFiado)} no fiado` : `${money(noFiado)} no fiado`}: o saldo do cliente fica negativo até ele pagar.</p>}
      {semDinheiro && form.pagamento !== 'Fiado' && <p className="g-sub">{form.pagamento} não entra no caixa como dinheiro{form.pagamento === 'Pacote' ? ': o serviço fica zerado e só desconta a quantidade, porque o pacote já foi pago na venda' : ''}.</p>}
      {falta.length > 0 && <p className="g-status err" role="alert">Para finalizar, falta: {falta.join('; ')}.</p>}
      <div className="g-actions">
        {form.agendamentoId && <button className="g-primary" disabled={salvando} onClick={async () => {
          let id: string
          try { id = st.salvarComandaAberta(form) } catch (e) { ctx.say(st.ErroMsg(e), true); return }
          if (!(await salvarVisagismo('A comanda foi salva, mas o visagismo não'))) return
          if (ctx.voltarApp) { setSalvando(true); ctx.say('Salvando…'); await st.enviarAgora(); setSalvando(false); ctx.voltarApp(); return }
          setForm({ ...form, id }); ctx.setDay(form.data); ctx.go('Agenda')
          ctx.say('Comanda salva na agenda. Ela continua aberta até você finalizar.')
        }}>{salvando ? 'Salvando…' : 'Salvar na agenda'}</button>}
        <button className={form.agendamentoId ? '' : 'g-primary'} disabled={falta.length > 0 || salvando} onClick={async () => {
          // As fotos são obrigatórias: a venda só fecha depois que elas estão guardadas.
          if (!(await salvarVisagismo('A comanda não foi finalizada porque o visagismo não foi salvo'))) return
          let id: string
          try { id = st.finalizarComanda(form) } catch (e) { ctx.say(st.ErroMsg(e), true); return }
          if (ctx.voltarApp) { setSalvando(true); ctx.say('Salvando…'); await st.enviarAgora(); setSalvando(false); ctx.finalizou(form.clienteId); return } // conclui no app; ao fechar, volta à agenda
          setForm({ ...form, id }); ctx.setDay(form.data); ctx.go('Agenda')
          ctx.say(editando ? 'Mesma comanda atualizada, sem nova venda.' : `${numCmd(st.getEstado().dados.comandas.find((c) => c.id === id))} gravada.`)
          ctx.finalizou(form.clienteId)
        }}>Finalizar comanda</button>
        {editando && atual && atual.status !== 'cancelada' && <button className="g-danger" onClick={() => setCancel(true)}>Cancelar comanda</button>}
      </div>
      <p className="g-sub">{form.agendamentoId ? 'Salvar na agenda guarda a comanda aberta (sem pagamento). ' : ''}Finalizar comanda fecha a venda: precisa de cliente, item, valor aplicável e pagamento. Pacote, Parceria e Presente aceitam total zero.</p>
      <Modal title="Cancelar comanda" open={cancel} onClose={() => setCancel(false)}>
        <p>A comanda sai dos totais, mas continua no histórico com o motivo. Créditos de pacote e baixas de estoque dela são estornados.</p>
        <Field label="Motivo"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Field>
        <button className="g-danger" onClick={() => { if (tentar(ctx, () => st.cancelarComanda(form.id!, motivo), '')) { setCancel(false); ctx.go('Caixa'); ctx.say('Comanda cancelada. O registro fica no histórico.') } }}>Confirmar cancelamento</button>
      </Modal>
    </>
  )
}

// ---------------- Clientes ----------------
/** Opções de cliente: os visíveis e o que já está escolhido, mesmo se foi excluído depois. */
const opcoesCliente = (d: Dados, atual?: string) => {
  const ids = new Set(calc.clientesVisiveis(d).map((c) => c.id))
  return d.clientes.filter((c) => ids.has(c.id) || c.id === atual).map((c) => ({ v: c.id, l: c.nome + (c.excluido ? ' (excluído)' : '') }))
}
function Clientes({ ctx }: { ctx: Ctx }) {
  const { d, ro, papel } = ctx
  const [q, setQ] = useState('')
  const [ordem, setOrdem] = useState<'nome' | 'saldo'>('nome')
  const [aberto, setAberto] = useState<string | null>(null)
  const [novo, setNovo] = useState(false)
  const linhas = useMemo(() => calc.diario(d), [d])
  const lista = calc.clientesVisiveis(d, linhas).filter((c) => c.nome.toLowerCase().includes(q.toLowerCase()))
    .map((c) => ({ c, s: calc.saldoCliente(d, c.id, linhas) }))
    .sort((a, b) => (ordem === 'saldo' ? a.s - b.s : a.c.nome.localeCompare(b.c.nome, 'pt-BR')))
  const podeEditar = !ro
  return (
    <>
      <h2>Clientes</h2>
      <Field label="Buscar nome"><input type="search" value={q} placeholder="Buscar nome" onChange={(e) => setQ(e.target.value)} /></Field>
      <div className="g-chips"><button className={ordem === 'nome' ? 'active' : ''} onClick={() => setOrdem('nome')}>Nome</button><button className={ordem === 'saldo' ? 'active' : ''} onClick={() => setOrdem('saldo')}>Saldo</button>{podeEditar && <button onClick={() => setNovo(true)}>+ cliente</button>}</div>
      <p className="g-sub">{lista.length} clientes</p>
      {lista.map(({ c, s }) => (
        <div className="g-record" key={c.id}>
          <button onClick={() => setAberto(c.id)}>{c.nome}<small>{c.excluido ? 'Excluído no app, com saldo ou pacote em aberto · ' : ''}{c.telefone || 'Sem WhatsApp'} · <SyncBadge s={c.sync} /></small></button>
          <strong className={`g-money ${s < 0 ? 'g-neg' : s > 0 ? 'g-pos' : ''}`}>{money(s)}</strong>
        </div>
      ))}
      {!lista.length && <p className="g-sub">Nenhum nome encontrado.</p>}
      <Modal title="Cliente" open={!!aberto} onClose={() => setAberto(null)}>{aberto && <FichaCliente ctx={ctx} id={aberto} podeMovimentar={podeEditar && papel !== 'barber'} podeEditar={podeEditar} />}</Modal>
      <Modal title="Novo cliente" open={novo} onClose={() => setNovo(false)}>{novo && <ClienteForm ctx={ctx} onDone={() => setNovo(false)} />}</Modal>
    </>
  )
}

function ClienteForm({ ctx, id, onDone }: { ctx: Ctx; id?: string; onDone: () => void }) {
  const c = ctx.d.clientes.find((x) => x.id === id)
  const [n, setN] = useState(c?.nome ?? '')
  const [t, setT] = useState(c?.telefone ?? '')
  const [f, setF] = useState({ email: c?.email ?? '', endereco: c?.endereco ?? '', observacoes: c?.observacoes ?? '' })
  return (
    <>
      <Field label="Nome"><input value={n} onChange={(e) => setN(e.target.value)} /></Field>
      <Field label="Telefone / WhatsApp"><input value={t} inputMode="tel" placeholder="(00) 00000-0000" onChange={(e) => setT(e.target.value)} /></Field>
      <Field label="E-mail (opcional)"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label={ctx.d.config.perfil === 'domicilio' ? 'Endereço' : 'Endereço (opcional)'}><input value={f.endereco} onChange={(e) => setF({ ...f, endereco: e.target.value })} /></Field>
      <Field label="Observações (preferências, alergias…)"><input value={f.observacoes} onChange={(e) => setF({ ...f, observacoes: e.target.value })} /></Field>
      <button className="g-primary" onClick={() => { if (tentar(ctx, () => st.salvarCliente({ id, nome: n, telefone: t, ...f }), 'Cliente salvo.')) onDone() }}>Salvar</button>
    </>
  )
}

function FichaCliente({ ctx, id, podeMovimentar, podeEditar }: { ctx: Ctx; id: string; podeMovimentar: boolean; podeEditar: boolean }) {
  const { d } = ctx
  const c = d.clientes.find((x) => x.id === id)!
  const [mov, setMov] = useState<'Entrada' | 'Saída' | null>(null)
  const [editar, setEditar] = useState(false)
  const [v, setV] = useState('')
  const [forma, setForma] = useState<Pagamento>(formas(d, 'caixa')[0] ?? '')
  const [motivo, setMotivo] = useState('')
  const hist = [
    ...d.comandas.filter((x) => x.clienteId === id).map((x) => ({ id: x.id, data: x.data, t: `${x.itens.map((i) => i.nome).join(' + ')}${x.pagamento ? ' · ' + x.pagamento : ''}${x.status === 'finalizada' && x.pagamento !== 'Fiado' && calc.fiadoComanda(x) > 0 ? ` · ${money(calc.fiadoComanda(x))} no fiado` : ''}${x.status === 'cancelada' ? ' · cancelada' : x.status === 'aberta' ? ' · comanda aberta' : ''}`, v: calc.totalComanda(x), off: x.status !== 'finalizada' })),
    ...d.saldos.filter((x) => x.clienteId === id).map((x) => ({ id: x.id, data: x.data, t: `${x.tipo} de saldo${x.motivo ? ' · ' + x.motivo : ''}`, v: x.tipo === 'Entrada' ? x.valor : -x.valor, off: x.status !== 'ativo' })),
  ].sort((a, b) => b.data.localeCompare(a.data))
  const atendido = d.comandas.some((x) => x.clienteId === id && x.status === 'finalizada')
  if (editar) return <ClienteForm ctx={ctx} id={id} onDone={() => setEditar(false)} />
  return (
    <>
      <p>{c.nome}{c.telefone ? ` · ${c.telefone}` : ''}</p>
      {(c.email || c.endereco || c.observacoes) && <p className="g-sub">{[c.email, c.endereco, c.observacoes].filter(Boolean).join(' · ')}</p>}
      <p><b>Saldo do cliente: {money(calc.saldoCliente(d, id))}</b></p>
      {podeEditar && atendido && c.ativo && <EnviarWhatsApp cliente={c} />}
      {(podeEditar || podeMovimentar) && <div className="g-actions">{podeEditar && <button onClick={() => setEditar(true)}>Editar dados</button>}{podeMovimentar && <><button onClick={() => setMov('Entrada')}>Entrada</button><button onClick={() => setMov('Saída')}>Saída</button></>}</div>}
      {mov && (
        <div className="g-box">
          <Field label="Valor (R$)"><input type="number" min=".01" step=".01" value={v} onChange={(e) => setV(e.target.value)} /></Field>
          {mov === 'Entrada'
            ? <Field label="Forma"><select value={forma} onChange={(e) => setForma(e.target.value as Pagamento)}>{options(formas(d, 'caixa').map((p) => ({ v: p, l: p })))}</select></Field>
            : <Field label="Motivo"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Field>}
          {mov === 'Entrada' && <PreviaTaxa valor={Number(v) || 0} data={ctx.day} taxa={calc.taxaDaForma(d, forma)} />}
          <p className="g-sub">Data: {br(ctx.day)}. {mov === 'Entrada' ? 'Entra no caixa do dia e abate o fiado.' : 'Reduz o saldo do cliente.'}</p>
          <button className="g-primary" onClick={() => { if (tentar(ctx, () => st.movimentarSaldo({ clienteId: id, data: ctx.day, tipo: mov, valor: Number(v), pagamento: mov === 'Entrada' ? forma : null, motivo }), 'Saldo atualizado.')) { setMov(null); setV(''); setMotivo('') } }}>Confirmar</button>
        </div>
      )}
      {ctx.orgId && <HistoricoVisagismo orgId={ctx.orgId} cliente={c} ro={ctx.ro} />}
      <h3>Histórico</h3>
      {hist.map((h) => <div key={h.id} className={`g-record${h.off ? ' off' : ''}`}><span>{br(h.data)}<small>{h.t}</small></span><b className="g-money">{money(h.v)}</b></div>)}
      {!hist.length && <p className="g-sub">Sem movimentos.</p>}
    </>
  )
}

// ---------------- Caixa ----------------
/** app: caixa dentro do app do profissional, com os botões de lançamento no topo e entradas e saídas separadas. */
export function Caixa({ ctx, app = false }: { ctx: Ctx; app?: boolean }) {
  const { d, day, ro } = ctx
  const k = calc.caixaDia(d, day)
  const [lancar, setLancar] = useState<'entrada' | 'saida' | 'despesa' | null>(null)
  const [conf, setConf] = useState(false)
  const recebidas = d.comandas.filter((c) => c.status === 'finalizada' && c.recebidoEm === day && !calc.semDinheiro(c.pagamento))
  const fiados = d.comandas.filter((c) => c.status === 'finalizada' && calc.semDinheiro(c.pagamento) && c.data === day) // e pacote, parceria e presente
  const canceladas = d.comandas.filter((c) => c.status === 'cancelada' && c.data === day)
  const entradas = d.saldos.filter((s) => s.tipo === 'Entrada' && s.data === day)
  const pacotes = d.pacotes.filter((p) => p.vendidoEm === day && p.status !== 'Cancelado' && p.pagamento !== 'Fiado')
  const desp = d.despesas.filter((x) => x.data === day && !(calc.ehTaxa(x) && x.status === 'cancelada')) // a taxa estornada segue o lançamento
  const semEntradas = !recebidas.length && !entradas.length && !fiados.length && !pacotes.length
  return (
    <>
      <h2>Caixa do dia</h2>
      <DateBar day={day} setDay={ctx.setDay} hoje={ctx.hoje} />
      <p className="g-evidence">Caixa {k.estado === 'Fechado' ? 'FECHADO' : 'ABERTO'} · {k.atendimentos} atendimento(s) · bruto do dia {money(k.bruto)} · fiado do dia {money(k.fiado)}</p>
      <Metrics items={[[app ? 'Entradas' : 'Recebido', k.recebido], ['Saídas', k.saidas], ['Saldo do dia', k.saldo]]} />
      {app && !ro && (
        <div className="g-lancar">
          <button className="g-primary" onClick={() => ctx.abrirComanda({})}>🧾 Comanda</button>
          <button onClick={() => setLancar('entrada')}>+ Entrada</button>
          <button onClick={() => setLancar('saida')}>− Saída</button>
          <button onClick={() => setLancar('despesa')}>💸 Inserir despesa</button>
        </div>
      )}
      {app && <h3>Entradas</h3>}
      {recebidas.map((c) => (
        <div className="g-record" key={c.id}>
          <button disabled={ro} onClick={() => ctx.abrirComanda({ comandaId: c.id })}>{nome(d.clientes, c.clienteId)}<small>{numCmd(c)} · {c.pagamento}{calc.fiadoComanda(c) > 0 ? ` · ${money(calc.fiadoComanda(c))} no fiado` : ''} · atendimento {br(c.data)} · {nome(d.barbeiros, c.barbeiroId)} · <SyncBadge s={c.sync} erro={c.syncErro} /></small></button>
          <b className="g-money">{money(c.pago)}</b>
        </div>
      ))}
      {entradas.map((s) => (
        <div className={`g-record${s.status !== 'ativo' ? ' off' : ''}`} key={s.id}>
          <span>{s.clienteId ? nome(d.clientes, s.clienteId) : s.motivo}<small>{s.clienteId ? `Entrada de saldo${s.motivo ? ' · ' + s.motivo : ''}` : 'Entrada avulsa'} · {s.pagamento} · <SyncBadge s={s.sync} /></small></span>
          <span className="g-row"><b className="g-money">{money(s.valor)}</b>{!ro && s.status === 'ativo' && <button className="g-danger" onClick={() => tentar(ctx, () => st.cancelarMovimentoSaldo(s.id), 'Entrada estornada.')}>Estornar</button>}</span>
        </div>
      ))}
      {pacotes.map((p) => <div className="g-record" key={p.id}><span>{nome(d.clientes, p.clienteId)}<small>Venda de pacote · {p.pagamento} · <SyncBadge s={p.sync} /></small></span><b className="g-money">{money(p.valor)}</b></div>)}
      {fiados.map((c) => (
        <div className="g-record" key={c.id}>
          <button disabled={ro} onClick={() => ctx.abrirComanda({ comandaId: c.id })}>{nome(d.clientes, c.clienteId)}<small>{numCmd(c)} · {c.pagamento} · não entra no recebido · <SyncBadge s={c.sync} /></small></button>
          <b className={`g-money${c.pagamento === 'Fiado' ? ' g-neg' : ''}`}>{money(calc.totalComanda(c))}</b>
        </div>
      ))}
      {app && semEntradas && <p className="g-sub">Nenhuma entrada neste dia.</p>}
      {app && <h3>Saídas</h3>}
      {desp.map((x) => (
        <div className={`g-record${x.status !== 'ativa' ? ' off' : ''}`} key={x.id}>
          <span>{x.descricao}<small>{calc.ehTaxa(x) ? <ObsTaxa ctx={ctx} x={x} /> : <>{x.categoria} · {x.pagamento}</>} · <SyncBadge s={x.sync} /></small></span>
          <span className="g-row"><b className="g-money">−{money(x.valor)}</b>{x.comandaId && !ro && <button onClick={() => ctx.abrirComanda({ comandaId: x.comandaId })}>Ver comanda</button>}{app && !ro && !calc.ehTaxa(x) && x.status === 'ativa' && <button className="g-danger" onClick={() => tentar(ctx, () => st.cancelarDespesa(x.id), 'Saída estornada.')}>Estornar</button>}</span>
        </div>
      ))}
      {app && !desp.length && <p className="g-sub">Nenhuma saída neste dia.</p>}
      {app && canceladas.length > 0 && <h3>Comandas canceladas</h3>}
      {canceladas.map((c) => <div className="g-record off" key={c.id}><span>{nome(d.clientes, c.clienteId)}<small>{numCmd(c)} cancelada · {c.motivoCancelamento}</small></span><b className="g-money">{money(calc.totalComanda(c))}</b></div>)}
      {!app && semEntradas && !desp.length && <p className="g-sub">Nenhum registro neste dia.</p>}
      {!ro && (
        <div className="g-actions g-editor">
          {!app && <button onClick={() => setLancar('despesa')}>Saída</button>}
          <button className={app ? '' : 'g-primary'} onClick={() => setConf(true)}>{k.estado === 'Fechado' ? 'Reabrir caixa' : 'Fechar caixa'}</button>
        </div>
      )}
      <Modal title={app ? 'Inserir despesa' : 'Saída (despesa)'} open={lancar === 'despesa'} onClose={() => setLancar(null)}><DespesaForm ctx={ctx} data={day} onDone={() => setLancar(null)} /></Modal>
      <Modal title="Entrada no caixa" open={lancar === 'entrada'} onClose={() => setLancar(null)}><EntradaForm ctx={ctx} onDone={() => setLancar(null)} /></Modal>
      <Modal title="Saída do caixa" open={lancar === 'saida'} onClose={() => setLancar(null)}><SaidaForm ctx={ctx} onDone={() => setLancar(null)} /></Modal>
      <Modal title={k.estado === 'Fechado' ? 'Reabrir caixa' : 'Fechar caixa'} open={conf} onClose={() => setConf(false)}>
        <p>{k.estado === 'Fechado' ? 'Reabre o caixa de ' + br(day) + ' para permitir correções.' : 'Com o caixa fechado, comandas, entradas e saídas de ' + br(day) + ' não podem ser alteradas.'} O fechamento não conta como nova entrada.</p>
        <button className="g-primary" onClick={() => { st.alternarCaixa(day); setConf(false); ctx.say('Estado do caixa atualizado.') }}>Confirmar</button>
      </Modal>
    </>
  )
}

/** Dentro de uma janela, o erro aparece nela mesma (a mensagem da tela fica atrás). */
/** Observação da saída de taxa: de onde veio (número da comanda, pacote ou entrada), cliente e a conta. */
function ObsTaxa({ ctx, x }: { ctx: Ctx; x: Dados['despesas'][number] }) {
  const o = calc.origemTaxa(ctx.d, x)
  if (!o) return <>Lançamento não encontrado</>
  return <>{o.nome}{o.clienteId ? ` · ${nome(ctx.d.clientes, o.clienteId)}` : ''} · {pctTaxa(o.taxa)} de {money(o.valor)}</>
}
/** Prévia da taxa e do dia em que o dinheiro cai na conta, embaixo da forma de pagamento. */
function PreviaTaxa({ valor, data, taxa }: { valor: number; data: string; taxa?: TaxaForma }) {
  if (!taxa) return null
  const v = calc.valorTaxa(valor, taxa)
  return <p className="g-evidence">{taxa.taxa > 0 ? `${calc.nomeTaxa(taxa)}: ${pctTaxa(taxa.taxa)} = ${money(v)} · líquido ${money(calc.round2(valor - v))} · ` : ''}{data ? `cai na conta em ${br(calc.previsaoRecebimento(data, taxa.dias))}` : ''}</p>
}

function useErroNaJanela(ctx: Ctx) {
  const [erro, setErro] = useState('')
  const naJanela: Ctx = { ...ctx, say: (s, e) => { if (e) setErro(s); else { setErro(''); ctx.say(s) } } }
  return { naJanela, aviso: erro && <p className="g-status err" role="alert">{erro}</p> }
}

/** Dinheiro que entrou sem comanda. Com cliente, abate o fiado dele; sem cliente, é uma entrada avulsa. */
function EntradaForm({ ctx, onDone }: { ctx: Ctx; onDone: () => void }) {
  const { d, day } = ctx
  const { naJanela, aviso } = useErroNaJanela(ctx)
  const [f, setF] = useState({ valor: '', motivo: '', clienteId: '', pagamento: (formas(d, 'caixa')[0] ?? '') as Pagamento })
  return (
    <>
      <p className="g-sub">Data: {br(day)}. Para venda de serviço ou produto, use o botão Comanda.</p>
      <Field label={f.clienteId ? 'Descrição (opcional)' : 'Descrição'}><input value={f.motivo} placeholder="Ex.: pagamento em atraso" onChange={(e) => setF({ ...f, motivo: e.target.value })} /></Field>
      <div className="g-grid2">
        <Field label="Valor (R$)"><input type="number" inputMode="decimal" min=".01" step=".01" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} /></Field>
        <Field label="Forma"><select value={f.pagamento} onChange={(e) => setF({ ...f, pagamento: e.target.value as Pagamento })}>{options(formas(d, 'caixa').map((p) => ({ v: p, l: p })))}</select></Field>
      </div>
      <PreviaTaxa valor={Number(f.valor) || 0} data={day} taxa={calc.taxaDaForma(d, f.pagamento)} />
      <Field label="Cliente (opcional, abate o fiado)"><select value={f.clienteId} onChange={(e) => setF({ ...f, clienteId: e.target.value })}>{options(opcoesCliente(d), 'Sem cliente')}</select></Field>
      {aviso}
      <button className="g-primary" onClick={() => { if (tentar(naJanela, () => st.movimentarSaldo({ clienteId: f.clienteId, data: day, tipo: 'Entrada', valor: Number(f.valor), pagamento: f.pagamento, motivo: f.motivo.trim() }), 'Entrada registrada.')) onDone() }}>Salvar entrada</button>
    </>
  )
}

/** Saída rápida: só valor, motivo e forma. Fica nas despesas do dia, na categoria Outros. */
function SaidaForm({ ctx, onDone }: { ctx: Ctx; onDone: () => void }) {
  const { d, day } = ctx
  const { naJanela, aviso } = useErroNaJanela(ctx)
  const [f, setF] = useState({ valor: '', motivo: '', pagamento: (formas(d, 'caixa')[0] ?? '') as Pagamento })
  return (
    <>
      <p className="g-sub">Data: {br(day)}. Conta como despesa na categoria Outros. Para escolher a categoria, use Inserir despesa.</p>
      <Field label="Motivo"><input value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} /></Field>
      <div className="g-grid2">
        <Field label="Valor (R$)"><input type="number" inputMode="decimal" min=".01" step=".01" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} /></Field>
        <Field label="Forma"><select value={f.pagamento} onChange={(e) => setF({ ...f, pagamento: e.target.value as Pagamento })}>{options(formas(d, 'caixa').map((p) => ({ v: p, l: p })))}</select></Field>
      </div>
      {aviso}
      <button className="g-primary" onClick={() => { if (tentar(naJanela, () => st.salvarDespesa({ data: day, categoria: 'Outros', tipo: 'Variável', descricao: f.motivo.trim(), valor: Number(f.valor), pagamento: f.pagamento }), 'Saída registrada.')) onDone() }}>Salvar saída</button>
    </>
  )
}

function DespesaForm({ ctx, data, onDone }: { ctx: Ctx; data: string; onDone: () => void }) {
  const { naJanela, aviso } = useErroNaJanela(ctx)
  const [f, setF] = useState({ data, categoria: ctx.d.config.categoriasDespesa[0] ?? 'Outros', tipo: 'Variável' as 'Fixa' | 'Variável', descricao: '', valor: '', pagamento: (formas(ctx.d, 'caixa')[0] ?? '') as Pagamento })
  return (
    <>
      <DateField label="Data" value={f.data} onChange={(v) => setF({ ...f, data: v })} />
      <Field label="Descrição"><input value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></Field>
      <div className="g-grid2">
        <Field label="Categoria"><select value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })}>{options(ctx.d.config.categoriasDespesa.map((c) => ({ v: c, l: c })))}</select></Field>
        <Field label="Tipo"><select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value as 'Fixa' | 'Variável' })}><option>Fixa</option><option>Variável</option></select></Field>
        <Field label="Valor (R$)"><input type="number" min=".01" step=".01" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} /></Field>
        <Field label="Forma"><select value={f.pagamento} onChange={(e) => setF({ ...f, pagamento: e.target.value as Pagamento })}>{options(formas(ctx.d, 'caixa').map((p) => ({ v: p, l: p })))}</select></Field>
      </div>
      {aviso}
      <button className="g-primary" onClick={() => { if (tentar(naJanela, () => st.salvarDespesa({ ...f, valor: Number(f.valor) }), 'Saída registrada.')) onDone() }}>Salvar saída</button>
    </>
  )
}

// ---------------- Resumo ----------------
function Resumo({ ctx }: { ctx: Ctx }) {
  const { d, day } = ctx
  const [range, setRange] = useState<'dia' | 'mês' | 'ano'>('dia')
  const ano = Number(day.slice(0, 4)), mes = Number(day.slice(5, 7))
  const ini = range === 'dia' ? day : range === 'mês' ? calc.inicioMes(ano, mes) : `${ano}-01-01`
  const fim = range === 'dia' ? somaDias(day, 1) : range === 'mês' ? calc.proximoMes(ano, mes) : `${ano + 1}-01-01`
  const x = calc.dashboard(d, ini, fim)
  const fiadoPeriodo = calc.diario(d).filter((l) => l.data >= ini && l.data < fim).reduce((a, l) => a + l.fiado, 0)
  const r = calc.resumoAno(d, ano)
  return (
    <>
      <h2>Resumo</h2>
      <DateBar day={day} setDay={ctx.setDay} hoje={ctx.hoje} />
      <div className="g-chips">
        <button className={range === 'dia' ? 'active' : ''} onClick={() => setRange('dia')}>Fechamento do dia</button>
        <button className={range === 'mês' ? 'active' : ''} onClick={() => setRange('mês')}>Mês</button>
        <button className={range === 'ano' ? 'active' : ''} onClick={() => setRange('ano')}>Ano</button>
        <button onClick={() => ctx.go('Metas')}>Meta</button>
      </div>
      <Metrics items={[['Faturamento', x.faturamento], ['Recebido', x.recebido], ['Fiado', fiadoPeriodo], ['Comissões', x.comissoes], ['Despesas', x.despesas], ['Resultado', x.lucro]]} />
      <h3>Por forma de pagamento (recebido)</h3>
      {x.porForma.map((p) => <div className="g-record" key={p.forma}><span>{p.forma}</span><b className="g-money">{money(p.valor)}</b></div>)}
      {!x.porForma.length && <p className="g-sub">Não há valores neste período.</p>}
      {range === 'ano' && <TabelaResumo r={r} />}
      <p className="g-sub">Faturamento usa a data do atendimento; recebido usa a data do pagamento. Cada venda conta uma vez: o pacote na venda, e o fiado quando o cliente paga. O fechamento do caixa não conta como nova entrada.</p>
    </>
  )
}

function TabelaResumo({ r }: { r: ReturnType<typeof calc.resumoAno> }) {
  return (
    <div className="g-scroll">
      <table className="g-table">
        <thead><tr><th>Mês</th><th className="n">Bruto</th><th className="n">Comissões</th><th className="n">Desp. fixas</th><th className="n">Desp. variáveis</th><th className="n">Total despesas</th><th className="n">Resultado</th><th className="n">Margem</th><th className="n">Recebido</th></tr></thead>
        <tbody>
          {r.meses.map((m) => <tr key={m.mes}><td>{MESES[m.mes - 1]}</td><td className="n">{money(m.bruto)}</td><td className="n">{money(m.comissoes)}</td><td className="n">{money(m.fixas)}</td><td className="n">{money(m.variaveis)}</td><td className="n">{money(m.despesas)}</td><td className="n">{money(m.resultado)}</td><td className="n">{m.bruto ? pct(m.margem) : '–'}</td><td className="n">{money(m.recebido)}</td></tr>)}
          <tr className="t"><td>Total do ano</td><td className="n">{money(r.total.bruto)}</td><td className="n">{money(r.total.comissoes)}</td><td className="n">{money(r.total.fixas)}</td><td className="n">{money(r.total.variaveis)}</td><td className="n">{money(r.total.despesas)}</td><td className="n">{money(r.total.resultado)}</td><td className="n">{r.total.bruto ? pct(r.total.margem) : '–'}</td><td className="n">{money(r.total.recebido)}</td></tr>
        </tbody>
      </table>
    </div>
  )
}

// ---------------- Config ----------------
function Config({ ctx }: { ctx: Ctx }) {
  const { d, ro } = ctx
  const c = d.config
  const [edit, setEdit] = useState<string | null>(null)
  const [editBar, setEditBar] = useState<string | null>(null)
  const [novaForma, setNovaForma] = useState('')
  const [novaCat, setNovaCat] = useState('')
  const [perfilPend, setPerfilPend] = useState<typeof c.perfil | null>(null)
  const [zerar, setZerar] = useState<'zero' | 'demo' | null>(null)
  const geral = (t: string) => (t === 'Serviço' ? 'comissão do barbeiro' : t === 'Produto' ? '0% se o item não tiver regra' : 'regra do item')
  const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
  const solo = c.perfil !== 'equipe'
  const passos = [
    ...(solo ? [] : [{ ok: d.barbeiros.some((b) => b.ativo), t: 'Cadastre os barbeiros da equipe' }]),
    { ok: d.catalogo.some((x) => x.tipo === 'Serviço' && x.ativo), t: 'Cadastre seus serviços e preços' },
    { ok: c.horarios.some((h) => h.aberto), t: 'Defina o horário de atendimento' },
    { ok: c.formasPagamento.some((f) => f.ativa), t: 'Escolha as formas de pagamento que você aceita' },
    { ok: d.clientes.length > 0, t: 'Cadastre seus clientes (ou crie na hora do agendamento)' },
  ]
  const escolherPerfil = (v: typeof c.perfil) => {
    if (ro || v === c.perfil) return
    setPerfilPend(v)
  }
  return (
    <>
      <h2>Config</h2>
      {passos.some((x) => !x.ok) && (
        <div className="g-box g-passos" aria-label="Primeiros passos">
          <strong>Primeiros passos</strong>
          {passos.map((x) => <div key={x.t}>{x.ok ? '✓' : '○'} {x.t}</div>)}
        </div>
      )}
      <h3>Tipo de atendimento</h3>
      {st.getEstado().producao ? (
        <div className="g-box" aria-label="Tipo de atendimento">
          <strong>{PERFIS.find((p) => p.v === c.perfil)?.titulo}</strong>
          <small className="g-sub" style={{ display: 'block' }}>{PERFIS.find((p) => p.v === c.perfil)?.desc}</small>
          <small style={{ display: 'block', marginTop: 6 }}>Para mudar de categoria, fale com a central BLS. A troca muda também o valor do plano.</small>
        </div>
      ) : <div className="g-perfis" role="radiogroup" aria-label="Tipo de atendimento">
        {PERFIS.map((p) => (
          <button key={p.v} role="radio" aria-checked={c.perfil === p.v} disabled={ro} className={'g-perfil' + (c.perfil === p.v ? ' on' : '')} onClick={() => escolherPerfil(p.v)}>
            <strong>{p.titulo}</strong><small>{p.desc}</small>
          </button>
        ))}
      </div>}
      <h3>Horário de atendimento</h3>
      <div className="g-box">
        <Field label="Intervalo da agenda"><select disabled={ro} value={c.agendaIntervalo} onChange={(e) => st.salvarConfig({ agendaIntervalo: Number(e.target.value) })}>{options(['15', '30', '60'].map((v) => ({ v, l: v + ' min' })))}</select></Field>
        {c.horariosDoApp && <small style={{ display: 'block' }}>Os horários vêm do app (menu Horários). Para mudar, ajuste lá.</small>}
        {c.horarios.map((h) => c.horariosDoApp ? (
          <div className="g-horario" key={h.dia}><span>{WD[h.dia]}</span><span>{h.aberto ? st.turnosDoDia(h).map((t) => `${t.inicio} às ${t.fim}`).join(' e ') : 'Fechado'}</span></div>
        ) : (
          <div className="g-horario" key={h.dia}>
            <label className="g-label"><input type="checkbox" disabled={ro} checked={h.aberto} onChange={(e) => tentar(ctx, () => st.salvarHorario({ ...h, aberto: e.target.checked }), 'Horário salvo.')} />{WD[h.dia]}</label>
            {h.aberto ? (
              <>
                <input type="time" aria-label={`${WD[h.dia]} abre`} disabled={ro} value={h.inicio} onChange={(e) => tentar(ctx, () => st.salvarHorario({ ...h, inicio: e.target.value }), 'Horário salvo.')} />
                <input type="time" aria-label={`${WD[h.dia]} fecha`} disabled={ro} value={h.fim} onChange={(e) => tentar(ctx, () => st.salvarHorario({ ...h, fim: e.target.value }), 'Horário salvo.')} />
              </>
            ) : <small>Fechado</small>}
          </div>
        ))}
      </div>
      {!solo && <><h3>Barbeiros</h3>
      <div className="g-box">
        <small>% geral de comissão: vale para serviços sem regra própria.</small>
        {d.barbeiros.map((b) => (
          <div className="g-record" key={b.id}><span>{b.nome}<small>{pct(b.comissaoGeral)}{b.ativo ? '' : ' · inativo'} · <SyncBadge s={b.sync} /></small></span>{!ro && <button onClick={() => setEditBar(b.id)}>Editar</button>}</div>
        ))}
        {c.horariosDoApp ? <small style={{ display: 'block' }}>Os barbeiros entram pela Equipe do app (convite). Aqui você ajusta a comissão.</small> : !ro && <button onClick={() => setEditBar('novo')}>+ barbeiro</button>}
      </div></>}
      <h3>Formas de pagamento</h3>
      <div className="g-box">
        <small>Marque as que você aceita. Fiado, Pacote, Parceria e Presente sempre ficam disponíveis na comanda.</small>
        <small style={{ display: 'block' }}>Taxa é o percentual que a maquininha desconta: ao finalizar a comanda, ela entra sozinha nas saídas. Dias é o prazo, em dias corridos, até o dinheiro cair na conta. Mudar a taxa não recalcula comandas já finalizadas.</small>
        {c.formasPagamento.map((f) => (
          <div className="g-record" key={f.nome}>
            <label className="g-label"><input type="checkbox" disabled={ro} checked={f.ativa} onChange={(e) => tentar(ctx, () => st.salvarFormaPagamento(f.nome, e.target.checked ? 'ativar' : 'desativar'), 'Forma de pagamento salva.')} />{f.nome}</label>
            {!ro && <button onClick={() => tentar(ctx, () => st.salvarFormaPagamento(f.nome, 'remover'), 'Forma removida.')}>Remover</button>}
            {!PAGAMENTOS_ESPECIAIS.includes(f.nome) && <CondicaoForma ctx={ctx} f={f} />}
          </div>
        ))}
        {!ro && (
          <div className="g-inline">
            <input aria-label="Nova forma de pagamento" placeholder="Ex.: Pix Nubank, Vale" value={novaForma} onChange={(e) => setNovaForma(e.target.value)} />
            <button onClick={() => { if (tentar(ctx, () => st.salvarFormaPagamento(novaForma, 'incluir'), 'Forma incluída.')) setNovaForma('') }}>+ forma</button>
          </div>
        )}
      </div>
      {(['Serviço', 'Produto', 'Gorjeta'] as const).map((k) => (
        <div key={k}>
          <h3>{k === 'Serviço' ? 'Serviços' : k === 'Produto' ? 'Produtos' : 'Gorjeta / Outros'}</h3>
          <div className="g-box">
            <small>Sem comissão no item: {geral(k)}. Mudar a regra não recalcula comandas já lançadas.</small>
            {d.catalogo.filter((x) => x.tipo === k && !x.excluido).map((x) => (
              <div className="g-record" key={x.id}>
                <span>{x.nome}<small>{money(x.preco)}{x.duracaoMin ? ` · ${x.duracaoMin} min` : ''}{x.comissaoItem != null ? ` · ${pct(x.comissaoItem)}` : ''}{x.ativo ? '' : ' · inativo'}</small></span>
                {!ro && <button onClick={() => setEdit(x.id)}>Editar</button>}
              </div>
            ))}
            {!ro && <button onClick={() => setEdit('novo:' + k)}>+ {k.toLowerCase()}</button>}
          </div>
        </div>
      ))}
      <h3>Categorias de despesa</h3>
      <div className="g-box">
        {c.categoriasDespesa.map((x) => (
          <div className="g-record" key={x}><span>{x}</span>{!ro && <button aria-label={`Remover categoria ${x}`} onClick={() => tentar(ctx, () => st.salvarCategoria(x, 'remover'), 'Categoria removida.')}>Remover</button>}</div>
        ))}
        {!ro && (
          <div className="g-inline">
            <input aria-label="Nova categoria" placeholder="Ex.: Lavanderia" value={novaCat} onChange={(e) => setNovaCat(e.target.value)} />
            <button onClick={() => { if (tentar(ctx, () => st.salvarCategoria(novaCat, 'incluir'), 'Categoria incluída.')) setNovaCat('') }}>+ categoria</button>
          </div>
        )}
      </div>
      <h3>Planejamento</h3>
      <div className="g-grid3">
        <Field label="Ano de referência"><input type="number" disabled={ro} value={c.ano} onChange={(e) => st.salvarConfig({ ano: Number(e.target.value) })} /></Field>
        <Field label="Crescimento mensal esperado (%)"><input type="number" step=".1" disabled={ro} value={calc.round2(c.crescimentoMensal * 100)} onChange={(e) => st.salvarConfig({ crescimentoMensal: Number(e.target.value) / 100 })} /></Field>
      </div>
      {!ro && !st.getEstado().producao && (
        <>
          <h3>Dados</h3>
          <div className="g-box g-inline">
            <button onClick={() => setZerar('zero')}>Começar do zero</button>
            <button onClick={() => setZerar('demo')}>Restaurar dados fictícios</button>
          </div>
        </>
      )}
      <Modal title="Trocar tipo de atendimento" open={!!perfilPend} onClose={() => setPerfilPend(null)}>
        {perfilPend && (
          <>
            <p>Mudar para “{PERFIS.find((p) => p.v === perfilPend)?.titulo}”. Quer também trocar as categorias de despesa pelas sugeridas para esse tipo?</p>
            <small>{CATEGORIAS_POR_PERFIL[perfilPend].join(' · ')}</small>
            <div className="g-inline">
              <button className="g-primary" onClick={() => { st.salvarPerfil(perfilPend, true); setPerfilPend(null); ctx.say('Tipo de atendimento e categorias atualizados.') }}>Trocar e usar categorias sugeridas</button>
              <button onClick={() => { st.salvarPerfil(perfilPend, false); setPerfilPend(null); ctx.say('Tipo de atendimento atualizado.') }}>Trocar e manter categorias</button>
            </div>
          </>
        )}
      </Modal>
      <Modal title={zerar === 'zero' ? 'Começar do zero' : 'Restaurar dados fictícios'} open={!!zerar} onClose={() => setZerar(null)}>
        <p>{zerar === 'zero' ? 'Apaga todos os dados desta demonstração (clientes, comandas, agenda, despesas) para você cadastrar a sua barbearia.' : 'Volta para os dados de exemplo da planilha modelo. O que você cadastrou aqui será apagado.'}</p>
        <button className="g-primary" onClick={() => { if (zerar === 'zero') st.comecarDoZero(); else st.restaurarDemo(); setZerar(null); ctx.say(zerar === 'zero' ? 'Pronto. Comece pelos primeiros passos.' : 'Dados fictícios restaurados.') }}>Confirmar</button>
      </Modal>
      <Modal title="Editar item" open={!!edit} onClose={() => setEdit(null)}>{edit && <ItemForm ctx={ctx} id={edit} onDone={() => setEdit(null)} />}</Modal>
      <Modal title="Barbeiro" open={!!editBar} onClose={() => setEditBar(null)}>{editBar && <BarbeiroForm ctx={ctx} id={editBar} onDone={() => setEditBar(null)} />}</Modal>
    </>
  )
}

/** Tipo, taxa e prazo de uma forma de pagamento. Salva ao sair do campo. */
function CondicaoForma({ ctx, f }: { ctx: Ctx; f: FormaPagamento }) {
  const [taxa, setTaxa] = useState(f.taxa ? String(calc.round2(f.taxa * 100)).replace('.', ',') : '')
  const [dias, setDias] = useState(f.dias ? String(f.dias) : '')
  const num = (s: string) => (s.trim() ? Number(s.trim().replace('%', '').replace(',', '.')) : 0)
  const salvar = (p: Pick<FormaPagamento, 'tipo' | 'taxa' | 'dias'>) => tentar(ctx, () => st.salvarCondicaoForma(f.nome, p), `${f.nome}: condição salva.`)
  return (
    <div className="g-forma">
      <Field label="Tipo"><select aria-label={`Tipo de ${f.nome}`} disabled={ctx.ro} value={calc.tipoDaForma(f)} onChange={(e) => salvar({ tipo: e.target.value as TipoForma })}>{options(TIPOS_FORMA.map((t) => ({ v: t, l: t })))}</select></Field>
      <Field label="Taxa (%)"><input inputMode="decimal" placeholder="0" aria-label={`Taxa de ${f.nome} (%)`} disabled={ctx.ro} value={taxa} onChange={(e) => setTaxa(e.target.value)}
        onBlur={() => { const v = calc.round2(num(taxa)) / 100; if (v !== (f.taxa ?? 0)) salvar({ taxa: v }) }} /></Field>
      <Field label="Dias"><input inputMode="numeric" placeholder="0" aria-label={`Dias para recebimento de ${f.nome}`} disabled={ctx.ro} value={dias} onChange={(e) => setDias(e.target.value)}
        onBlur={() => { const v = num(dias); if (v !== (f.dias ?? 0)) salvar({ dias: v }) }} /></Field>
    </div>
  )
}

function ItemForm({ ctx, id, onDone }: { ctx: Ctx; id: string; onDone: () => void }) {
  const x = ctx.d.catalogo.find((c) => c.id === id)
  const tipo = x?.tipo ?? (id.split(':')[1] as 'Serviço' | 'Produto' | 'Gorjeta')
  const [f, setF] = useState({ nome: x?.nome ?? '', preco: String(x?.preco ?? ''), duracao: String(x?.duracaoMin ?? (tipo === 'Serviço' ? 30 : 0)), com: x?.comissaoItem != null ? String(calc.round2(x.comissaoItem * 100)) : '', ativo: x?.ativo ?? true })
  return (
    <>
      <Field label="Nome"><input value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
      <Field label="Preço (R$)"><input type="number" step=".01" min={0} value={f.preco} onChange={(e) => setF({ ...f, preco: e.target.value })} /></Field>
      {tipo === 'Serviço' && <Field label="Duração em minutos"><input type="number" min={0} value={f.duracao} onChange={(e) => setF({ ...f, duracao: e.target.value })} /></Field>}
      <Field label="Comissão específica (%) · em branco = regra geral"><input type="number" min={0} max={100} value={f.com} onChange={(e) => setF({ ...f, com: e.target.value })} /></Field>
      <label className="g-label"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} />Ativo</label>
      <button className="g-primary" onClick={() => { if (tentar(ctx, () => st.salvarItemCatalogo({ id: x?.id, nome: f.nome, tipo, preco: Number(f.preco), duracaoMin: Number(f.duracao) || 0, comissaoItem: f.com === '' ? null : Number(f.com) / 100, ativo: f.ativo }), 'Config atualizada, sem recalcular comandas antigas.')) onDone() }}>Salvar item</button>
    </>
  )
}

function BarbeiroForm({ ctx, id, onDone }: { ctx: Ctx; id: string; onDone: () => void }) {
  const b = ctx.d.barbeiros.find((x) => x.id === id)
  const [n, setN] = useState(b?.nome ?? '')
  const [p, setP] = useState(b ? String(calc.round2(b.comissaoGeral * 100)) : '50')
  const [a, setA] = useState(b?.ativo ?? true)
  return (
    <>
      <Field label="Nome"><input value={n} onChange={(e) => setN(e.target.value)} /></Field>
      <Field label="% geral de comissão"><input type="number" min={0} max={100} value={p} onChange={(e) => setP(e.target.value)} /></Field>
      <label className="g-label"><input type="checkbox" checked={a} onChange={(e) => setA(e.target.checked)} />Ativo</label>
      <button className="g-primary" onClick={() => { if (tentar(ctx, () => st.salvarBarbeiro({ id: b?.id, nome: n, comissaoGeral: Number(p) / 100, ativo: a }), 'Barbeiro salvo.')) onDone() }}>Salvar</button>
    </>
  )
}

// ---------------- Financeiro ----------------
function MesBar({ ano, mes, set }: { ano: number; mes: number; set: (a: number, m: number) => void }) {
  return (
    <div className="g-days">
      <button aria-label="Mês anterior" onClick={() => (mes === 1 ? set(ano - 1, 12) : set(ano, mes - 1))}>‹</button>
      <span className="g-date g-primary">{MESES[mes - 1]} de {ano}</span>
      <button aria-label="Próximo mês" onClick={() => (mes === 12 ? set(ano + 1, 1) : set(ano, mes + 1))}>›</button>
    </div>
  )
}
function useMes(ctx: Ctx) {
  const [am, setAm] = useState({ ano: Number(ctx.day.slice(0, 4)), mes: Number(ctx.day.slice(5, 7)) })
  return { ...am, set: (ano: number, mes: number) => setAm({ ano, mes }), ini: calc.inicioMes(am.ano, am.mes), fim: calc.proximoMes(am.ano, am.mes) }
}

function Dashboard({ ctx }: { ctx: Ctx }) {
  const m = useMes(ctx)
  const x = calc.dashboard(ctx.d, m.ini, m.fim)
  const mt = calc.metas(ctx.d, m.ano).meses[m.mes - 1]
  const maxB = Math.max(1, ...x.porBarbeiro.map((b) => b.bruto))
  return (
    <>
      <h2>Dashboard</h2>
      <MesBar ano={m.ano} mes={m.mes} set={m.set} />
      <Metrics items={[['Faturamento', x.faturamento], ['Total recebido', x.recebido], ['A receber (hoje)', x.aReceber], ['Despesas', x.despesas], ['Comissões', x.comissoes], ['Lucro operacional estimado', x.lucro], ['Atendimentos', String(x.atendimentos)], ['Ticket médio', x.ticket]]} />
      <h3>Meta do mês</h3>
      {mt.metaFaturamento != null
        ? <div className="g-box"><div className="g-row"><span>{money(mt.realizado)} de {money(mt.metaFaturamento)}</span><b>{pct(mt.pctMeta)}</b></div><div className="g-bar"><i style={{ width: `${Math.min(100, (mt.pctMeta ?? 0) * 100)}%` }} /></div><small className="g-sub">Falta {money(mt.falta ?? 0)}</small></div>
        : <p className="g-sub">Sem meta definida para este mês. Defina em Metas.</p>}
      {ctx.d.config.perfil === 'equipe' && <h3>Desempenho por barbeiro</h3>}
      {ctx.d.config.perfil === 'equipe' && x.porBarbeiro.map((b) => (
        <div className="g-box" key={b.barbeiro.id}>
          <div className="g-row"><b>{b.barbeiro.nome}</b><span className="g-money">{money(b.bruto)}</span></div>
          <div className="g-bar"><i style={{ width: `${(b.bruto / maxB) * 100}%` }} /></div>
          <small className="g-sub">{b.atendimentos} atendimento(s) · ticket {money(b.ticket)} · comissão {money(b.comissao)}</small>
        </div>
      ))}
      <h3>Recebido por forma de pagamento</h3>
      {x.porForma.map((p) => <div className="g-record" key={p.forma}><span>{p.forma}</span><b className="g-money">{money(p.valor)}</b></div>)}
      {!x.porForma.length && <p className="g-sub">Nada recebido no mês.</p>}
      <p className="g-sub">Faturamento, comissões e atendimentos pela data do atendimento; recebido pela data do pagamento. Cada venda conta uma vez no faturamento: o pacote na venda, e o fiado quando o cliente paga. Lucro = faturamento − comissões − despesas.</p>
    </>
  )
}

function Despesas({ ctx }: { ctx: Ctx }) {
  const m = useMes(ctx)
  const [novo, setNovo] = useState(false)
  const lista = ctx.d.despesas.filter((x) => x.data >= m.ini && x.data < m.fim && !(calc.ehTaxa(x) && x.status === 'cancelada')).sort((a, b) => a.data.localeCompare(b.data))
  const r = calc.resumoMes(ctx.d, m.mes, m.ano)
  return (
    <>
      <h2>Despesas</h2>
      <MesBar ano={m.ano} mes={m.mes} set={m.set} />
      <Metrics items={[['Fixas', r.fixas], ['Variáveis', r.variaveis], ['Total', r.despesas]]} />
      {!ctx.ro && <button className="g-primary" onClick={() => setNovo(true)}>+ despesa</button>}
      {lista.map((x) => (
        <div className={`g-record${x.status !== 'ativa' ? ' off' : ''}`} key={x.id}>
          <span>{br(x.data)} · {x.descricao}<small>{calc.ehTaxa(x) ? <ObsTaxa ctx={ctx} x={x} /> : <>{x.categoria} · {x.tipo} · {x.pagamento}</>} · <SyncBadge s={x.sync} /></small></span>
          <span className="g-row"><b className="g-money">{money(x.valor)}</b>{x.comandaId && !ctx.ro && <button onClick={() => ctx.abrirComanda({ comandaId: x.comandaId })}>Ver comanda</button>}{!ctx.ro && !calc.ehTaxa(x) && x.status === 'ativa' && <button className="g-danger" onClick={() => tentar(ctx, () => st.cancelarDespesa(x.id), 'Despesa cancelada. O registro fica no histórico.')}>Cancelar</button>}</span>
        </div>
      ))}
      {!lista.length && <p className="g-sub">Nenhuma despesa no mês.</p>}
      <Modal title="Nova despesa" open={novo} onClose={() => setNovo(false)}>{novo && <DespesaForm ctx={ctx} data={ctx.day} onDone={() => setNovo(false)} />}</Modal>
    </>
  )
}

function Entradas({ ctx }: { ctx: Ctx }) {
  const e = calc.entradasDia(ctx.d, ctx.day)
  const k = calc.caixaDia(ctx.d, ctx.day)
  return (
    <>
      <h2>Entradas do dia</h2>
      <DateBar day={ctx.day} setDay={ctx.setDay} hoje={ctx.hoje} />
      <Metrics items={[['Atendimentos', String(k.atendimentos)], ['Faturamento do dia', k.bruto], ['Ticket médio', k.ticket]]} />
      {e.porForma.map((p) => <div className="g-record" key={p.forma}><span>{p.forma}</span><b className="g-money">{money(p.valor)}</b></div>)}
      <div className="g-record"><b>Total recebido</b><b className="g-money">{money(e.total)}</b></div>
      <h3>Lançamentos recebidos no dia</h3>
      <div className="g-scroll"><table className="g-table"><thead><tr><th>Cliente</th><th>Barbeiro</th><th>Serviço / Produto</th><th>Pagamento</th><th className="n">Valor</th></tr></thead>
        <tbody>{e.linhas.map((l) => <tr key={l.id}><td>{l.cliente}</td><td>{l.barbeiro}</td><td>{l.item}</td><td>{l.pagamento}</td><td className="n">{money(l.pago)}</td></tr>)}</tbody></table></div>
      <p className="g-sub">Só somam pagamentos efetivos na data do recebimento. Fiado e uso de pacote não entram aqui.</p>
    </>
  )
}

/** Relatório das taxas descontadas pelas formas de pagamento, com o que falta cair na conta. */
function Taxas({ ctx }: { ctx: Ctx }) {
  const { d, hoje, ro } = ctx
  const m = useMes(ctx)
  const r = calc.relatorioTaxas(d, m.ini, m.fim)
  const aCair = calc.round2(r.linhas.filter((l) => l.previsao > hoje).reduce((a, l) => a + l.liquido, 0))
  return (
    <>
      <h2>Taxas de pagamento</h2>
      <MesBar ano={m.ano} mes={m.mes} set={m.set} />
      <Metrics items={[['Vendido', r.total.valor], ['Taxas descontadas', r.total.taxa], ['Líquido', r.total.liquido], ['Ainda vai cair na conta', aCair]]} />
      {!r.linhas.length && <p className="g-sub">Nenhum recebimento com taxa neste mês. Cadastre a taxa e os dias em Config, Formas de pagamento.</p>}
      {r.linhas.length > 0 && <>
        <h3>Por forma de pagamento</h3>
        <div className="g-scroll"><table className="g-table"><thead><tr><th>Forma</th><th className="n">Vendas</th><th className="n">Vendido</th><th className="n">Taxa</th><th className="n">Líquido</th></tr></thead>
          <tbody>
            {r.porForma.map((f) => <tr key={f.forma}><td>{f.forma}</td><td className="n">{f.vendas}</td><td className="n">{money(f.valor)}</td><td className="n">{money(f.taxa)}</td><td className="n">{money(f.liquido)}</td></tr>)}
            <tr className="t"><td>Total</td><td className="n">{r.total.vendas}</td><td className="n">{money(r.total.valor)}</td><td className="n">{money(r.total.taxa)}</td><td className="n">{money(r.total.liquido)}</td></tr>
          </tbody></table></div>
        <h3>Lançamento por lançamento</h3>
        <div className="g-scroll"><table className="g-table"><thead><tr><th>Origem</th><th>Data</th><th>Cliente</th><th>Forma</th><th className="n">Valor</th><th className="n">%</th><th className="n">Taxa</th><th className="n">Líquido</th><th>Cai na conta</th></tr></thead>
          <tbody>{r.linhas.map((l) => (
            <tr key={l.id}><td>{l.comandaId ? <button disabled={ro} aria-label={`Abrir ${numCmd(l)}`} onClick={() => ctx.abrirComanda({ comandaId: l.comandaId })}>nº {l.numero}</button> : l.origem}</td><td>{br(l.data)}</td><td>{nome(d.clientes, l.clienteId)}</td><td>{l.forma}</td>
              <td className="n">{money(l.valor)}</td><td className="n">{pctTaxa(l.pct)}</td><td className="n">{money(l.taxa)}</td><td className="n">{money(l.liquido)}</td><td>{br(l.previsao)}</td></tr>
          ))}</tbody></table></div>
      </>}
      <p className="g-sub">Conta comandas finalizadas, vendas de pacote e entradas de saldo (pagamento de fiado), pela data de recebimento. A taxa sai nas saídas do mesmo dia; a coluna “Cai na conta” soma os dias corridos cadastrados na forma.</p>
    </>
  )
}

function AReceber({ ctx }: { ctx: Ctx }) {
  const lista = calc.aReceber(ctx.d)
  const [rec, setRec] = useState<string | null>(null)
  return (
    <>
      <h2>A receber</h2>
      <Metrics items={[['Total pendente', lista.reduce((a, x) => a + x.pendente, 0)], ['Clientes com saldo', String(lista.filter((x) => x.pendente > 0).length)]]} />
      {lista.map((x) => (
        <div className="g-record" key={x.cliente.id}>
          <span>{x.cliente.nome}<small>Fiado {money(x.fiado)} · entradas {money(x.entradas)}</small></span>
          <span className="g-row"><b className={`g-money ${x.pendente ? 'g-neg' : ''}`}>{money(x.pendente)}</b>{!ctx.ro && x.pendente > 0 && <button onClick={() => setRec(x.cliente.id)}>Receber</button>}</span>
        </div>
      ))}
      {!lista.length && <p className="g-sub">Nenhum fiado em aberto.</p>}
      <Modal title="Cliente" open={!!rec} onClose={() => setRec(null)}>{rec && <FichaCliente ctx={ctx} id={rec} podeMovimentar podeEditar={false} />}</Modal>
    </>
  )
}

function Pacotes({ ctx }: { ctx: Ctx }) {
  const { d, ro } = ctx
  const [novo, setNovo] = useState(false)
  const [editar, setEditar] = useState<string | null>(null)
  return (
    <>
      <h2>Pacotes</h2>
      {!ro && <button className="g-primary" onClick={() => setNovo(true)}>Vender pacote</button>}
      <p className="g-sub">A venda conta no faturamento uma vez, pelo valor do pacote. No uso, a comanda paga com "Pacote" fica com o serviço zerado e só desconta a quantidade. A reserva na agenda não desconta.</p>
      {d.pacotes.map((p) => {
        const s = calc.saldoPacote(d, p.id)
        return (
          <div className={`g-record${p.status === 'Cancelado' ? ' off' : ''}`} key={p.id}>
            <span>{nome(d.clientes, p.clienteId)} · {p.nome}<small>Cabelo {s.restamCabelo}/{p.creditosCabelo} · Barba {s.restamBarba}/{p.creditosBarba} · vendido {br(p.vendidoEm)} · {money(p.valor)} · {p.status} · <SyncBadge s={p.sync} /></small></span>
            {!ro && p.status === 'Ativo' && <span className="g-row"><button onClick={() => setEditar(p.id)}>Editar</button><button onClick={() => tentar(ctx, () => st.mudarStatusPacote(p.id, 'Encerrado'), 'Pacote encerrado.')}>Encerrar</button><button className="g-danger" onClick={() => tentar(ctx, () => st.mudarStatusPacote(p.id, 'Cancelado'), 'Pacote cancelado.')}>Cancelar</button></span>}
          </div>
        )
      })}
      <Modal title="Vender pacote" open={novo} onClose={() => setNovo(false)}>{novo && <PacoteForm ctx={ctx} onDone={() => setNovo(false)} />}</Modal>
      <Modal title="Editar pacote" open={!!editar} onClose={() => setEditar(null)}>{editar && <PacoteForm ctx={ctx} id={editar} onDone={() => setEditar(null)} />}</Modal>
    </>
  )
}
function PacoteForm({ ctx, id, onDone }: { ctx: Ctx; id?: string; onDone: () => void }) {
  const { d } = ctx
  const { naJanela, aviso } = useErroNaJanela(ctx)
  const atual = d.pacotes.find((p) => p.id === id)
  const [f, setF] = useState(atual ? {
    clienteId: atual.clienteId, barbeiroId: atual.barbeiroId, nome: atual.nome, creditosCabelo: String(atual.creditosCabelo), creditosBarba: String(atual.creditosBarba),
    valor: String(atual.valor), pagamento: atual.pagamento, vendidoEm: atual.vendidoEm,
  } : { clienteId: '', barbeiroId: d.barbeiros[0]?.id ?? '', nome: 'Pacote', creditosCabelo: '4', creditosBarba: '0', valor: '', pagamento: (formas(d, 'caixa')[0] ?? '') as Pagamento, vendidoEm: ctx.day })
  return (
    <>
      <Field label="Cliente"><select value={f.clienteId} onChange={(e) => setF({ ...f, clienteId: e.target.value })}>{options(opcoesCliente(d, f.clienteId), '')}</select></Field>
      <Field label="Barbeiro (comissão da venda)"><select value={f.barbeiroId} onChange={(e) => setF({ ...f, barbeiroId: e.target.value })}>{options(d.barbeiros.map((b) => ({ v: b.id, l: b.nome })))}</select></Field>
      <Field label="Nome do pacote"><input value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
      <div className="g-grid2">
        <Field label="Quantidade de cabelo"><input type="number" min={0} value={f.creditosCabelo} onChange={(e) => setF({ ...f, creditosCabelo: e.target.value })} /></Field>
        <Field label="Quantidade de barba"><input type="number" min={0} value={f.creditosBarba} onChange={(e) => setF({ ...f, creditosBarba: e.target.value })} /></Field>
        <Field label="Valor (R$)"><input type="number" min={0} step=".01" value={f.valor} onChange={(e) => setF({ ...f, valor: e.target.value })} /></Field>
        <Field label="Pagamento"><select value={f.pagamento} onChange={(e) => setF({ ...f, pagamento: e.target.value as Pagamento })}>{options([...new Set([...formas(d, 'caixa', atual && atual.pagamento !== 'Fiado' ? atual.pagamento : undefined), ...(formas(d, 'todas', atual?.pagamento).includes('Fiado') ? ['Fiado'] : [])])].map((p) => ({ v: p, l: p })))}</select></Field>
      </div>
      <DateField label="Vendido em" value={f.vendidoEm} onChange={(v) => setF({ ...f, vendidoEm: v })} />
      <PreviaTaxa valor={Number(f.valor) || 0} data={f.vendidoEm} taxa={calc.taxaDaForma(d, f.pagamento, atual)} />
      {aviso}
      <button className="g-primary" onClick={() => {
        const p = { ...f, creditosCabelo: Number(f.creditosCabelo), creditosBarba: Number(f.creditosBarba), valor: Number(f.valor) }
        if (tentar(naJanela, () => (id ? st.editarPacote(id, p) : st.venderPacote(p)), id ? 'Pacote atualizado.' : 'Pacote vendido.')) onDone()
      }}>{id ? 'Salvar pacote' : 'Salvar venda'}</button>
    </>
  )
}

function Estoque({ ctx }: { ctx: Ctx }) {
  const { d, ro } = ctx
  const [mov, setMov] = useState<string | null>(null)
  const produtos = d.catalogo.filter((c) => c.tipo === 'Produto')
  return (
    <>
      <h2>Estoque</h2>
      <div className="g-scroll"><table className="g-table"><thead><tr><th>Produto</th><th className="n">Inicial</th><th className="n">Entradas</th><th className="n">Saídas</th><th className="n">Atual</th>{!ro && <th />}</tr></thead>
        <tbody>{produtos.map((p) => { const s = calc.saldoEstoque(d, p.id); return <tr key={p.id}><td>{p.nome}</td><td className="n">{s.inicial}</td><td className="n">{s.entradas}</td><td className="n">{s.saidas}</td><td className="n"><b>{s.atual}</b></td>{!ro && <td><button onClick={() => setMov(p.id)}>Movimentar</button></td>}</tr> })}</tbody></table></div>
      <p className="g-sub">Produto vendido na comanda gera saída automática; cancelar a comanda estorna.</p>
      <h3>Movimentos</h3>
      {d.estoque.slice().reverse().map((m) => <div className={`g-record${m.status !== 'ativo' ? ' off' : ''}`} key={m.id}><span>{br(m.data)} · {nome(d.catalogo, m.itemId)}<small>{m.tipo} · {m.motivo} · <SyncBadge s={m.sync} /></small></span><b>{m.tipo === 'Saída' ? '−' : '+'}{m.quantidade}</b></div>)}
      <Modal title="Movimentar estoque" open={!!mov} onClose={() => setMov(null)}>{mov && <EstoqueForm ctx={ctx} itemId={mov} onDone={() => setMov(null)} />}</Modal>
    </>
  )
}
function EstoqueForm({ ctx, itemId, onDone }: { ctx: Ctx; itemId: string; onDone: () => void }) {
  const [f, setF] = useState({ tipo: 'Entrada' as 'Entrada' | 'Saída', quantidade: '1', motivo: '', data: ctx.day })
  return (
    <>
      <p>{nome(ctx.d.catalogo, itemId)}</p>
      <div className="g-grid2">
        <Field label="Tipo"><select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value as 'Entrada' | 'Saída' })}><option>Entrada</option><option>Saída</option></select></Field>
        <Field label="Quantidade"><input type="number" min={1} step={1} value={f.quantidade} onChange={(e) => setF({ ...f, quantidade: e.target.value })} /></Field>
      </div>
      <Field label="Motivo"><input value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} placeholder="Compra, perda, uso interno…" /></Field>
      <DateField label="Data" value={f.data} onChange={(v) => setF({ ...f, data: v })} />
      <button className="g-primary" onClick={() => { if (tentar(ctx, () => st.movimentarEstoque({ itemId, ...f, quantidade: Number(f.quantidade), motivo: f.motivo || f.tipo }), 'Estoque atualizado.')) onDone() }}>Salvar</button>
    </>
  )
}

function Comissoes({ ctx }: { ctx: Ctx }) {
  const m = useMes(ctx)
  const lista = calc.comissoes(ctx.d, m.ini, m.fim).filter((x) => ctx.papel !== 'barber' || x.barbeiro.id === ctx.eu)
  const ano = calc.comissoesPorMes(ctx.d, m.ano).filter((x) => ctx.papel !== 'barber' || x.barbeiro.id === ctx.eu)
  return (
    <>
      <h2>{ctx.papel === 'barber' ? 'Minhas comissões' : 'Comissões'}</h2>
      <MesBar ano={m.ano} mes={m.mes} set={m.set} />
      {lista.map((x) => <div className="g-record" key={x.barbeiro.id}><span>{x.barbeiro.nome}<small>{x.atendimentos} atendimento(s) · bruto {money(x.bruto)}</small></span><b className="g-money">{money(x.comissao)}</b></div>)}
      <h3>Por mês ({m.ano})</h3>
      <div className="g-scroll"><table className="g-table"><thead><tr><th>Barbeiro</th>{MESES.map((x) => <th className="n" key={x}>{x.slice(0, 3)}</th>)}<th className="n">Total</th></tr></thead>
        <tbody>{ano.map((x) => <tr key={x.barbeiro.id}><td>{x.barbeiro.nome}</td>{x.meses.map((v, i) => <td className="n" key={i}>{v ? money(v) : '–'}</td>)}<td className="n"><b>{money(x.total)}</b></td></tr>)}</tbody></table></div>
      <p className="g-sub">Comissão aplicada sobre o valor de cada lançamento do barbeiro, pela data do atendimento.</p>
    </>
  )
}

function Metas({ ctx }: { ctx: Ctx }) {
  const ano = ctx.d.config.ano
  const m = calc.metas(ctx.d, ano)
  const num = (s: string) => (s === '' ? null : Number(s))
  return (
    <>
      <h2>Metas e projeções</h2>
      <p className="g-sub">Ano {ano} · crescimento mensal esperado {pct(ctx.d.config.crescimentoMensal)} (altere em Config). Meses lançados usam o valor real; os seguintes crescem a partir do último mês lançado.</p>
      <Metrics items={[['Meta anual de faturamento', m.metaAnual ?? 0], ['Realizado no ano', m.realizadoAno], ['Projeção do ano', m.projecaoAno], ['Falta (pela projeção)', m.faltaPelaProjecao ?? 0], ['Ticket médio do ano', m.ticketAno], ['Média mensal realizada', m.mediaMensal]]} />
      <div className="g-scroll"><table className="g-table">
        <thead><tr><th>Mês</th><th className="n">Meta fat.</th><th className="n">Realizado</th><th className="n">% meta</th><th className="n">Falta</th><th className="n">Meta lucro</th><th className="n">Lucro</th><th className="n">% meta</th><th className="n">Atend.</th><th className="n">Ticket</th><th className="n">Projeção</th></tr></thead>
        <tbody>{m.meses.map((x) => (
          <tr key={x.mes}>
            <td>{MESES[x.mes - 1]}</td>
            <td className="n">{ctx.ro ? (x.metaFaturamento != null ? money(x.metaFaturamento) : '–') : <input aria-label={`Meta de faturamento de ${MESES[x.mes - 1]}`} style={{ width: 100, margin: 0, minHeight: 34 }} type="number" min={0} defaultValue={x.metaFaturamento ?? ''} onBlur={(e) => num(e.target.value) !== x.metaFaturamento && st.salvarMeta(ano, x.mes, num(e.target.value), x.metaLucro)} />}</td>
            <td className="n">{money(x.realizado)}</td><td className="n">{pct(x.pctMeta)}</td><td className="n">{x.falta != null ? money(x.falta) : '–'}</td>
            <td className="n">{ctx.ro ? (x.metaLucro != null ? money(x.metaLucro) : '–') : <input aria-label={`Meta de lucro de ${MESES[x.mes - 1]}`} style={{ width: 100, margin: 0, minHeight: 34 }} type="number" min={0} defaultValue={x.metaLucro ?? ''} onBlur={(e) => num(e.target.value) !== x.metaLucro && st.salvarMeta(ano, x.mes, x.metaFaturamento, num(e.target.value))} />}</td>
            <td className="n">{money(x.lucro)}</td><td className="n">{pct(x.pctLucro)}</td><td className="n">{x.atendimentos || '–'}</td><td className="n">{x.ticket ? money(x.ticket) : '–'}</td><td className="n">{money(x.projecao)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  )
}

function DiasDoMes({ ctx }: { ctx: Ctx }) {
  const m = useMes(ctx)
  const dias = calc.diasDoMes(ctx.d, m.ano, m.mes)
  const tot = { a: dias.reduce((s, x) => s + x.atendimentos, 0), b: calc.round2(dias.reduce((s, x) => s + x.bruto, 0)), r: calc.round2(dias.reduce((s, x) => s + x.recebido, 0)) }
  return (
    <>
      <h2>Dias do mês</h2>
      <MesBar ano={m.ano} mes={m.mes} set={m.set} />
      <div className="g-scroll"><table className="g-table"><thead><tr><th>Data</th><th>Dia</th><th className="n">Atendimentos</th><th className="n">Faturamento</th><th className="n">Ticket</th><th className="n">Recebido</th></tr></thead>
        <tbody>{dias.map((x) => <tr key={x.data}><td>{br(x.data)}</td><td>{diaSemana(x.data)}</td><td className="n">{x.atendimentos || '–'}</td><td className="n">{x.bruto ? money(x.bruto) : '–'}</td><td className="n">{x.ticket ? money(x.ticket) : '–'}</td><td className="n">{x.recebido ? money(x.recebido) : '–'}</td></tr>)}
          <tr className="t"><td>Total do mês</td><td /><td className="n">{tot.a}</td><td className="n">{money(tot.b)}</td><td className="n">{tot.a ? money(tot.b / tot.a) : '–'}</td><td className="n">{money(tot.r)}</td></tr></tbody></table></div>
    </>
  )
}

// ---------------- Sincronização / exportação ----------------
function csv(linhas: (string | number | null)[][]) {
  return '\ufeff' + linhas.map((l) => l.map((v) => { const s = typeof v === 'number' ? v.toLocaleString('pt-BR') : v ?? ''; return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }).join(';')).join('\r\n')
}
function baixar(nomeArq: string, conteudo: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([conteudo], { type: 'text/csv;charset=utf-8' }))
  a.download = nomeArq
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Sincronizacao({ ctx }: { ctx: Ctx }) {
  const { fila, simularFalha } = st.useGestao()
  const cont = { pendente: fila.filter((f) => f.status === 'pendente').length, erro: fila.filter((f) => f.status === 'erro').length, ok: fila.filter((f) => f.status === 'sincronizado').length }
  const ano = ctx.d.config.ano
  return (
    <>
      <h2>Google Sheets</h2>
      <div className="g-box">
        <b>Planilha da barbearia</b>
        <p className="g-sub">Cada barbearia tem a própria planilha, criada a partir do modelo de gestão BLS na conta Google do proprietário. O app grava primeiro no Supabase e depois espelha na planilha, sempre pelo ID de cada registro.</p>
        <button disabled title="Disponível depois de configurar o acesso ao Google no servidor">Conectar conta Google</button>
        <p className="g-sub">Na versão piloto a conexão é simulada. Nenhuma credencial do Google fica no app.</p>
      </div>
      <Metrics items={[['Sincronizado', String(cont.ok)], ['Pendente', String(cont.pendente)], ['Erro', String(cont.erro)]]} />
      {!ctx.ro && (
        <div className="g-actions">
          <label className="g-label"><input type="checkbox" checked={simularFalha} onChange={(e) => st.simularFalha(e.target.checked)} />Simular Google fora do ar</label>
          <button disabled={!cont.erro} onClick={() => st.tentarDeNovo()}>Tentar de novo agora</button>
          <button className="g-danger" onClick={() => { st.restaurarDemo(); ctx.say('Dados fictícios restaurados.') }}>Restaurar dados fictícios</button>
        </div>
      )}
      <h3>Exportar</h3>
      <div className="g-actions">
        <button onClick={() => baixar(`diario-${ano}.csv`, csv([['ID', 'Data', 'Cliente', 'Barbeiro', 'Serviço / Produto', 'Tipo', 'Valor (R$)', 'Forma de pagamento', 'Comissão (R$)', 'Líquido p/ barbearia (R$)', '% Comissão', 'Pago (R$)', 'Recebido em', 'ID da comanda', 'ID agenda', 'Operação', 'Taxa histórica', 'Faturado (R$)', 'Fiado (R$)'],
          ...calc.diario(ctx.d).map((l) => [l.id, br(l.data), l.cliente, l.barbeiro, l.item, l.tipo, l.valor, l.pagamento, l.comissao, l.liquido, l.taxa, l.pago, l.recebidoEm ? br(l.recebidoEm) : '', l.comandaId, l.agendaId, l.operacao, l.taxaHistorica, l.faturado, l.fiado])]))}>Diário (CSV)</button>
        <button onClick={() => { const r = calc.resumoAno(ctx.d, ano); baixar(`resumo-${ano}.csv`, csv([['Mês', 'Bruto', 'Comissões', 'Despesas fixas', 'Despesas variáveis', 'Total despesas', 'Resultado', 'Margem', 'Recebido'], ...r.meses.map((m) => [MESES[m.mes - 1], m.bruto, m.comissoes, m.fixas, m.variaveis, m.despesas, m.resultado, calc.round2(m.margem * 100) + '%', m.recebido])])) }}>Resumo (CSV)</button>
        <button onClick={() => baixar(`despesas-${ano}.csv`, csv([['ID', 'Data', 'Categoria', 'Tipo', 'Descrição', 'Valor (R$)', 'Pagamento', 'Status', 'Nº da comanda'], ...ctx.d.despesas.map((x) => [x.id, br(x.data), x.categoria, x.tipo, x.descricao, x.valor, x.pagamento, x.status, ctx.d.comandas.find((c) => c.id === x.comandaId)?.numero ?? ''])]))}>Despesas (CSV)</button>
      </div>
      <h3>Fila de sincronização</h3>
      {fila.slice().reverse().slice(0, 60).map((f) => (
        <div className="g-record" key={f.id}>
          <span>{f.entidade} · {f.acao}<small>{f.registroId} · {f.tentativas} tentativa(s){f.erro ? ` · ${f.erro}` : ''}</small></span>
          <span className="g-row"><SyncBadge s={f.status} erro={f.erro} />{f.status === 'erro' && !ctx.ro && <button onClick={() => st.tentarDeNovo(f.id)}>Tentar</button>}</span>
        </div>
      ))}
      {!fila.length && <p className="g-sub">Nenhuma alteração desde que a demonstração foi aberta.</p>}
    </>
  )
}
