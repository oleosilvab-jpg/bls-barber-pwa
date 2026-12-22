// WhatsApp depois da comanda: abre a conversa com a mensagem pronta. Quem envia é o profissional, dentro do WhatsApp.
import { useState } from 'react'
import * as st from './store.ts'
import type { Cliente } from './types.ts'
import { Field } from './ui.tsx'
import { linkPosComanda, mensagemPosComanda } from '../lib/whatsapp.ts'

/** Botão “Enviar WhatsApp” do cliente; sem número válido, o campo para cadastrar. */
export function EnviarWhatsApp({ cliente }: { cliente: Cliente }) {
  const [tel, setTel] = useState(cliente.telefone)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const link = linkPosComanda(cliente)
  if (link) return <a className="g-btn g-primary" href={link} target="_blank" rel="noreferrer">Enviar WhatsApp</a>
  return (
    <form onSubmit={async (e) => {
      e.preventDefault()
      setSalvando(true); setErro('')
      try { await st.salvarWhatsapp(cliente.id, tel) } catch (x) { setErro(st.ErroMsg(x)) }
      setSalvando(false)
    }}>
      <p className="g-sub">{cliente.telefone ? 'O número cadastrado está incompleto.' : 'Este cliente está sem WhatsApp.'} Cadastre o número para enviar a mensagem.</p>
      <Field label="WhatsApp com DDD"><input type="tel" inputMode="tel" placeholder="(11) 99999-9999" value={tel} onChange={(e) => setTel(e.target.value)} /></Field>
      {erro && <p className="g-status err" role="alert">{erro}</p>}
      <button className="g-primary" disabled={salvando || !tel.trim()}>{salvando ? 'Salvando…' : 'Salvar WhatsApp'}</button>
    </form>
  )
}

/** O que aparece logo depois de finalizar a comanda. */
export function PosComanda({ clienteId, fechar, onClose }: { clienteId: string; /** Texto do botão que fecha. */ fechar: string; onClose: () => void }) {
  const cliente = st.useGestao().dados.clientes.find((c) => c.id === clienteId)
  return (
    <>
      <p className="g-status" role="status">Comanda finalizada.</p>
      {cliente && <>
        <p><b>{cliente.nome}</b>{cliente.telefone ? ` · ${cliente.telefone}` : ''}</p>
        <p className="g-evidence">{mensagemPosComanda(cliente.nome)}</p>
        <EnviarWhatsApp cliente={cliente} />
        <p className="g-sub">A conversa abre com esta mensagem. Você revisa e envia por lá.</p>
      </>}
      <div className="g-actions"><button onClick={onClose}>{fechar}</button></div>
    </>
  )
}
