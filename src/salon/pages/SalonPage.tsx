import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../auth'
import { supabase } from '../../lib/supabase'
import { addDays, brl, dayLabel, dur, errorMessage, fmtTime, longDate, newKey, onlyDigits, fmtPhone, todayISO, type PubCatalog, type Slot } from '../lib'
import { useReturnAfterLogin } from './Login'

type Pick = { service_id: string; professional_id: string | null }
type Draft = { picks: Pick[]; mode: 'sequence' | 'parallel'; date: string; slot: string | null }
const draftKey = (slug: string) => 'bls.salon.draft.' + slug

export default function SalonPage() {
  useReturnAfterLogin()
  const { slug = '' } = useParams()
  const { session } = useAuth()
  const nav = useNavigate()
  const [cat, setCat] = useState<PubCatalog | null | undefined>(undefined)
  const [filter, setFilter] = useState<string | 'all'>('all')
  const saved = useMemo<Draft | null>(() => { try { return JSON.parse(sessionStorage.getItem(draftKey(slug)) ?? 'null') } catch { return null } }, [slug])
  const [picks, setPicks] = useState<Pick[]>(saved?.picks ?? [])
  const [mode, setMode] = useState<'sequence' | 'parallel'>(saved?.mode ?? 'sequence')
  const [date, setDate] = useState(saved?.date && saved.date >= todayISO() ? saved.date : todayISO())
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [slotErr, setSlotErr] = useState<string | null>(null)
  const [slot, setSlot] = useState<Slot | null>(null)
  const wantedSlot = useRef<string | null>(saved?.slot ?? null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<{ status: string } | null>(null)
  const key = useRef(newKey())

  useEffect(() => {
    supabase.rpc('get_salon_catalog_v1', { p_organization_slug: slug }).then(({ data }) => setCat((data as PubCatalog | null) ?? null))
  }, [slug])
  useEffect(() => {
    const m = session?.user.user_metadata as { full_name?: string; name?: string; phone?: string } | undefined
    if (m && !name) setName(m.full_name || m.name || '')
  }, [session]) // eslint-disable-line react-hooks/exhaustive-deps

  const services = cat?.services ?? []
  const pros = cat?.professionals ?? []
  const svc = (id: string) => services.find((s) => s.id === id)
  const proName = (id: string | null) => pros.find((p) => p.id === id)?.display_name ?? 'Sem preferência'
  const eligible = (serviceId: string) => {
    const s = svc(serviceId)
    return !s || s.professional_ids.length === 0 ? pros : pros.filter((p) => s.professional_ids.includes(p.id))
  }
  const effMode = picks.length > 1 ? mode : 'sequence'
  const total = picks.reduce((t, p) => t + (svc(p.service_id)?.price ?? 0), 0)
  const minutes = effMode === 'parallel'
    ? Math.max(0, ...picks.map((p) => svc(p.service_id)?.duration_minutes ?? 0))
    : picks.reduce((t, p) => t + (svc(p.service_id)?.duration_minutes ?? 0), 0)
  const itemsJson = JSON.stringify(picks)

  // Horários livres: o servidor recalcula tudo (o app só mostra).
  useEffect(() => {
    setSlot(null); setSlotErr(null)
    if (!picks.length || !cat) { setSlots(null); return }
    let alive = true
    setSlots(null)
    supabase.rpc('get_salon_available_slots_v1', { p_organization_slug: slug, p_date: date, p_items: picks, p_mode: effMode })
      .then(({ data, error }) => {
        if (!alive) return
        if (error) { setSlotErr(errorMessage(error)); setSlots([]); return }
        const list = ((data as { slots?: Slot[] } | null)?.slots ?? [])
        setSlots(list)
        if (wantedSlot.current) { setSlot(list.find((x) => x.starts_at === wantedSlot.current) ?? null); wantedSlot.current = null }
      })
    return () => { alive = false }
  }, [slug, date, itemsJson, effMode, cat]) // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(id: string) {
    setDone(null); setErr(null)
    setPicks((cur) => cur.some((p) => p.service_id === id) ? cur.filter((p) => p.service_id !== id) : cur.length >= 6 ? cur : [...cur, { service_id: id, professional_id: null }])
  }
  function setPro(serviceId: string, pro: string | null) {
    setPicks((cur) => cur.map((p) => p.service_id === serviceId ? { ...p, professional_id: pro } : p))
  }

  function goLogin() {
    sessionStorage.setItem(draftKey(slug), JSON.stringify({ picks, mode, date, slot: slot?.starts_at ?? null } satisfies Draft))
    nav('/entrar?voltar=' + encodeURIComponent('/s/' + slug))
  }

  async function confirm() {
    if (!slot) return
    setBusy(true); setErr(null)
    const { data, error } = await supabase.rpc('submit_salon_visit_v1', {
      p_organization_slug: slug, p_starts_at: slot.starts_at, p_items: picks, p_mode: effMode,
      p_name: name.trim(), p_phone: onlyDigits(phone), p_idempotency_key: key.current, p_notes: notes.trim() || null,
    })
    setBusy(false)
    if (error) {
      setErr(errorMessage(error))
      if (/ocupado|disponível/i.test(error.message)) { key.current = newKey(); setSlot(null); setSlots(null)
        supabase.rpc('get_salon_available_slots_v1', { p_organization_slug: slug, p_date: date, p_items: picks, p_mode: effMode })
          .then(({ data: d }) => setSlots(((d as { slots?: Slot[] } | null)?.slots ?? [])))
      }
      return
    }
    const row = (Array.isArray(data) ? data[0] : data) as { visit_status: string } | null
    sessionStorage.removeItem(draftKey(slug))
    setDone({ status: row?.visit_status ?? 'pending' })
  }

  if (cat === undefined) return <div className="stack"><div className="card sk" /><div className="card sk" /></div>
  if (cat === null) return (
    <div className="stack narrow">
      <p className="alert">Este salão não está disponível para agendamento agora.</p>
      <Link to="/" className="btn">Ver outros salões</Link>
    </div>
  )

  const o = cat.organization
  if (done) return (
    <div className="stack narrow">
      <p className="eyebrow">{o.name}</p>
      <h1>{done.status === 'approved' ? 'Horário confirmado' : 'Pedido enviado'}</h1>
      <p className="muted">{done.status === 'approved'
        ? 'Seu horário já está confirmado. Você acompanha tudo em Meus horários.'
        : 'O salão vai confirmar seu pedido. Você acompanha o status em Meus horários.'}</p>
      <div className="actions">
        <Link to="/minhas" className="btn primary">Meus horários</Link>
        <button className="btn" onClick={() => { setDone(null); setPicks([]); key.current = newKey() }}>Agendar outro</button>
      </div>
    </div>
  )

  const shown = services.filter((s) => filter === 'all' || s.category_id === filter)
  const days = Array.from({ length: 21 }, (_, i) => addDays(todayISO(), i))

  return (
    <div className="stack">
      <section className="hero">
        <p className="eyebrow">Agendar</p>
        <h1>{o.name}</h1>
        <p className="small muted">{[o.address, o.region, o.city].filter(Boolean).join(' · ')}</p>
      </section>

      <div className="section-title"><h2>1. Serviços</h2><span className="small muted">até 6</span></div>
      {cat.categories.length > 0 && (
        <div className="chips">
          <button className={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>Todos</button>
          {cat.categories.map((c) => <button key={c.id} className={'chip' + (filter === c.id ? ' on' : '')} onClick={() => setFilter(c.id)}>{c.name}</button>)}
        </div>
      )}
      {services.length === 0 ? <p className="muted">Este salão ainda não tem serviços para agendar online.</p> : (
        <div className="stack tight">
          {shown.map((s) => {
            const on = picks.some((p) => p.service_id === s.id)
            return (
              <button key={s.id} className={'card pick row' + (on ? ' on' : '')} onClick={() => toggle(s.id)} aria-pressed={on}>
                <div>
                  <h3>{s.name}</h3>
                  {s.description && <p className="small muted">{s.description}</p>}
                  <p className="small muted">{dur(s.duration_minutes)}</p>
                </div>
                <span className="price">{brl(Number(s.price))}</span>
              </button>
            )
          })}
        </div>
      )}

      {picks.length > 0 && (
        <>
          <h2>2. Profissional</h2>
          <div className="stack tight">
            {picks.map((p) => (
              <label key={p.service_id}>{svc(p.service_id)?.name}
                <select value={p.professional_id ?? ''} onChange={(e) => setPro(p.service_id, e.target.value || null)}>
                  <option value="">Sem preferência</option>
                  {eligible(p.service_id).map((x) => <option key={x.id} value={x.id}>{x.display_name}</option>)}
                </select>
              </label>
            ))}
          </div>
          {picks.length > 1 && (
            <div className="stack tight">
              <h3>Como prefere ser atendida?</h3>
              <div className="chips">
                <button className={'chip' + (mode === 'sequence' ? ' on' : '')} onClick={() => setMode('sequence')}>Um serviço depois do outro</button>
                <button className={'chip' + (mode === 'parallel' ? ' on' : '')} onClick={() => setMode('parallel')}>Ao mesmo tempo</button>
              </div>
              {mode === 'parallel' && <p className="small muted">Ao mesmo tempo, cada serviço é feito por uma profissional diferente.</p>}
            </div>
          )}

          <h2>3. Dia e horário</h2>
          <div className="days">
            {days.map((d) => { const l = dayLabel(d); return (
              <button key={d} className={'day' + (d === date ? ' on' : '')} onClick={() => setDate(d)}><span>{l.wd}</span><b>{l.day}</b><span>{l.month}</span></button>
            ) })}
          </div>
          <p className="small muted" data-cap>{longDate(date)}</p>
          {slotErr ? <p className="alert">{slotErr}</p> : slots === null ? <div className="card sk" /> : slots.length === 0 ? (
            <p className="muted">Sem horários livres neste dia para essa combinação. Tente outro dia ou outra profissional.</p>
          ) : (
            <div className="slots">
              {slots.map((s) => <button key={s.starts_at} className={'slot' + (slot?.starts_at === s.starts_at ? ' on' : '')} onClick={() => setSlot(s)}>{s.local_time}</button>)}
            </div>
          )}
        </>
      )}

      {slot && (
        <div className="card stack">
          <h2>Resumo</h2>
          <div>
            {slot.items.map((it) => (
              <div className="item-line" key={it.service_id}>
                <span>{fmtTime(it.starts_at)} · {svc(it.service_id)?.name}<br /><span className="small muted">com {proName(it.professional_id)}</span></span>
                <span>{brl(Number(svc(it.service_id)?.price ?? 0))}</span>
              </div>
            ))}
          </div>
          <div className="total"><span>Total · {dur(minutes)}</span><span>{brl(total)}</span></div>
          {!session ? (
            <>
              <p className="small muted">Para pedir o horário, entre ou crie sua conta. Sua escolha fica guardada.</p>
              <button className="btn primary block" onClick={goLogin}>Entrar para confirmar</button>
            </>
          ) : (
            <>
              <label>Seu nome<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
              <label>WhatsApp<input inputMode="tel" value={fmtPhone(phone)} onChange={(e) => setPhone(onlyDigits(e.target.value))} placeholder="(11) 90000-0000" autoComplete="tel" /></label>
              <label>Observação (opcional)<textarea maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
              {err && <p className="alert">{err}</p>}
              <button className="btn accent block" disabled={busy || name.trim().length < 2 || onlyDigits(phone).length < 10} onClick={confirm}>
                {busy ? 'Enviando…' : 'Pedir este horário'}
              </button>
            </>
          )}
        </div>
      )}
      {o.phone && <p className="small muted">Dúvidas? Fale com o salão: {fmtPhone(o.phone)}</p>}
    </div>
  )
}
