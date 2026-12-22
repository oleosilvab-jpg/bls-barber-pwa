// Comanda aberta numa janela da própria agenda do app (sem ir para a Gestão).
// Usa os mesmos dados e regras da Gestão: a comanda fica na nuvem da Gestão e o agendamento no app.
import { useEffect, useMemo, useRef, useState } from 'react'
import './gestao.css'
import * as st from './store.ts'
import { ponteSupabase, remotoSupabase } from './conta.ts'
import { ComandaTela, formDaComanda, type CtxGestao } from './GestaoApp.tsx'
import { PosComanda } from './EnviarWhatsApp.tsx'
import type { Papel } from './types.ts'

type Props = {
  orgId: string
  /** id do agendamento no app (tabela appointments). */
  appointmentId: string
  papel?: Papel
  /** Fecha a janela; salvou = true quando algo foi gravado (a agenda recarrega). */
  onClose: (salvou: boolean) => void
}

export default function ComandaNoApp({ orgId, appointmentId, papel = 'owner', onClose }: Props) {
  st.abrirBarbearia(orgId)
  const { dados: d, hoje } = st.useGestao()
  const remoto = useMemo(() => remotoSupabase(orgId), [orgId])
  const ponte = useMemo(() => ponteSupabase(orgId), [orgId])
  const [pronto, setPronto] = useState(false)
  const [form, setForm] = useState<st.FormComanda | null>(null)
  const [msg, setMsg] = useState<{ s: string; erro: boolean }>({ s: '', erro: false })
  const iniciado = useRef(false)
  const [posComanda, setPosComanda] = useState<string | null>(null) // cliente da comanda finalizada

  // Carrega a Gestão (nuvem) e depois o app por cima, como a tela da Gestão faz.
  useEffect(() => {
    let vivo = true
    void (async () => {
      try { await st.conectarNuvem(remoto) } catch { /* segue com o que tem no aparelho */ }
      if (vivo) await st.conectarApp(ponte)
      if (vivo) setPronto(true)
    })()
    return () => { vivo = false; st.desconectarApp(); st.desconectarNuvem() }
  }, [remoto, ponte])

  // Monta o formulário uma vez, quando o agendamento chega do app. Reabrir: comanda finalizada volta a ficar aberta.
  useEffect(() => {
    if (iniciado.current || !pronto) return
    iniciado.current = true
    const a = d.agenda.find((x) => x.id === appointmentId || x.appIds?.includes(appointmentId))
    if (!a) { setMsg({ s: 'Não encontrei este agendamento. Feche e tente de novo.', erro: true }); return }
    let c = d.comandas.find((x) => x.agendamentoId === a.id && x.status !== 'cancelada')
    if (c?.status === 'finalizada') {
      try { st.reabrirComanda(c.id); c = st.getEstado().dados.comandas.find((x) => x.id === c!.id) } catch (e) { setMsg({ s: st.ErroMsg(e), erro: true }); return }
    }
    const eu = d.barbeiros[0]?.id ?? ''
    setForm(formDaComanda(st.getEstado().dados, a, c, a.data, eu))
  }, [pronto, d, appointmentId])

  const appAceitou = () => {
    const a = st.getEstado().dados.agenda.find((x) => x.id === form?.agendamentoId)
    if (a?.appErro) setMsg({ s: 'A comanda foi salva, mas o app não aceitou a mudança no agendamento: ' + a.appErro, erro: true })
    return !a?.appErro
  }
  const ctx: CtxGestao = {
    d, day: form?.data ?? hoje, setDay: () => {}, hoje, ro: false, papel, orgId, eu: d.barbeiros[0]?.id ?? '',
    say: (s, erro = false) => setMsg({ s, erro }),
    go: () => onClose(true), // depois de cancelar a comanda
    abrirComanda: () => {},
    // Se o app recusou a mudança (ex.: horário ou status), avisa em vez de fechar como se estivesse salvo.
    voltarApp: () => { if (appAceitou()) onClose(true) },
    finalizou: (clienteId) => { if (appAceitou()) { setMsg({ s: '', erro: false }); setPosComanda(clienteId) } },
  }

  return (
    <div className="gestao g-embed">
      {msg.s && <p className={`g-status${msg.erro ? ' err' : ''}`} role="status">{msg.s}</p>}
      {!form && !msg.erro && <p className="g-sub">Carregando a comanda…</p>}
      {posComanda && <PosComanda clienteId={posComanda} fechar="Voltar à agenda" onClose={() => onClose(true)} />}
      {form && !posComanda && <ComandaTela ctx={ctx} form={form} setForm={(f) => { if (f) setForm(f); else onClose(false) }} />}
    </div>
  )
}
