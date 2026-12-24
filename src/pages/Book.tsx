import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth'
import { getAccount } from '../lib/account'
import Avatar from '../lib/Avatar'
import { displayName, hasTeam, useCatalog } from '../lib/catalog'
import { useOrg, useOwnHost } from '../lib/org'
import { showcaseUrl } from '../lib/showcase'
import { addDays, brl, dayLabel, fmtPhone, longDate, onlyDigits, todayISO } from '../lib/format'
import { errorMessage, isNetworkError, supabase } from '../lib/supabase'
import { reloadBookings } from '../lib/bookings'
import { useCached } from '../lib/cache'
import { usePrecosDaRegiao, type AreaPrice } from '../lib/precosRegiao'
import { naRegiao, useRegiao } from '../lib/regiaoCliente'
import { AvisoPrecos, BarraRegiao, Preco } from './Regiao'
import BackLinks from './BackLinks'
import TeamList from './TeamList'

type Slot = { starts_at: string; ends_at: string; local_time: string }
type Draft = { serviceId?: string; professionalId?: string; date?: string; slot?: Slot; key?: string }
type Form = { name: string; phone: string; email: string; address: string; number: string; neighborhood: string; city: string; notes: string }

const DRAFT_KEY = 'bls.draft'
const emptyForm: Form = { name: '', phone: '', email: '', address: '', number: '', neighborhood: '', city: '', notes: '' }
const ADDRESS = ['address', 'number', 'neighborhood', 'city'] as const

const noticeText = (m: number) => m % 1440 === 0 ? (m === 1440 ? '24 horas' : `${m / 1440} dias`) : m % 60 === 0 ? `${m / 60} hora${m > 60 ? 's' : ''}` : `${m} minutos`

function loadDraft(): Draft {
  try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || '{}') } catch { return {} }
}

/** Cada barbeiro tem a própria tela de agenda: trocar de barbeiro recomeça a escolha do horário. */
export default function Book() {
  const [params] = useSearchParams()
  return <Booking key={params.get('profissional') ?? ''} />
}

