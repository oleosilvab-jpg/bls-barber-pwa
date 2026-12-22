import { useEffect, useState } from 'react'
import { errorMessage, supabase } from '../../lib/supabase'
import LogoCard from './LogoCard'
import BioCard from './BioCard'

type F = { name: string; city: string; region: string; address: string; phone: string }

/** Dados do estabelecimento: nome, endereço, telefone e região de busca. */
export default function Business({ org, exclusive = false }: { org: string; exclusive?: boolean }) {
  const [f, setF] = useState<F>({ name: '', city: '', region: '', address: '', phone: '' })
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    supabase.from('organizations').select('name, city, region, address, phone').eq('id', org).maybeSingle()
      .then(({ data, error }) => {
        if (error) return setError(errorMessage(error))
        if (data) setF({ name: data.name ?? '', city: data.city ?? '', region: data.region ?? '', address: data.address ?? '', phone: data.phone ?? '' })
      })
  }, [org])

  const set = (k: keyof F) => (e: React.ChangeEvent<HTMLInputElement>) => { setMsg(null); setF({ ...f, [k]: e.target.value }) }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (f.name.trim().length < 2) return setError(exclusive ? 'Informe seu nome profissional.' : 'Informe o nome do estabelecimento.')
    if (exclusive && f.phone.replace(/\D/g, '').length < 10) return setError('Informe um telefone com DDD.')
    setBusy(true); setError(null); setMsg(null)
    const { error } = await supabase.from('organizations').update({
      name: f.name.trim(), city: f.city.trim() || null, region: f.region.trim() || null, address: f.address.trim() || null, phone: f.phone.trim() || null,
    }).eq('id', org)
    setBusy(false)
    if (error) setError(errorMessage(error)); else setMsg('Dados salvos.')
  }

  if (exclusive) return (
    <div className="stack">
      <h2>Meus dados</h2>
      <LogoCard org={org} />
      <BioCard org={org} exclusive />
      <form className="stack" onSubmit={save}>
        <label>Nome profissional<input required value={f.name} onChange={set('name')} placeholder="Como os clientes vão ver você" /></label>
        <label>Telefone (WhatsApp)<input required type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="(11) 99999-9999" /></label>
        {error && <p className="alert">{error}</p>}
        {msg && <p className="note">{msg}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar dados'}</button>
      </form>
      <p className="muted small">Você atende a domicílio, então não precisa de endereço. As cidades e bairros ficam em Minha Conta, em Regiões que você atende.</p>
    </div>
  )

  return (
    <div className="stack">
    <h2>Dados do estabelecimento</h2>
    <LogoCard org={org} />
    <BioCard org={org} exclusive={false} />
    <form className="stack" onSubmit={save}>
      <label>Nome do estabelecimento<input required value={f.name} onChange={set('name')} /></label>
      <label>Endereço do estabelecimento<input value={f.address} onChange={set('address')} placeholder="Rua, número e bairro (em branco se atende só a domicílio)" /></label>
      <label>Telefone<input type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="(11) 99999-9999" /></label>
      <div className="grid2">
        <label>Cidade<input value={f.city} onChange={set('city')} placeholder="Ex.: São Paulo" /></label>
        <label>Região ou bairros<input value={f.region} onChange={set('region')} placeholder="Ex.: Zona Sul, Moema" /></label>
      </div>
      <p className="muted small">Os clientes encontram você na busca pelo nome, pela cidade e pela região.</p>
      {error && <p className="alert">{error}</p>}
      {msg && <p className="note">{msg}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar dados'}</button>
    </form>
    </div>
  )
}
