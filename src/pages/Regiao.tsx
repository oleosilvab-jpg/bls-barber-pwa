import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { getAccount } from '../lib/account'
import { brl } from '../lib/format'
import { Ico, ICO } from '../lib/icones'
import { cidadesAtendidas, escolherRegiao, nomeEscolha, useRegiao, type Cidade, type Escolha } from '../lib/regiaoCliente'
import type { AreaPrice } from '../lib/precosRegiao'
import { norm } from '../lib/regioes'
import { useShops } from '../lib/shops'
import { errorMessage } from '../lib/supabase'

/** Primeira tela depois do login, e também a de trocar de região. */
export default function Regiao() {
  const { session } = useAuth()
  const uid = session?.user.id
  const nav = useNavigate()
  const trocando = !!(useLocation().state as { trocar?: boolean } | null)?.trocar
  const atual = useRegiao(uid)
  const { data: shops, error } = useShops('', 'all')
  const [q, setQ] = useState('')
  const [cidade, setCidade] = useState<Cidade | null>(null)
  const [daConta, setDaConta] = useState('')
  useEffect(() => {
    let alive = true
    getAccount().then((a) => { if (alive) setDaConta(a.city) }, () => { /* sem a conta, só não há sugestão */ })
    return () => { alive = false }
  }, [uid])

  const escolher = (e: Escolha) => {
    if (!uid) return
    escolherRegiao(uid, e)
    if (trocando) nav(-1); else nav('/', { replace: true })
    window.scrollTo(0, 0)
  }
  const tocar = (c: Cidade) => {
    if (!c.bairros.length) return escolher({ city: c.city, neighborhood: null })
    setCidade(c); window.scrollTo(0, 0)
  }

  if (cidade) {
    return (
      <div className="stack">
        <button className="link left" onClick={() => setCidade(null)}>← Outra cidade</button>
        <div>
          <h1>Qual bairro de {cidade.city}?</h1>
          <p className="muted">Nesta cidade, o atendimento ou o preço pode mudar conforme o bairro.</p>
        </div>
        <div className="list">
          {cidade.bairros.map((b) => (
            <button key={b} className="card row selectable" onClick={() => escolher({ city: cidade.city, neighborhood: b })}><strong>{b}</strong><span className="muted">›</span></button>
          ))}
          <button className="card row selectable" onClick={() => escolher({ city: cidade.city, neighborhood: null })}><strong>Outro bairro</strong><span className="muted">›</span></button>
        </div>
      </div>
    )
  }

  const cidades = shops ? cidadesAtendidas(shops) : null
  const sugerida = (c: Cidade) => !!daConta && norm(c.city) === norm(daConta)
  const vistas = cidades?.filter((c) => norm(c.city).includes(norm(q))).sort((a, b) => Number(sugerida(b)) - Number(sugerida(a)))
  return (
    <div className="stack">
      {trocando && <button className="link left" onClick={() => nav(-1)}>← Voltar</button>}
      <div>
        <p className="eyebrow">A barbearia mais próxima de você</p>
        <h1>Qual é a sua região?</h1>
        <p className="muted">Escolha a cidade onde você quer ser atendido. Mostramos quem atende nela e os preços de lá.</p>
      </div>
      <input type="search" aria-label="Buscar cidade" placeholder="Buscar cidade" value={q} onChange={(e) => setQ(e.target.value)} />
      {!!error && !shops && <p className="alert">{errorMessage(error)}</p>}
      {!cidades && !error && <div className="card skeleton" />}
      <div className="list">
        {vistas?.map((c) => (
          <button key={c.city} className={'card row selectable' + (atual?.city && norm(atual.city) === norm(c.city) ? ' selected' : '')} onClick={() => tocar(c)}>
            <div>
              <strong>{c.city}</strong>
              <div className="muted small">{sugerida(c) ? 'Cidade da sua conta' : c.barbearias === 1 ? '1 opção para agendar' : `${c.barbearias} opções para agendar`}</div>
            </div>
            <span className="muted">›</span>
          </button>
        ))}
      </div>
      {vistas?.length === 0 && <p className="note">Ainda não temos barbearia {q.trim() ? `em “${q.trim()}”` : 'com região cadastrada'}. Você pode ver todas, com o preço normal.</p>}
      <button className="btn ghost" onClick={() => escolher({ city: null, neighborhood: null })}>Ver todas as barbearias</button>
    </div>
  )
}

/** Região em uso, com o atalho para trocar. */
export function BarraRegiao({ regiao, semRegiao = 'Todas as regiões' }: { regiao: Escolha | null; semRegiao?: string }) {
  return (
    <div className="card row barra-regiao">
      <span><Ico i={ICO.regioes} /> {regiao?.city ? <strong>{nomeEscolha(regiao)}</strong> : semRegiao}</span>
      <Link to="/regiao" state={{ trocar: true }} className="link">{regiao?.city ? 'Trocar região' : 'Escolher região'}</Link>
    </div>
  )
}

/** Preço da lista: com desconto, o normal riscado ao lado; com acréscimo, só o valor da região. */
export function Preco({ base, area, carregando }: { base: number; area?: AreaPrice | null; carregando: boolean }) {
  if (carregando) return <span className="price" aria-label="Calculando o preço">…</span>
  if (area && area.amount < 0) return <span className="price"><s className="muted small" aria-label={`Preço normal ${brl(base)}`}>{brl(base)}</s> {brl(Number(area.total))}</span>
  return <span className="price">{brl(Number(area?.total ?? base))}</span>
}

/** Aviso acima da lista de serviços: a que região os preços se referem. */
export function AvisoPrecos({ regiao, precos, falhou }: { regiao: Escolha | null; precos?: Record<string, AreaPrice | null>; falhou: boolean }) {
  if (!regiao?.city) return null
  if (falhou) return <p className="muted small">Não deu para conferir os preços de {nomeEscolha(regiao)} agora. O valor certo aparece antes de confirmar.</p>
  const algum = precos && Object.values(precos).find(Boolean)
  if (!algum) return null
  return <p className="muted small">{algum.outside ? `Preço normal: ${nomeEscolha(regiao)} está fora das regiões cadastradas. O profissional confere antes de confirmar.` : `Preços para ${nomeEscolha(regiao)}.`}</p>
}
