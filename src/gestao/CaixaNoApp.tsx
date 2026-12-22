// Caixa do dia dentro do app do profissional (sem ir para a Gestão).
// Usa os mesmos dados e regras da Gestão: o que for lançado aqui aparece lá, e vice-versa.
import { useCallback, useEffect, useMemo, useState } from 'react'
import './gestao.css'
import * as st from './store.ts'
import { ponteSupabase, remotoSupabase } from './conta.ts'
import { Caixa, ComandaTela, formDaComanda, type CtxGestao } from './GestaoApp.tsx'
import { PosComanda } from './EnviarWhatsApp.tsx'
import type { Perfil } from './types.ts'
import Modal from '../pages/admin/Modal'

type Props = { orgId: string; /** Tipo de conta do cadastro; null enquanto carrega. */ perfil: Perfil | null; nome?: string }
type Aviso = { s: string; erro: boolean }
const SEM_AVISO: Aviso = { s: '', erro: false }

export default function CaixaNoApp({ orgId, perfil, nome }: Props) {
  st.abrirBarbearia(orgId)
  const { dados: d, hoje, nuvem, appErro } = st.useGestao()
  const remoto = useMemo(() => remotoSupabase(orgId), [orgId])
  const ponte = useMemo(() => ponteSupabase(orgId), [orgId])
  const [carga, setCarga] = useState<'carregando' | 'pronto' | 'falhou'>('carregando')
  const [tentativa, setTentativa] = useState(0)
  const [day, setDay] = useState(hoje)
  const [form, setForm] = useState<st.FormComanda | null>(null)
  const [msg, setMsg] = useState(SEM_AVISO)
  const [msgComanda, setMsgComanda] = useState(SEM_AVISO)

  // Carrega a Gestão (nuvem) e depois o app por cima, como a tela da Gestão faz.
  // Sem a nuvem não mostra o caixa: os valores do aparelho podem estar velhos.
  useEffect(() => {
    let vivo = true
    setCarga('carregando')
    void (async () => {
      await st.conectarNuvem(remoto)
      if (!vivo) return
      if (st.getEstado().nuvem === 'erro') { st.desconectarNuvem(); setCarga('falhou'); return }
      await st.conectarApp(ponte)
      if (vivo) setCarga('pronto')
    })()
    const ver = () => { if (document.visibilityState === 'visible') { st.atualizarDaNuvem(); st.atualizarDoApp() } }
    document.addEventListener('visibilitychange', ver)
    return () => { vivo = false; document.removeEventListener('visibilitychange', ver); st.desconectarApp(); st.desconectarNuvem() }
  }, [remoto, ponte, tentativa])

  // Mesmos ajustes que a Gestão faz ao abrir, para quem ainda não entrou nela.
  useEffect(() => {
    if (carga !== 'pronto') return
    if (perfil && perfil !== st.getEstado().dados.config.perfil) st.salvarPerfil(perfil, false)
    st.garantirBarbeiroSolo(nome ?? 'Eu')
  }, [carga, perfil, nome])

  const [posComanda, setPosComanda] = useState<string | null>(null) // cliente da comanda finalizada
  const fechar = useCallback(() => { setForm(null); setPosComanda(null) }, [])
  const eu = (d.barbeiros.find((b) => b.ativo) ?? d.barbeiros[0])?.id ?? ''
  const ctx: CtxGestao = {
    d, day, setDay: (s) => { setMsg(SEM_AVISO); setDay(s) }, hoje, ro: false, papel: 'owner', eu, orgId,
    // Envia logo o que foi lançado: quem sai da tela em seguida não deixa nada só no aparelho.
    say: (s, erro = false) => { setMsg({ s, erro }); if (!erro) void st.enviarAgora() },
    go: () => {}, finalizou: () => {},
    abrirComanda: ({ comandaId }) => {
      setMsg(SEM_AVISO); setMsgComanda(SEM_AVISO)
      setForm(formDaComanda(d, undefined, d.comandas.find((c) => c.id === comandaId), day, eu))
    },
  }
  // Na janela da comanda, os avisos aparecem nela; ao salvar ou cancelar, volta para o caixa.
  const ctxComanda: CtxGestao = {
    ...ctx, say: (s, erro = false) => setMsgComanda({ s, erro }),
    go: () => { setForm(null); ctx.say('Comanda cancelada.') },
    voltarApp: () => { setForm(null); setMsg({ s: 'Comanda gravada.', erro: false }) },
    finalizou: (clienteId) => { setMsgComanda(SEM_AVISO); setMsg({ s: 'Comanda gravada.', erro: false }); setPosComanda(clienteId) },
  }

  if (carga === 'falhou') return (
    <div className="stack">
      <p className="alert">Não consegui carregar o caixa. Verifique a internet e tente de novo.</p>
      <button className="btn" onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button>
    </div>
  )
  if (carga === 'carregando') return <p className="muted small">Carregando o caixa…</p>
  return (
    <div className="gestao g-embed g-caixa">
      {appErro && <p className="g-status err">{appErro}</p>}
      {(nuvem === 'erro' || nuvem === 'offline') && <p className="g-status err" role="status">Ainda não foi salvo na nuvem. Tentando de novo.</p>}
      {msg.s && <p className={`g-status${msg.erro ? ' err' : ''}`} role="status">{msg.s}</p>}
      <Caixa ctx={ctx} app />
      {form && (
        <Modal title={d.comandas.some((c) => c.id === form.id) ? 'Comanda' : 'Nova comanda'} onClose={fechar}>
          <div className="gestao g-embed">
            {msgComanda.s && <p className={`g-status${msgComanda.erro ? ' err' : ''}`} role="status">{msgComanda.s}</p>}
            {posComanda
              ? <PosComanda clienteId={posComanda} fechar="Voltar ao caixa" onClose={fechar} />
              : <ComandaTela ctx={ctxComanda} form={form} setForm={setForm} />}
          </div>
        </Modal>
      )}
    </div>
  )
}
