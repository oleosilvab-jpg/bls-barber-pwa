import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { displayName, useCatalog } from '../lib/catalog'
import { useOrg } from '../lib/org'
import { addDays, brl, dayLabel, fmtPhone, longDate, onlyDigits, todayISO } from '../lib/format'
import { errorMessage, isNetworkError, supabase } from '../lib/supabase'

type Slot = { starts_at: string; ends_at: string; local_time: string }
type Draft = { serviceId?: string; professionalId?: string; date?: string; slot?: Slot; key?: string }
type Form = { name: string; phone: string; email: string; address: string; number: string; neighborhood: string; city: string; notes: string }

const DRAFT_KEY = 'bls.draft'
const emptyForm: Form = { name: '', phone: '', email: '', address: '', number: '', neighborhood: '', city: '', notes: '' }

const noticeText = (m: number) => m % 1440 === 0 ? (m === 1440 ? '24 horas' : `${m / 1440} dias`) : m % 60 === 0 ? `${m / 60} hora${m > 60 ? 's' : ''}` : `${m} minutos`

function loadDraft(): Draft {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || '{}') } catch { return {} }
}

export default function Book() {
  const org = useOrg()
  const ORG_SLUG = org?.slug ?? ''
  const { catalog, error: catalogError } = useCatalog(org?.slug)
  const { session } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()

  const [draft, setDraft] = useState<Draft>(() => {
    const d = loadDraft()
    const s = params.get('servico')
    const p = params.get('profissional')
    const next = s && s !== d.serviceId ? { serviceId: s } : d
    // Veio da vitrine de um barbeiro: já deixa ele escolhido (os horários são outros).
    return p && p !== next.professionalId ? { ...next, professionalId: p, slot: undefined, key: undefined } : next
  })
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(emptyForm)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ status: string } | null>(null)
  const [reload, setReload] = useState(0)
  const [next, setNext] = useState<{ date: string; slot: Slot } | null | undefined>(undefined)

  useEffect(() => { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) }, [draft])
  const scrollTo = (id: string) => setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)

  const service = catalog?.services.find((s) => s.id === draft.serviceId)
  const professionals = catalog?.professionals ?? []
  const professionalId = draft.professionalId ?? (professionals.length === 1 ? professionals[0].id : undefined)
  const days = useMemo(() => Array.from({ length: 30 }, (_, i) => addDays(todayISO(), i)), [])

  // Muda serviço, profissional ou dia: nova intenção, nova chave.
  const update = (patch: Draft) => setDraft((d) => ({ ...d, ...patch, slot: 'slot' in patch ? patch.slot : undefined, key: undefined }))

  // Antecedência mínima definida pelo profissional: esconde os horários próximos demais.
  const [notice, setNotice] = useState(0)
  useEffect(() => {
    supabase.rpc('get_booking_notice_v1', { p_organization_slug: ORG_SLUG }).then(({ data, error }) => setNotice(error ? 0 : Number(data ?? 0)))
  }, [ORG_SLUG])

  useEffect(() => {
    if (!service || !professionalId || !draft.date) { setSlots(null); return }
    let alive = true
    setSlots(null); setSlotsError(null)
    supabase.rpc('get_public_available_slots', {
      p_organization_slug: ORG_SLUG, p_professional_id: professionalId, p_service_id: service.id, p_date: draft.date,
    }).then(({ data, error }) => {
      if (!alive) return
      if (error) { setSlotsError(errorMessage(error)); setSlots([]); return }
      const min = Date.now() + notice * 60000
      const list = ((data?.slots ?? []) as Slot[]).filter((s) => new Date(s.starts_at).getTime() >= min)
      setSlots(list)
      // Dia sem horário: o banco procura o próximo horário possível (já com a antecedência).
      setNext(undefined)
      if (list.length === 0) {
        supabase.rpc('get_next_public_slot_v1', {
          p_organization_slug: ORG_SLUG, p_professional_id: professionalId, p_service_id: service.id, p_from: draft.date,
        }).then(({ data: n }) => { if (alive) setNext(n?.slot ? { date: n.date as string, slot: n.slot as Slot } : null) })
      }
    })
    return () => { alive = false }
  }, [service, professionalId, draft.date, reload, ORG_SLUG, notice])

  // Preenche o formulário: último envio salvo no aparelho, senão o perfil da conta.
  const uid = session?.user.id
  useEffect(() => {
    if (!uid) return
    const saved = localStorage.getItem('bls.form.' + uid)
    if (saved) { setForm({ ...emptyForm, ...JSON.parse(saved), notes: '' }); return }
    const meta = session?.user.user_metadata ?? {}
    setForm((f) => ({ ...f, name: f.name || meta.full_name || meta.name || '', email: f.email || session?.user.email || '' }))
    supabase.from('profiles').select('full_name, phone').eq('id', uid).maybeSingle().then(({ data }) => {
      if (data) setForm((f) => ({ ...f, name: f.name || data.full_name || '', phone: f.phone || fmtPhone(data.phone || '') }))
    })
  }, [uid]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: k === 'phone' ? fmtPhone(e.target.value) : e.target.value }))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!service || !professionalId || !draft.slot || sending) return
    if (onlyDigits(form.phone).length < 10) { setError('Informe um telefone com DDD.'); return }
    setError(null); setSending(true)
    const key = draft.key ?? crypto.randomUUID()
    if (!draft.key) setDraft((d) => ({ ...d, key }))
    const { data, error } = await supabase.rpc('submit_authenticated_booking_request_v2', {
      p_organization_slug: ORG_SLUG,
      p_professional_id: professionalId,
      p_name: form.name.trim(),
      p_phone: onlyDigits(form.phone),
      p_email: form.email.trim() || null,
      p_service_id: service.id,
      p_starts_at: draft.slot.starts_at,
      p_address: form.address.trim(),
      p_number: form.number.trim() || null,
      p_neighborhood: form.neighborhood.trim(),
      p_city: form.city.trim(),
      p_idempotency_key: key,
      p_notes: form.notes.trim() || null,
    })
    setSending(false)
    if (error) {
      if (isNetworkError(error)) { setError('Sem conexão. Toque em Confirmar de novo: o pedido não será duplicado.'); return }
      const msg = errorMessage(error)
      if (/chave já foi utilizada/i.test(msg)) setDraft((d) => ({ ...d, key: undefined }))
      if (/não está mais disponível|fora da disponibilidade/i.test(msg)) { setDraft((d) => ({ ...d, slot: undefined, key: undefined })); setReload((r) => r + 1) }
      setError(msg)
      return
    }
    const row = Array.isArray(data) ? data[0] : data
    localStorage.setItem('bls.form.' + uid, JSON.stringify({ ...form, notes: '' }))
    sessionStorage.removeItem(DRAFT_KEY)
    setDone({ status: row?.booking_status ?? 'pending' })
  }

  if (done) {
    return (
      <div className="stack center">
        <div className="success-mark">✓</div>
        <h1>{done.status === 'approved' ? 'Horário confirmado!' : 'Solicitação enviada!'}</h1>
        <p className="muted">
          {service?.name} · {draft.date && longDate(draft.date)} às {draft.slot?.local_time}.
        </p>
        {done.status !== 'approved' && (
          <p className="note">Seu horário depende da confirmação do profissional, que pode ajustar o intervalo entre atendimentos e o deslocamento conforme a sua região. Você recebe a confirmação em Meus horários.</p>
        )}
        <Link to="/conta" className="btn primary">Ver meus horários</Link>
        <button className="btn ghost" onClick={() => { setDone(null); setDraft({}); }}>Fazer outro agendamento</button>
      </div>
    )
  }

  return (
    <div className="stack">
      <Link to="/perfil" className="link left">← Voltar</Link>
      <div>
        <h1>Agendar</h1>
        <p className="muted">{displayName(catalog) ?? org?.name}</p>
      </div>
      {catalogError && !catalog && <p className="alert">{catalogError}</p>}

      <section>
        <h2><span className="step">1</span> Serviço</h2>
        <div className="list">
          {(catalog?.services ?? []).map((s) => (
            <button key={s.id} className={'card row selectable' + (s.id === draft.serviceId ? ' selected' : '')} onClick={() => { update({ serviceId: s.id }); scrollTo('passo-dia') }}>
              <div><strong>{s.name}</strong><div className="muted small">{s.duration_minutes} min</div></div>
              <span className="price">{brl(Number(s.price))}</span>
            </button>
          ))}
        </div>
      </section>

      {professionals.length > 1 && (
        <section>
          <h2>Profissional</h2>
          <div className="chips">
            {professionals.map((p) => (
              <button key={p.id} className={'chip' + (p.id === professionalId ? ' on' : '')} onClick={() => update({ professionalId: p.id })}>{p.display_name}</button>
            ))}
          </div>
        </section>
      )}

      {service && (
        <section id="passo-dia">
          <h2><span className="step">2</span> Dia</h2>
          <div className="days">
            {days.map((d) => {
              const l = dayLabel(d)
              return (
                <button key={d} className={'day' + (d === draft.date ? ' on' : '')} onClick={() => { update({ date: d }); scrollTo('passo-horario') }}>
                  <span className="small">{l.wd}</span><strong>{l.day}</strong><span className="small">{l.month}</span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {service && draft.date && (
        <section id="passo-horario">
          <h2><span className="step">3</span> Horário</h2>
          {slots === null && <p className="muted">Buscando horários…</p>}
          {slotsError && <p className="alert">{slotsError}</p>}
          {notice > 0 && <p className="muted small">Pelo app, os horários começam com pelo menos {noticeText(notice)} de antecedência.</p>}
          {slots && slots.length === 0 && !slotsError && (
            next ? (
              <div className="card stack tight">
                <span className="muted">Sem horários livres neste dia.</span>
                <button className="btn primary" onClick={() => { update({ date: next.date, slot: next.slot }); scrollTo('passo-dados') }}>
                  <span>Próximo horário: {longDate(next.date)} às {next.slot.local_time}</span>
                </button>
              </div>
            ) : <p className="muted">{next === null ? 'Sem horários livres nos próximos dias.' : 'Sem horários livres neste dia. Procurando o próximo…'}</p>
          )}
          <div className="slots">
            {slots?.map((s) => (
              <button key={s.starts_at} className={'slot' + (s.starts_at === draft.slot?.starts_at ? ' on' : '')} onClick={() => { update({ date: draft.date, slot: s }); scrollTo('passo-dados') }}>{s.local_time}</button>
            ))}
          </div>
        </section>
      )}

      {draft.slot && service && (
        <section id="passo-dados">
          <h2><span className="step">4</span> Seus dados</h2>
          {!session ? (
            <div className="card stack">
              <p>Para confirmar, entre com sua conta. Leva menos de um minuto.</p>
              <button className="btn primary" onClick={() => nav('/entrar?voltar=/agendar')}>Entrar ou criar conta</button>
            </div>
          ) : (
            <form className="stack" onSubmit={submit}>
              <label>Nome<input required value={form.name} onChange={set('name')} autoComplete="name" /></label>
              <label>Telefone (WhatsApp)<input required inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="(11) 99999-9999" /></label>
              <label>E-mail <span className="muted small">(opcional)</span><input type="email" value={form.email} onChange={set('email')} autoComplete="email" /></label>
              <div className="grid2">
                <label className="span2">Endereço<input required value={form.address} onChange={set('address')} autoComplete="address-line1" placeholder="Rua, avenida…" /></label>
                <label>Número<input value={form.number} onChange={set('number')} inputMode="numeric" /></label>
                <label>Bairro<input required value={form.neighborhood} onChange={set('neighborhood')} /></label>
                <label className="span2">Cidade<input required value={form.city} onChange={set('city')} autoComplete="address-level2" /></label>
              </div>
              <label>Observações <span className="muted small">(opcional)</span><textarea rows={2} value={form.notes} onChange={set('notes')} placeholder="Ponto de referência, portaria…" /></label>

              <div className="card summary">
                <div><span className="muted">Serviço</span><strong>{service.name}</strong></div>
                <div><span className="muted">Quando</span><strong>{longDate(draft.date!)} · {draft.slot.local_time}</strong></div>
                <div><span className="muted">Valor</span><strong>{brl(Number(service.price))}</strong></div>
              </div>
              <p className="muted small">O pedido fica pendente até o profissional confirmar o horário.</p>
              {error && <p className="alert">{error}</p>}
              <button className="btn primary big" disabled={sending}>{sending ? 'Enviando…' : 'Confirmar agendamento'}</button>
            </form>
          )}
        </section>
      )}
    </div>
  )
}
