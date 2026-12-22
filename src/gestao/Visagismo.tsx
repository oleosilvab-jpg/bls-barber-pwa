// Visagismo na comanda (diagnóstico e fotos) e no histórico da ficha do cliente, na Gestão.
import { useEffect, useState } from 'react'
import FotoPrivada from '../lib/FotoPrivada'
import { errorMessage } from '../lib/supabase'
import {
  CAMPOS, FOTOS, ROSTOS, ehVisagismo, exportarVisagismo, prepararFoto, removerFoto, removerVisagismo, salvarVisagismo, visagismoDaComanda, visagismosDoCliente,
  type Campo, type Diagnostico, type Slot, type Visagismo,
} from '../lib/visagismo'
import type { FormComanda } from './store.ts'
import type { Dados } from './types.ts'
import { Field, Modal, br, options } from './ui.tsx'

type Rascunho = { diagnostico?: Diagnostico; fotos: Partial<Record<Slot, { blob: Blob; url: string }>>; autorizado: boolean }
const VAZIO: Rascunho = { fotos: {}, autorizado: false }
/** O que foi preenchido e ainda não foi salvo, por comanda: sair da tela e voltar não perde as fotos. */
const rascunhos = new Map<string, Rascunho>()

/** Visagismo da comanda aberta. Sem orgId (demonstração) fica desligado. */
export function useVisagismo(orgId: string | undefined, d: Dados, form: FormComanda) {
  const comandaId = form.id ?? ''
  const [carga, setCarga] = useState<{ id: string; registro: Visagismo | null; erro?: string } | null>(null)
  const [tentativa, setTentativa] = useState(0)
  const [, redesenhar] = useState(0)
  const temServico = !!orgId && form.itens.some((i) => ehVisagismo(d.catalogo.find((c) => c.id === i.itemId)?.nome))
  const jaExiste = d.comandas.some((c) => c.id === comandaId)
  const buscar = !!orgId && !!comandaId && (temServico || jaExiste)

  useEffect(() => {
    if (!buscar) return
    let vivo = true
    visagismoDaComanda(orgId!, comandaId).then(
      (registro) => { if (vivo) setCarga({ id: comandaId, registro }) },
      (e) => { if (vivo) setCarga({ id: comandaId, registro: null, erro: errorMessage(e) }) })
    return () => { vivo = false }
  }, [buscar, orgId, comandaId, tentativa])

  const atual = carga?.id === comandaId ? carga : null
  const registro = atual?.registro ?? null
  const rasc = rascunhos.get(comandaId) ?? VAZIO
  const mudar = (p: Partial<Rascunho>) => { rascunhos.set(comandaId, { ...(rascunhos.get(comandaId) ?? VAZIO), ...p }); redesenhar((n) => n + 1) }
  const diagnostico = rasc.diagnostico ?? registro?.diagnosis ?? {}
  const profissional = d.barbeiros.find((b) => b.id === form.barbeiroId)?.nome ?? ''
  const temFotoNova = Object.keys(rasc.fotos).length > 0
  const precisaAutorizar = !registro?.photo_consent_at
  const mudou = !!rasc.diagnostico || temFotoNova
    || (!!registro && (registro.mgmt_client_id !== form.clienteId || registro.attended_on !== form.data || (registro.professional_name ?? '') !== profissional))

  const falta: string[] = []
  if (temServico) {
    if (!atual) falta.push('carregar o visagismo')
    else if (atual.erro) falta.push('carregar o visagismo (toque em Tentar de novo)')
    else {
      const semFoto = FOTOS.filter(([s]) => !rasc.fotos[s] && !registro?.photos[s]).map(([, r]) => r.toLowerCase())
      if (semFoto.length) falta.push(`fotos do visagismo (${semFoto.join(', ')})`)
      if (temFotoNova && precisaAutorizar && !rasc.autorizado) falta.push('marcar a autorização do cliente para guardar as fotos')
    }
  }

  return {
    visivel: temServico || !!registro, registro, erro: temServico ? atual?.erro : undefined, carregando: temServico && !atual, rasc, mudar, diagnostico, precisaAutorizar, temFotoNova, falta, jaExiste,
    mudou: (temServico || !!registro) && !!atual && !atual.erro && mudou,
    /** Parte do rascunho atual, não do desenhado na tela: duas fotos escolhidas em sequência não se atropelam. */
    porFoto(slot: Slot, blob: Blob) {
      const fotos = rascunhos.get(comandaId)?.fotos ?? {}
      if (fotos[slot]) URL.revokeObjectURL(fotos[slot].url)
      mudar({ fotos: { ...fotos, [slot]: { blob, url: URL.createObjectURL(blob) } } })
    },
    tentarDeNovo: () => { setCarga(null); setTentativa((n) => n + 1) },
    async salvar() {
      if (!form.clienteId) throw new Error('Escolha o cliente antes de salvar o visagismo.')
      if (temFotoNova && precisaAutorizar && !rasc.autorizado) throw new Error('Marque que o cliente autorizou guardar as fotos.')
      const novo = await salvarVisagismo(orgId!, {
        comandaId, clienteId: form.clienteId, clienteAppId: d.clientes.find((c) => c.id === form.clienteId)?.appId, data: form.data, profissional, diagnostico,
        fotos: Object.fromEntries(Object.entries(rasc.fotos).map(([s, f]) => [s, f.blob])), autorizado: rasc.autorizado, atual: registro,
      })
      for (const f of Object.values(rasc.fotos)) URL.revokeObjectURL(f.url)
      rascunhos.delete(comandaId)
      setCarga({ id: comandaId, registro: novo })
    },
  }
}