function Booking() {
  const org = useOrg()
  const ownHost = useOwnHost()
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
    // Outro barbeiro: os horários são outros.
    return p && p !== next.professionalId ? { ...next, professionalId: p, slot: undefined, key: undefined } : next
  })
  const [found, setFound] = useState<{ query: string; slots: Slot[] } | null>(null)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(emptyForm)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ status: string } | null>(null)
  const [reload, setReload] = useState(0)
  const [quote, setQuote] = useState<{ key: string; price: AreaPrice | null } | null>(null)
  const [next, setNext] = useState<{ date: string; slot: Slot } | null | undefined>(undefined)

  useEffect(() => { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) }, [draft])
  const scrollTo = (id: string) => setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120)

  useEffect(() => { if (params.get('profissional')) window.scrollTo(0, 0) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const services = catalog?.services ?? []
  const service = services.find((s) => s.id === draft.serviceId)
  const professionals = catalog?.professionals ?? []
  // Com equipe, primeiro o barbeiro; a agenda dele já abre com os horários de hoje.
  const team = hasTeam(catalog)
  const professional = team ? professionals.find((p) => p.id === params.get('profissional')) : professionals[0]
  const professionalId = professional?.id
  const date = draft.date ?? (team ? todayISO() : undefined)
  // Antes de escolher o serviço, a agenda do barbeiro mostra os horários em que cabe o serviço mais curto.
  const probe = service ?? (team ? [...services].sort((a, b) => a.duration_minutes - b.duration_minutes)[0] : undefined)
  const probeId = probe?.id
  const days = useMemo(() => Array.from({ length: 30 }, (_, i) => addDays(todayISO(), i)), [])

  // Muda serviço, profissional ou dia: nova intenção, nova chave.
  const update = (patch: Draft) => setDraft((d) => ({ ...d, ...patch, slot: 'slot' in patch ? patch.slot : undefined, key: undefined }))

  // Antecedência mínima definida pelo profissional: esconde os horários próximos demais.
  const { data: noticeData, error: noticeError } = useCached(ORG_SLUG ? `antecedencia|${ORG_SLUG}` : null, async () => {
    const { data, error } = await supabase.rpc('get_booking_notice_v1', { p_organization_slug: ORG_SLUG })
    if (error) throw error
    return Number(data ?? 0)
  })
  const notice = noticeData ?? 0
  const noticeReady = noticeData !== undefined || !!noticeError

  const query = [ORG_SLUG, professionalId, probeId, date].join('|')
  // Os horários são sempre consultados na hora; nunca vêm de uma visita anterior à tela.
  useEffect(() => {
    if (!probeId || !professionalId || !date) { setFound(null); return }
    let alive = true
    setFound(null); setSlotsError(null)
    supabase.rpc('get_public_available_slots', {
      p_organization_slug: ORG_SLUG, p_professional_id: professionalId, p_service_id: probeId, p_date: date,
    }).then(({ data, error }) => {
      if (!alive) return
      if (error) { setSlotsError(errorMessage(error)); setFound({ query, slots: [] }); return }
      setFound({ query, slots: (data?.slots ?? []) as Slot[] })
    })
    return () => { alive = false }
  }, [probeId, professionalId, date, reload, ORG_SLUG, query])

  // A antecedência é aplicada aqui: quando ela chega, os horários não são buscados de novo.
  const slots = useMemo(() => {
    if (found?.query !== query || !noticeReady) return null
    const min = Date.now() + notice * 60000
    return found.slots.filter((s) => new Date(s.starts_at).getTime() >= min)
  }, [found, query, noticeReady, notice])

  // Dia sem horário: o banco procura o próximo horário possível (já com a antecedência).
  const emptyDay = !!slots && slots.length === 0 && !slotsError
  useEffect(() => {
    setNext(undefined)
    if (!emptyDay || !probeId || !professionalId || !date) return
    let alive = true
    supabase.rpc('get_next_public_slot_v1', {
      p_organization_slug: ORG_SLUG, p_professional_id: professionalId, p_service_id: probeId, p_from: date,
    }).then(({ data: n }) => { if (alive) setNext(n?.slot ? { date: n.date as string, slot: n.slot as Slot } : null) })
    return () => { alive = false }
  }, [emptyDay, probeId, professionalId, date, ORG_SLUG])

  // O horário escolhido saiu da lista: foi ocupado ou o serviço escolhido depois é mais longo.
  const lost = !!draft.slot && !!slots && !slots.some((s) => s.starts_at === draft.slot!.starts_at)
  const slot = lost ? undefined : draft.slot
  useEffect(() => { if (lost) scrollTo('passo-horario') }, [lost])

  // Exclusive: o preço pode mudar pela região. Quem calcula é o servidor, com a mesma regra que grava o pedido.
  const exclusive = catalog?.organization.organization_type === 'solo'
  const asksPrice = exclusive && !!session && !!service && !!slot && form.city.trim().length > 1 && form.neighborhood.trim().length > 1
  const priceKey = asksPrice ? JSON.stringify([ORG_SLUG, service.id, form.neighborhood.trim(), form.city.trim()]) : ''
  const askPrice = async (k: string) => {
    const [slug, id, neighborhood, city] = JSON.parse(k) as string[]
    const { data, error } = await supabase.rpc('get_area_price_v1', { p_organization_slug: slug, p_service_id: id, p_neighborhood: neighborhood, p_city: city })
    if (error) throw error
    return (data ?? null) as AreaPrice | null
  }
  useEffect(() => {
    if (!priceKey) return
    let alive = true
    const t = setTimeout(() => { askPrice(priceKey).then((price) => { if (alive) setQuote({ key: priceKey, price }) }, () => { /* confere de novo ao confirmar */ }) }, 400)
    return () => { alive = false; clearTimeout(t) }
  }, [priceKey])
  const priced = quote?.key === priceKey ? quote : null
  // Antes de ter o endereço completo, vale o preço mostrado na lista, o da região escolhida.
  const uid = session?.user.id
  const regiao = useRegiao(uid)
  const { precos, falhou, carregando } = usePrecosDaRegiao(org?.slug, services, regiao, exclusive)
  const mesmaRegiao = naRegiao(regiao, form)
  const listed = service && mesmaRegiao ? precos?.[service.id] : undefined
  const total = Number((priced ? priced.price : listed)?.total ?? service?.price ?? 0)

  // Preenche o formulário: na hora com o último envio salvo no aparelho e, em seguida, com a Minha conta. O que a pessoa já digitou fica.
  const typed = useRef(new Set<keyof Form>())
  useEffect(() => {
    if (!uid) return
    let alive = true
    const fill = (d: Partial<Form>) => setForm((f) => {
      const next = { ...f }
      for (const k of Object.keys(emptyForm) as (keyof Form)[]) if (d[k] && k !== 'notes' && !typed.current.has(k)) next[k] = d[k]
      return next
    })
    const meta = session?.user.user_metadata ?? {}
    const saved = localStorage.getItem('bls.form.' + uid)
    // Endereço guardado de outra região não serve para a escolhida: fica só a cidade dela, e a pessoa completa.
    const last: Partial<Form> = saved ? JSON.parse(saved) : { name: meta.full_name || meta.name, email: session?.user.email }
    const inRegion = { address: '', number: '', neighborhood: regiao?.neighborhood ?? '', city: regiao?.city ?? '' }
    fill(naRegiao(regiao, last) ? last : { ...last, ...inRegion })
    getAccount().then((a) => {
      if (!alive) return
      fill({ name: a.name, phone: fmtPhone(a.phone), email: a.contact_email })
      // O endereço vai inteiro: não mistura a rua de um com o número de outro.
      if (ADDRESS.some((k) => typed.current.has(k)) || !naRegiao(regiao, a)) return
      if (a.address) setForm((f) => ({ ...f, address: a.address, number: a.number, neighborhood: a.neighborhood, city: a.city }))
      // Só a cidade (ou o bairro) na conta: aproveita, se não houver outro endereço no lugar.
      else setForm((f) => f.address ? f : { ...f, neighborhood: a.neighborhood || f.neighborhood, city: a.city || f.city })
    }).catch(() => { /* sem a conta, a pessoa preenche aqui */ })
    return () => { alive = false }
  }, [uid]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    typed.current.add(k)
    setForm((f) => ({ ...f, [k]: k === 'phone' ? fmtPhone(e.target.value) : e.target.value }))
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!service || !professionalId || !slot || sending) return
    if (onlyDigits(form.phone).length < 10) { setError('Informe um telefone com DDD.'); return }
    setError(null); setSending(true)
    // O valor mostrado é o que vai ser gravado: se ainda não chegou ou mudou, mostra antes de enviar.
    if (priceKey) {
      try {
        const price = await askPrice(priceKey)
        const now = price?.total ?? Number(service.price)
        setQuote({ key: priceKey, price })
        if (now !== total) { setSending(false); setError(`Na sua região o valor é ${brl(now)}. Confira e toque em Confirmar de novo.`); return }
      } catch (e) {
        setSending(false); setError(isNetworkError(e) ? 'Sem conexão. Toque em Confirmar de novo.' : errorMessage(e)); return
      }
    }
    const key = draft.key ?? crypto.randomUUID()
    if (!draft.key) setDraft((d) => ({ ...d, key }))
    const { data, error } = await supabase.rpc('submit_authenticated_booking_request_v2', {
      p_organization_slug: ORG_SLUG,
      p_professional_id: professionalId,
      p_name: form.name.trim(),
      p_phone: onlyDigits(form.phone),
      p_email: form.email.trim() || null,
      p_service_id: service.id,
      p_starts_at: slot.starts_at,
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
    if (uid) reloadBookings(uid)
    setDone({ status: row?.booking_status ?? 'pending' })
  }

  if (done) {
    return (
      <div className="stack center">
        <div className="success-mark">✓</div>
        <h1>{done.status === 'approved' ? 'Horário confirmado!' : 'Solicitação enviada!'}</h1>
        <p className="muted">
          {service?.name}{team && professional ? ` com ${professional.display_name}` : ''} · {date && longDate(date)} às {draft.slot?.local_time}.
        </p>
        {done.status !== 'approved' && (
          <p className="note">Seu horário depende da confirmação do profissional, que pode ajustar o intervalo entre atendimentos e o deslocamento conforme a sua região. Você recebe a confirmação em Meus horários.</p>
        )}
        <Link to="/conta" className="btn primary">Ver meus horários</Link>
        <button className="btn ghost" onClick={() => { setDone(null); setDraft({}); }}>Fazer outro agendamento</button>
      </div>
    )
  }

  const afterTime = service ? 'passo-dados' : 'passo-servico'
  const serviceStep = (n: number) => (
    <section id="passo-servico">
      <h2><span className="step">{n}</span> Serviço</h2>
      {exclusive && <BarraRegiao regiao={regiao} semRegiao="Preço normal" />}
      <AvisoPrecos regiao={regiao} precos={precos} falhou={falhou} />
      <div className="list">
        {services.map((s) => (
          <button key={s.id} className={'card row selectable' + (s.id === draft.serviceId ? ' selected' : '')}
            onClick={() => { update({ serviceId: s.id, slot: team ? slot : undefined }); scrollTo(team ? 'passo-dados' : 'passo-dia') }}>
            <div><strong>{s.name}</strong><div className="muted small">{s.duration_minutes} min</div></div>
            <Preco base={Number(s.price)} area={precos?.[s.id]} carregando={carregando} />
          </button>
        ))}
      </div>
    </section>
  )
  const dayStep = (n: number) => (
    <section id="passo-dia">
      <h2><span className="step">{n}</span> Dia</h2>
      <div className="days">
        {days.map((d) => {
          const l = dayLabel(d)
          return (
            <button key={d} className={'day' + (d === date ? ' on' : '')} onClick={() => { update({ date: d }); scrollTo('passo-horario') }}>
              <span className="small">{l.wd}</span><strong>{l.day}</strong><span className="small">{l.month}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
  const timeStep = (n: number) => (
    <section id="passo-horario">
      <h2><span className="step">{n}</span> Horário</h2>
      {slots === null && <p className="muted">Buscando horários…</p>}
      {slotsError && <p className="alert">{slotsError}</p>}
      {lost && !slotsError && (
        <p className="alert">{service ? `${service.name} (${service.duration_minutes} min) não cabe no horário das ${draft.slot!.local_time}.` : `O horário das ${draft.slot!.local_time} não está mais livre.`} Escolha outro horário.</p>
      )}
      {notice > 0 && <p className="muted small">Pelo app, os horários começam com pelo menos {noticeText(notice)} de antecedência.</p>}
      {slots && slots.length === 0 && !slotsError && (
        next ? (
          <div className="card stack tight">
            <span className="muted">Sem horários livres neste dia.</span>
            <button className="btn primary" onClick={() => { update({ date: next.date, slot: next.slot }); scrollTo(afterTime) }}>
              <span>Próximo horário: {longDate(next.date)} às {next.slot.local_time}</span>
            </button>
          </div>
        ) : <p className="muted">{next === null ? 'Sem horários livres nos próximos dias.' : 'Sem horários livres neste dia. Procurando o próximo…'}</p>
      )}
      <div className="slots">
        {slots?.map((s) => (
          <button key={s.starts_at} className={'slot' + (s.starts_at === slot?.starts_at ? ' on' : '')} onClick={() => { update({ date, slot: s }); scrollTo(afterTime) }}>{s.local_time}</button>
        ))}
      </div>
    </section>
  )

  // Barbearia com equipe: sem barbeiro escolhido, a primeira tela é a equipe.
  if (team && !professional) {
    return (
      <div className="stack">
        <Link to="/perfil" className="link left">← Voltar para a barbearia</Link>
        <div>
          <h1>Escolha o barbeiro</h1>
          <p className="muted">{displayName(catalog) ?? org?.name}</p>
        </div>
        <TeamList professionals={professionals} />
      </div>
    )
  }

  return (
    <div className="stack">
      {team && professional ? <>
        <BackLinks ownHost={ownHost} />
        <div className="feed-head">
          <Avatar url={professional.photo_path && showcaseUrl(professional.photo_path)} name={professional.display_name} />
          <div>
            <h1>{professional.display_name}</h1>
            <p className="muted small">{displayName(catalog)}</p>
          </div>
        </div>
      </> : <>
        <Link to="/perfil" className="link left">← Voltar</Link>
        <div>
          <h1>Agendar</h1>
          <p className="muted">{displayName(catalog) ?? org?.name}</p>
        </div>
      </>}
      {catalogError && !catalog && <p className="alert">{catalogError}</p>}

      {team
        ? <>{dayStep(1)}{timeStep(2)}{slot && serviceStep(3)}</>
        : <>{serviceStep(1)}{service && dayStep(2)}{service && date && timeStep(3)}</>}

      {slot && service && (
        <section id="passo-dados">
          <h2><span className="step">4</span> Seus dados</h2>
          {!session ? (
            <div className="card stack">
              <p>Para confirmar, entre com sua conta. Leva menos de um minuto.</p>
              <button className="btn primary" onClick={() => nav('/entrar?voltar=' + encodeURIComponent('/agendar' + (team ? `?profissional=${professionalId}` : '')))}>Entrar ou criar conta</button>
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
                {team && <div><span className="muted">Barbeiro</span><strong>{professional?.display_name}</strong></div>}
                <div><span className="muted">Quando</span><strong>{longDate(date!)} · {slot.local_time}</strong></div>
                <div><span className="muted">Valor</span><strong>{priceKey && !priced ? 'Calculando…' : brl(total)}</strong></div>
                {!!priced?.price?.amount && <p className="muted small">{brl(Number(priced.price.base))} do serviço {priced.price.amount < 0 ? 'com desconto' : 'com acréscimo'} de {brl(Math.abs(priced.price.amount))} para {priced.price.area}.</p>}
                {priced?.price && !mesmaRegiao && <p className="muted small">O valor segue o endereço do atendimento, que está fora da região escolhida.</p>}
                {priced?.price?.outside && <p className="muted small">Seu endereço está fora das regiões cadastradas. O profissional confere antes de confirmar.</p>}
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
