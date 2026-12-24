import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import Avatar from '../lib/Avatar'
import { accountPhoto, getAccount, removeAccountPhoto, saveAccount, saveAccountPhoto, type Account, type AccountForm } from '../lib/account'
import { fmtPhone, onlyDigits } from '../lib/format'
import { errorMessage } from '../lib/supabase'
import MeuVisagismo from './MeuVisagismo'

/** Foto e dados do cliente, que ele mesmo edita. */
export default function MyAccount() {
  const { session, signOut } = useAuth()
  const nav = useNavigate()
  const uid = session?.user.id
  const [saved, setSaved] = useState<Account | null>(null)
  const [form, setForm] = useState<AccountForm | null>(null)
  const [photo, setPhoto] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const show = (a: Account) => { setSaved(a); setForm({ ...a, phone: fmtPhone(a.phone) }) }
  useEffect(() => {
    let alive = true
    getAccount().then((a) => { if (alive) show(a) }, (e) => { if (alive) setError(errorMessage(e)) })
    return () => { alive = false }
  }, [uid])

  const path = saved?.photo_path
  useEffect(() => {
    if (!path) { setPhoto(null); return }
    let alive = true, url = ''
    accountPhoto(path).then((b) => { if (alive) { url = URL.createObjectURL(b); setPhoto(url) } }, () => { /* sem a foto, ficam as iniciais */ })
    return () => { alive = false; if (url) URL.revokeObjectURL(url) }
  }, [path])

  async function run(message: string, action: () => Promise<void>) {
    setBusy(true); setError(null); setDone(null)
    try { await action(); setDone(message) } catch (e) { setError(errorMessage(e)) }
    setBusy(false)
  }
  const upload = (file: File) => run('Foto salva.', async () => {
    const photo_path = await saveAccountPhoto(uid!, file, saved!.photo_path)
    setSaved((s) => s && { ...s, photo_path })
  })
  const remove = () => {
    if (confirm('Tirar sua foto?')) run('Foto retirada.', async () => { await removeAccountPhoto(saved!.photo_path!); setSaved((s) => s && { ...s, photo_path: null }) })
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!form) return
    if (onlyDigits(form.phone).length < 10) { setDone(null); setError('Informe um telefone com DDD.'); return }
    run('Seus dados foram salvos.', async () => show(await saveAccount({ ...form, phone: onlyDigits(form.phone) })))
  }
  const set = (k: keyof AccountForm) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setDone(null)
    setForm((f) => f && { ...f, [k]: k === 'phone' ? fmtPhone(e.target.value) : e.target.value })
  }

  return (
    <div className="stack">
      <div className="row">
        <h1>Minha conta</h1>
        <button className="btn ghost small" onClick={async () => { await signOut(); nav('/', { replace: true }) }}>Sair</button>
      </div>
      {!form && (error ? <p className="alert">{error}</p> : <div className="card skeleton" />)}
      {form && saved && <>
        <div className="card feed-head">
          <Avatar url={photo} name={form.name || 'Cliente'} />
          <div className="stack tight">
            <strong>{saved.name || 'Sua foto'}</strong>
            <div className="actions">
              <label className={'btn small' + (busy ? ' disabled' : '')}>
                {saved.photo_path ? 'Trocar foto' : 'Colocar foto'}
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={busy}
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
              </label>
              {saved.photo_path && <button type="button" className="btn small ghost" disabled={busy} onClick={remove}>Tirar</button>}
            </div>
          </div>
        </div>
        <MeuVisagismo />
        <form className="stack" onSubmit={submit}>
          <h2>Contato</h2>
          <label>Nome<input required maxLength={120} value={form.name} onChange={set('name')} autoComplete="name" /></label>
          <label>Telefone (WhatsApp)<input required inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="(11) 99999-9999" /></label>
          <label>E-mail<input required type="email" maxLength={254} value={form.contact_email} onChange={set('contact_email')} autoComplete="email" /></label>
          <p className="muted small">Você entra no app com {session?.user.email}. Mudar o e-mail aqui não muda a sua entrada.</p>
          <h2>Endereço</h2>
          <div className="grid2">
            <label className="span2">Rua<input maxLength={200} value={form.address} onChange={set('address')} autoComplete="address-line1" placeholder="Rua, avenida…" /></label>
            <label>Número<input maxLength={30} value={form.number} onChange={set('number')} inputMode="numeric" /></label>
            <label>Bairro ou região<input maxLength={100} value={form.neighborhood} onChange={set('neighborhood')} /></label>
            <label className="span2">Cidade<input maxLength={100} value={form.city} onChange={set('city')} autoComplete="address-level2" /></label>
          </div>
          <p className="muted small">Estes dados já aparecem preenchidos quando você agenda. Horários já marcados não mudam.</p>
          {error && <p className="alert">{error}</p>}
          {done && <p className="note" role="status">{done}</p>}
          <button className="btn primary big" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </form>
        <Link to="/conta" className="btn">Ver meus horários</Link>
      </>}
    </div>
  )
}