export function VisagismoComanda({ v, ocupado, say }: { v: ReturnType<typeof useVisagismo>; ocupado: boolean; say: (s: string, erro?: boolean) => void }) {
  const [salvando, setSalvando] = useState(false)
  if (!v.visivel) return null
  const campo = (k: Campo, valor: string) => v.mudar({ diagnostico: { ...v.diagnostico, [k]: valor } })
  async function escolher(slot: Slot, f: File | undefined) {
    if (!f) return
    try {
      const blob = await prepararFoto(f)
      v.porFoto(slot, blob)
    } catch (e) { say(errorMessage(e), true) }
  }
  return (
    <div className="g-box g-visagismo" role="group" aria-label="Visagismo">
      <h3>Visagismo</h3>
      {v.carregando && <p className="g-sub">Carregando…</p>}
      {v.erro && <p className="g-status err" role="alert">Não consegui carregar o visagismo: {v.erro} <button onClick={v.tentarDeNovo}>Tentar de novo</button></p>}
      {!v.carregando && !v.erro && <>
        {CAMPOS.map(([k, rot]) => (
          <Field key={k} label={rot}>
            {k === 'rosto'
              ? <select value={v.diagnostico.rosto ?? ''} onChange={(e) => campo(k, e.target.value)}>{options(ROSTOS.map((r) => ({ v: r, l: r })), 'Selecionar')}</select>
              : k === 'cabelo' || k === 'barba'
                ? <input maxLength={1000} value={v.diagnostico[k] ?? ''} onChange={(e) => campo(k, e.target.value)} />
                : <textarea rows={2} maxLength={1000} value={v.diagnostico[k] ?? ''} onChange={(e) => campo(k, e.target.value)} />}
          </Field>
        ))}
        <div className="g-fotos">
          {FOTOS.map(([slot, rot]) => {
            const nova = v.rasc.fotos[slot], salva = v.registro?.photos[slot]
            return (
              <label key={slot} className="g-foto">
                <span>{rot}</span>
                {nova ? <img src={nova.url} alt={rot} /> : salva ? <FotoPrivada path={salva} alt={rot} /> : <i aria-hidden="true">+</i>}
                <small>{nova || salva ? 'Trocar foto' : 'Adicionar foto'}</small>
                <input type="file" accept="image/*" aria-label={rot} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void escolher(slot, f) }} />
              </label>
            )
          })}
        </div>
        {v.temFotoNova && v.precisaAutorizar && (
          <label className="g-label g-check"><input type="checkbox" checked={v.rasc.autorizado} onChange={(e) => v.mudar({ autorizado: e.target.checked })} /> O cliente autorizou guardar estas fotos na ficha</label>
        )}
        <p className="g-sub">As 4 fotos são obrigatórias para finalizar. Elas ficam só na ficha do cliente. Guardar aqui não autoriza publicar.</p>
        {v.jaExiste && v.mudou && <button disabled={ocupado || salvando} onClick={async () => {
          setSalvando(true)
          try { await v.salvar(); say('Visagismo salvo na ficha do cliente.') } catch (e) { say(errorMessage(e), true) }
          setSalvando(false)
        }}>{salvando ? 'Salvando…' : 'Salvar só o visagismo'}</button>}
      </>}
    </div>
  )
}

/** Histórico detalhado na ficha do cliente da Gestão, com exportação e remoção. */
export function HistoricoVisagismo({ orgId, cliente, ro }: { orgId: string; cliente: Dados['clientes'][number]; ro: boolean }) {
  const [lista, setLista] = useState<Visagismo[] | null>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [grande, setGrande] = useState<{ path: string; rot: string } | null>(null)
  const [remover, setRemover] = useState<{ v: Visagismo; slot?: Slot } | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let vivo = true
    visagismosDoCliente(orgId, cliente.id, cliente.appId).then((l) => { if (vivo) setLista(l) }, (e) => { if (vivo) setErro(errorMessage(e)) })
    return () => { vivo = false }
  }, [orgId, cliente.id, cliente.appId, tick])
  async function fazer(f: () => Promise<void>) {
    setOcupado(true); setErro('')
    try { await f(); setRemover(null) } catch (e) { setErro(errorMessage(e)) }
    setOcupado(false)
  }
  if (!erro && !lista?.length) return null
  return (
    <section aria-label="Histórico de visagismo">
      <h3>Visagismo</h3>
      {erro && <p className="g-status err" role="alert">{erro}</p>}
      {!!lista?.length && <button disabled={ocupado} onClick={() => fazer(() => exportarVisagismo(cliente.nome, lista))}>{ocupado ? 'Aguarde…' : 'Exportar visagismo'}</button>}
      {lista?.map((v) => (
        <div className="g-box g-visagismo" key={v.id}>
          <b>{br(v.attended_on)}{v.professional_name ? ` · ${v.professional_name}` : ''}</b>
          <dl>{CAMPOS.filter(([k]) => v.diagnosis[k]).map(([k, rot]) => <div key={k}><dt>{rot}</dt><dd>{v.diagnosis[k]}</dd></div>)}</dl>
          <div className="g-fotos">
            {FOTOS.map(([slot, rot]) => v.photos[slot] && (
              <div className="g-foto" key={slot}>
                <span>{rot}</span>
                <button className="g-foto-ver" aria-label={`Ampliar ${rot}`} onClick={() => setGrande({ path: v.photos[slot]!, rot })}><FotoPrivada path={v.photos[slot]!} alt={rot} /></button>
                {!ro && <button className="g-danger" onClick={() => setRemover({ v, slot })}>Remover</button>}
              </div>
            ))}
          </div>
          {!ro && <div className="g-actions"><button className="g-danger" onClick={() => setRemover({ v })}>Remover este visagismo</button></div>}
        </div>
      ))}
      <Modal title={grande?.rot ?? 'Foto'} open={!!grande} onClose={() => setGrande(null)}>{grande && <FotoPrivada className="g-foto-grande" path={grande.path} alt={grande.rot} />}</Modal>
      <Modal title={remover?.slot ? 'Remover foto' : 'Remover visagismo'} open={!!remover} onClose={() => { if (!ocupado) setRemover(null) }}>
        <p>{remover?.slot ? 'A foto será apagada de vez da ficha do cliente.' : 'O diagnóstico e as fotos deste atendimento serão apagados de vez.'} A comanda não muda. Se precisar de uma cópia, exporte antes.</p>
        {erro && <p className="g-status err" role="alert">{erro}</p>}
        <button className="g-danger" disabled={ocupado} onClick={() => fazer(async () => {
          const r = remover!
          if (r.slot) await removerFoto(r.v, r.slot); else await removerVisagismo(r.v)
          setTick((n) => n + 1)
        })}>{ocupado ? 'Removendo…' : 'Confirmar remoção'}</button>
      </Modal>
    </section>
  )
}
