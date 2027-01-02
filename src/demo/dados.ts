// Dados fictícios da demonstração, montados em volta do dia de hoje para a agenda e os relatórios nunca ficarem vazios.
import { dadosVazios } from '../gestao/demoData'
import type { Comanda, Dados, Perfil } from '../gestao/types'
import { paraLinhas } from '../gestao/store'
import { addDays, spToIso, todayISO, weekdayOf } from '../lib/format'
import { LOGO_WHITE } from '../lib/demo'

export type Linha = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export type Banco = Record<string, Linha[]>

export const PERMISSOES = {
  manage_own_appointments: true, block_own_hours: true, edit_own_hours: false, view_own_commissions: true, view_own_sales: true,
  view_clients: true, close_comandas: true, reopen_comandas: false, view_visagismo: false,
}
const PERMISSOES_SALAO = { manage_own_appointments: true, manage_own_clients: true, view_clients: true, block_own_hours: true, edit_own_hours: false, view_own_reports: true }

const CLIENTES = ['Lucas Exemplo', 'Mateus Exemplo', 'Pedro Exemplo', 'Gustavo Exemplo', 'Bruno Exemplo', 'Thiago Exemplo', 'Felipe Exemplo', 'Renato Exemplo', 'Vitor Exemplo', 'Daniel Exemplo', 'Caio Exemplo', 'Igor Exemplo']
const CLIENTES_SALAO = ['Ana Exemplo', 'Beatriz Exemplo', 'Camila Exemplo', 'Débora Exemplo', 'Elisa Exemplo', 'Fernanda Exemplo', 'Gabriela Exemplo', 'Helena Exemplo', 'Isabela Exemplo', 'Júlia Exemplo']
const BAIRROS = ['Centro', 'Cambuí', 'Taquaral', 'Barão Geraldo']
const TURNOS = [['09:00', '12:00'], ['13:00', '19:00']]
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export const minutos = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

type Servico = [nome: string, preco: number, duracao: number, categoria?: string]
type Pessoa = { nome: string; user?: string; bio?: string; papel?: string }
type Empresa = {
  id: string; nome: string; slug: string; tipo: 'barbershop' | 'solo'; conta: string; segmento: 'barber' | 'salon'; produto: string; perfil: Perfil
  plano: string; faixa: string; bio: string; logo: string | null; regiao: string; equipe: Pessoa[]; servicos: Servico[]
}

const EMPRESAS: Empresa[] = [
  { id: 'o-pro', nome: 'Barbearia Modelo', slug: 'barbearia-modelo', tipo: 'barbershop', conta: 'owner_team', segmento: 'barber', produto: 'barber_pro', perfil: 'equipe', plano: 'standard', faixa: 'equipe_5',
    bio: 'Barbearia de bairro com hora marcada, café e três profissionais.', logo: 'logo/BM/5b4636', regiao: 'Centro',
    equipe: [{ nome: 'André Modelo', user: 'u-pro', papel: 'owner', bio: 'Barbeiro há 12 anos. Especialista em degradê e barba na navalha.' }, { nome: 'João Modelo', user: 'u-joao', bio: 'Cortes clássicos na tesoura e atendimento infantil.' }, { nome: 'Caio Modelo', user: 'u-caio', bio: 'Platinado, luzes e cortes modernos.' }],
    servicos: [['Corte', 50, 30], ['Barba', 40, 30], ['Corte e barba', 80, 60], ['Sobrancelha', 20, 30], ['Platinado', 150, 90]] },
  { id: 'o-exclusive', nome: 'Rafael Modelo a Domicílio', slug: 'rafael-modelo', tipo: 'solo', conta: 'exclusive', segmento: 'barber', produto: 'barber_exclusive', perfil: 'domicilio', plano: 'standard', faixa: 'individual',
    bio: 'Atendo na sua casa ou no seu trabalho, com tudo o que uma barbearia tem.', logo: 'exclusive/rafael', regiao: 'Cambuí',
    equipe: [{ nome: 'Rafael Modelo', user: 'u-exclusive', papel: 'owner' }],
    servicos: [['Corte em casa', 90, 45], ['Barba em casa', 70, 45], ['Corte e barba em casa', 140, 90], ['Corte infantil em casa', 80, 45]] },
  { id: 'o-white', nome: 'Dom Exemplo Barbearia', slug: 'dom-exemplo', tipo: 'barbershop', conta: 'owner_team', segmento: 'barber', produto: 'barber_pro', perfil: 'equipe', plano: 'white_label', faixa: 'white_label',
    bio: 'Aqui o aplicativo tem o nome, o logotipo e as cores da barbearia.', logo: LOGO_WHITE, regiao: 'Taquaral',
    equipe: [{ nome: 'Diego Exemplo', user: 'u-white', papel: 'owner', bio: 'Fundador da casa. Corte social e barba completa.' }, { nome: 'Marcos Exemplo', user: 'u-marcos', bio: 'Degradê, freestyle e pigmentação.' }],
    servicos: [['Corte premium', 75, 45], ['Barba com toalha quente', 60, 30], ['Combo Dom', 120, 75]] },
  { id: 'o-salao', nome: 'Salão Modelo', slug: 'salao-modelo', tipo: 'barbershop', conta: 'owner_team', segmento: 'salon', produto: 'salon_pro', perfil: 'equipe', plano: 'standard', faixa: 'equipe_5',
    bio: 'Cabelo, unhas e estética no mesmo lugar.', logo: null, regiao: 'Centro',
    equipe: [{ nome: 'Marina Modelo', user: 'u-salao', papel: 'owner' }, { nome: 'Bianca Modelo', user: 'u-profissional' }, { nome: 'Sofia Modelo', user: 'u-sofia' }],
    servicos: [['Corte feminino', 120, 60, 'Cabelo'], ['Escova', 80, 45, 'Cabelo'], ['Coloração', 250, 120, 'Cabelo'], ['Manicure', 45, 45, 'Unhas'], ['Pedicure', 50, 45, 'Unhas'], ['Design de sobrancelhas', 60, 30, 'Estética']] },
]

/** Sorteio fixo: os números são sempre os mesmos no mesmo dia. */
function sorteio(semente: number) {
  let s = semente
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
}

export function criarBanco(): Banco {
  const hoje = todayISO(), agora = Date.now(), desde = new Date(agora - 200 * 864e5).toISOString()
  const b: Banco = Object.fromEntries(['organizations', 'organization_members', 'organization_invites', 'professionals', 'services', 'service_categories', 'service_professionals', 'clients', 'availability',
    'blocked_dates', 'appointments', 'visits', 'app_settings', 'organization_service_areas', 'organization_subscriptions', 'organization_branding', 'plans', 'price_tiers', 'booking_notifications',
    'client_booking_notices', 'mgmt_records', 'visagismo', 'showcase', 'reviews', 'profiles', 'video_lessons', 'data_imports', 'imported_sales'].map((t) => [t, []]))
  b.plans.push(
    { code: 'standard', name: 'BLS Barber', description: 'Página de agendamento com a identidade BLS e gestão pelo BLS Barber Pro.', features: ['booking_page', 'team'], sort_order: 1, price_cents: null },
    { code: 'white_label', name: 'White Label', description: 'Nome, logotipo, cores e endereço próprios, com a tecnologia BLS.', features: ['booking_page', 'team', 'custom_branding', 'hide_bls_branding', 'custom_domain'], sort_order: 2, price_cents: 29990 })
  b.price_tiers.push({ code: 'individual', name: 'Individual', price_cents: 4990 }, { code: 'equipe_5', name: 'Equipe até 5', price_cents: 9990 }, { code: 'equipe_mais', name: 'Equipe Plus', price_cents: 19990 })
  b.profiles.push({ id: 'u-cliente', name: 'Carlos Exemplo', phone: '11900000000', contact_email: 'cliente@exemplo.invalid', address: 'Rua Exemplo', number: '100', neighborhood: 'Cambuí', city: 'Campinas', photo_path: null })
  b.organization_branding.push({ organization_id: 'o-white', display_name: 'Dom Exemplo', logo_path: LOGO_WHITE, primary_color: '#3fb8a9', secondary_color: '#8ce0d5' })
  b.organization_service_areas.push(
    { id: 'area-1', organization_id: 'o-exclusive', city: 'Campinas', region: 'Cambuí', adjustment_type: null, adjustment_value: 0 },
    { id: 'area-2', organization_id: 'o-exclusive', city: 'Campinas', region: 'Taquaral', adjustment_type: 'fixed', adjustment_value: 10 },
    { id: 'area-3', organization_id: 'o-exclusive', city: 'Valinhos', region: null, adjustment_type: 'percent', adjustment_value: 20 })

  EMPRESAS.forEach((e, n) => {
    const r = sorteio(97 + n * 13), salao = e.segmento === 'salon', org = e.id
    b.organizations.push({ id: org, name: e.nome, slug: e.slug, organization_type: e.tipo, account_kind: e.conta, owner_attends: true, segment: e.segmento, product: e.produto, tier: e.faixa, status: 'active', approval_status: 'approved', listed: true,
      city: 'Campinas', region: e.regiao, address: 'Rua Exemplo, 100', phone: '11900000010', bio: e.bio, logo_path: e.logo })
    b.organization_subscriptions.push({ organization_id: org, plan_code: e.plano, status: 'active', current_period_end: new Date(agora + 22 * 864e5).toISOString() })
    b.app_settings.push({ id: org + '-aj', organization_id: org, travel_minutes: e.tipo === 'solo' ? 30 : 0, barbers_manage_own_appointments: true, min_booking_notice_minutes: 0, visagismo_enabled: !salao, approval_required: true, slot_interval_minutes: 30, max_advance_days: 60 })

    const pros = e.equipe.map((p, i) => {
      const id = `${org}-p${i + 1}`
      b.professionals.push({ id, organization_id: org, display_name: p.nome, active: true, user_id: p.user ?? null, professional_type: salao ? 'professional' : 'barber', photo_path: salao ? null : `equipe/${id}`, bio: p.bio ?? null, created_at: desde })
      b.organization_members.push({ id: `${org}-m${i + 1}`, organization_id: org, user_id: p.user, role: p.papel ?? (salao ? 'professional' : 'barber'), status: 'active', email: `${p.nome.split(' ')[0].normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}@exemplo.invalid`, permissions: salao ? PERMISSOES_SALAO : PERMISSOES, created_at: desde })
      for (let dia = 0; dia < 7; dia++) for (const [k, [ini, fim]] of TURNOS.entries()) if (dia || !k) b.availability.push({ id: `${id}-h${dia}${k}`, organization_id: org, professional_id: id, weekday: dia, start_time: ini + ':00', end_time: fim + ':00', active: true })
      if (!salao) for (let k = 1; k <= 4; k++) b.showcase.push({ id: `${id}-f${k}`, organization_id: org, professional_id: id, image_path: `trabalho/${id}/${k}`, caption: ['Degradê baixo', 'Corte social', 'Barba desenhada', 'Corte e barba'][k - 1], created_at: new Date(agora - k * 3 * 864e5).toISOString() })
      return id
    })
    const cats = [...new Set(e.servicos.flatMap((s) => s[3] ?? []))].map((nome, i) => { const c = { id: `${org}-c${i}`, organization_id: org, name: nome, sort_order: i, active: true }; b.service_categories.push(c); return c })
    const srv = e.servicos.map(([name, price, duration_minutes, cat], i) => {
      const s: Linha = { id: `${org}-s${i + 1}`, organization_id: org, name, price, duration_minutes, active: true, deleted_at: null, description: null, category_id: cats.find((c) => c.name === cat)?.id ?? null, sort_order: i,
        buffer_before_minutes: 0, buffer_after_minutes: 0, processing_offset_minutes: null, processing_minutes: 0, online_booking: true }
      b.services.push(s)
      return s
    })
    const clientes = (salao ? CLIENTES_SALAO : CLIENTES).map((name, i) => {
      const c = { id: `${org}-k${i + 1}`, organization_id: org, name, phone: `119000001${String(i).padStart(2, '0')}`, email: null as string | null, address: 'Rua Exemplo', number: String(10 + i * 7), neighborhood: BAIRROS[i % BAIRROS.length], city: 'Campinas', notes: null, auth_user_id: null as string | null, deleted_at: null, created_at: new Date(agora - (120 - i * 9) * 864e5).toISOString() }
      if (i === 0) Object.assign(c, { name: 'Carlos Exemplo', auth_user_id: 'u-cliente', phone: '11900000000', email: 'cliente@exemplo.invalid', neighborhood: 'Cambuí', number: '100' })
      b.clients.push(c)
      return c
    })

    const comissao = e.tipo === 'solo' ? 0 : 0.4
    const g: Dados = { ...dadosVazios(hoje) }
    g.config = { ...g.config, perfil: e.perfil, horariosDoApp: true, formasPagamento: g.config.formasPagamento.map((f) => f.nome === 'Cartão de crédito' ? { ...f, tipo: 'Cartão de crédito', taxa: 0.035, dias: 30 } : f.nome === 'Cartão de débito' ? { ...f, tipo: 'Cartão de débito', taxa: 0.015, dias: 1 } : f) }
    const base = (id: string, quando = desde) => ({ id, criadoEm: quando, atualizadoEm: quando, sync: 'sincronizado' as const })
    g.barbeiros = e.equipe.map((p, i) => ({ ...base(pros[i]), appId: pros[i], nome: p.nome, comissaoGeral: comissao, ativo: true }))
    g.catalogo = [...srv.map((s) => ({ ...base(s.id), appId: s.id as string, nome: s.name as string, tipo: 'Serviço' as const, preco: s.price as number, comissaoItem: null, duracaoMin: s.duration_minutes as number, ativo: true })),
      { ...base('pomada'), nome: 'Pomada modeladora', tipo: 'Produto', preco: 45, comissaoItem: 0.1, duracaoMin: 0, ativo: true }, { ...base('oleo'), nome: 'Óleo para barba', tipo: 'Produto', preco: 38, comissaoItem: 0.1, duracaoMin: 0, ativo: true }]
    g.clientes = clientes.map((c) => ({ ...base(c.id, c.created_at), appId: c.id, nome: c.name, telefone: c.phone, ativo: true, bairro: c.neighborhood, cidade: c.city, obsApp: '' }))
    g.produtos = [{ ...base('est-pomada'), itemId: 'pomada', quantidadeInicial: 24 }, { ...base('est-oleo'), itemId: 'oleo', quantidadeInicial: 15 }]

    // Agenda: 60 dias para trás e 7 para a frente, com um pouco de folga em cada dia.
    let numero = 0, pedidos = 0
    for (let d = -60; d <= 7; d++) {
      const data = addDays(hoje, d), dia = weekdayOf(data)
      pros.forEach((pro, pi) => {
        for (const [k, [ini, fim]] of TURNOS.entries()) {
          if (!dia && k) continue
          for (let t = minutos(ini); t < minutos(fim);) {
            if (r() > (d === 0 ? 0.62 : d > 0 ? 0.3 : 0.42)) { t += 30; continue }
            const s = srv[Math.floor(r() * srv.length)], dur = s.duration_minutes as number
            if (t + dur > minutos(fim)) { t += 30; continue }
            const c = clientes[Math.floor(r() * clientes.length)], hora = hhmm(t), starts_at = new Date(spToIso(data, hora)).toISOString()
            t += Math.ceil(dur / 30) * 30
            const passou = new Date(starts_at).getTime() + dur * 6e4 < agora, id = `${org}-a${data}-${pi}-${hora.replace(':', '')}`
            // O cliente da demonstração tem poucas visitas, para as telas dele ficarem fáceis de ler.
            if (c.auth_user_id && d !== -9 && d !== -33) continue
            const status = passou ? (r() < 0.05 ? 'cancelled' : 'completed') : d >= 0 && pedidos < 3 && r() < 0.5 ? 'pending' : 'approved'
            const created_at = new Date(Math.min(agora - (pedidos + 1) * 36e5, new Date(starts_at).getTime() - 2 * 864e5)).toISOString()
            const produto = !salao && passou && status === 'completed' && r() < 0.12
            const itens = [{ service_id: s.id, name: s.name, type: 'Serviço', price: s.price }, ...(produto ? [{ service_id: null, name: 'Pomada modeladora', type: 'Produto', price: 45 }] : [])]
            const a: Linha = { id, organization_id: org, professional_id: pro, client_id: c.id, service_id: s.id, starts_at, duration_minutes: dur, status, address: e.tipo === 'solo' ? `${c.address}, ${c.number}` : null, notes: null, created_at, items: produto ? itens : null, area_adjustment: null, visit_id: null, price: s.price }
            if (salao) { a.visit_id = 'v-' + id; b.visits.push({ id: a.visit_id, organization_id: org, client_id: c.id, starts_at, status, mode: 'sequence', total_price: s.price, created_at }) }
            b.appointments.push(a)
            if (status === 'pending') { pedidos++; if (!salao) b.booking_notifications.push({ appointment_id: id, organization_id: org, professional_id: pro, read_by: [], resolved_at: null, created_at }) }
            if (salao) continue
            g.agenda.push({ ...base(id, created_at), appIds: [id], data, hora, clienteId: c.id, barbeiroId: pro, servicos: [s.id], duracaoMin: dur, status: ({ completed: 'Feito', cancelled: 'Cancelado', pending: 'Solicitado' } as const)[status as 'completed'] ?? 'Agendado', origem: 'app do cliente', endereco: a.address ?? undefined })
            if (status !== 'completed') continue
            const total = itens.reduce((x, i) => x + i.price, 0), pagamento = ['Pix', 'Pix', 'Dinheiro', 'Cartão de débito', 'Cartão de crédito'][Math.floor(r() * 5)]
            const comanda: Comanda = { ...base('com-' + id, starts_at), numero: ++numero, agendamentoId: id, data, hora, clienteId: c.id, barbeiroId: pro, pagamento, pago: total, recebidoEm: data, pacoteId: null, status: 'finalizada',
              itens: itens.map((i, x) => ({ id: `${id}-i${x}`, itemId: i.service_id ?? 'pomada', nome: i.name, tipo: i.type as 'Serviço', valor: i.price, taxaHistorica: i.service_id ? comissao : 0.1 })) }
            g.comandas.push(comanda)
            if (produto) g.estoque.push({ ...base('mov-' + id, starts_at), itemId: 'pomada', data, tipo: 'Saída', quantidade: 1, motivo: 'Venda na comanda', comandaId: comanda.id, status: 'ativo' })
          }
        }
      })
    }
    // Horário confirmado do cliente da demonstração, para Meus horários não abrir vazio.
    const meu = clientes[0], prox = addDays(hoje, 3), id = `${org}-meu`, s0 = srv[0]
    const ocupa = (x: Linha) => x.organization_id === org && x.professional_id === pros[0] && x.starts_at.slice(0, 10) === prox && x.status !== 'cancelled'
    b.appointments = b.appointments.filter((x) => !ocupa(x))
    g.agenda = g.agenda.filter((x) => b.appointments.some((a) => a.id === x.id))
    b.booking_notifications = b.booking_notifications.filter((x) => b.appointments.some((a) => a.id === x.appointment_id))
    const starts_at = new Date(spToIso(prox, '10:00')).toISOString()
    if (salao) {
      b.visits = b.visits.filter((v) => b.appointments.some((a) => a.visit_id === v.id))
      b.visits.push({ id: 'v-' + id, organization_id: org, client_id: meu.id, starts_at, status: 'approved', mode: 'sequence', total_price: s0.price, created_at: desde })
    }
    b.appointments.push({ id, organization_id: org, professional_id: pros[0], client_id: meu.id, service_id: s0.id, starts_at, duration_minutes: s0.duration_minutes, status: 'approved', address: e.tipo === 'solo' ? 'Rua Exemplo, 100' : null, notes: null, created_at: new Date(agora - 864e5).toISOString(), items: null, area_adjustment: null, visit_id: salao ? 'v-' + id : null, price: s0.price })
    if (salao) return

    for (const m of [0, -1]) {
      const [ano, mes] = hoje.split('-').map(Number), q = new Date(Date.UTC(ano, mes - 1 + m, 1)), ym = q.toISOString().slice(0, 7)
      const despesas: [string, 'Fixa' | 'Variável', string, number, string][] = e.tipo === 'solo'
        ? [['Transporte', 'Variável', 'Combustível', 380, '01'], ['Produtos / Insumos', 'Variável', 'Lâminas e toalhas', 160, '02'], ['Impostos (MEI)', 'Fixa', 'MEI', 80, '03']]
        : [['Aluguel', 'Fixa', 'Aluguel da loja', 1800, '01'], ['Energia', 'Fixa', 'Conta de luz', 320, '02'], ['Produtos / Insumos', 'Variável', 'Reposição de produtos', 450, '03']]
      for (const [categoria, tipo, descricao, valor, dd] of despesas) if (`${ym}-${dd}` <= hoje) g.despesas.push({ ...base(`d-${org}-${ym}-${dd}`), data: `${ym}-${dd}`, categoria, tipo, descricao, valor, pagamento: 'Pix', status: 'ativa' })
      g.metas.push({ ...base(`meta-${org}-${ym}`), ano: q.getUTCFullYear(), mes: q.getUTCMonth() + 1, metaFaturamento: e.tipo === 'solo' ? 16000 : 34000, metaLucro: e.tipo === 'solo' ? 12000 : 15000 })
    }
    g.pacotes.push({ ...base('pac-' + org), clienteId: clientes[1].id, barbeiroId: pros[0], nome: 'Pacote 4 cortes', creditosCabelo: 4, creditosBarba: 0, vendidoEm: addDays(hoje, -5), valor: 180, pagamento: 'Pix', status: 'Ativo' })
    g.usosPacote.push({ ...base('uso-' + org), pacoteId: 'pac-' + org, comandaId: null, data: addDays(hoje, -5), tipo: 'cabelo', status: 'ativo' })
    b.mgmt_records.push(...paraLinhas(g).map((l) => ({ organization_id: org, created_at: desde, ...l })))

    const fotos = Object.fromEntries(['antes1', 'antes2', 'antes3', 'resultado', 'depois2', 'depois3'].map((f) => [f, `visagismo/${org}/${f}`]))
    b.visagismo.push({ id: 'vis-' + org, organization_id: org, comanda_id: 'avulso-1', mgmt_client_id: clientes[2].id, client_id: clientes[2].id, attended_on: addDays(hoje, -4), professional_name: e.equipe[0].nome, photo_consent_at: desde, health_consent_at: null, allow_archive: true, allow_promo: false, dossier_at: desde, created_at: desde, photos: fotos,
      diagnosis: { servico: 'Cabelo e barba', rosto: 'Quadrado', cabelo_tipo: '2A', cabelo_cor: '3.0 Castanho escuro', gosta: 'Laterais curtas', nao_gosta: 'Topo muito armado', imagem: 'Médio', caracteristicas: ['Confiança', 'Elegância'], recomendacao: 'Degradê médio com topo texturizado e barba curta desenhada.' },
      project: { corte_feito: ['Corte', 'Acabamento'], corte_tipo: ['Degradê médio'], corte_comprimento: '6 cm na frente', barba_feito: ['Aparar', 'Desenho'], manutencao: 'Pomada de efeito seco pela manhã.', retorno: '21 dias' } })
    ;[[5, 'Atendimento ótimo e no horário.'], [5, 'Melhor degradê que já fiz.'], [4, 'Gostei bastante do resultado.']].forEach(([rating, comment], i) =>
      b.reviews.push({ id: `rev-${org}-${i}`, organization_id: org, professional_id: pros[i % pros.length], user_id: null, dia: null, rating, comment, author: clientes[i + 1].name.split(' ')[0], service_name: srv[i % srv.length].name, created_at: new Date(agora - (i + 2) * 864e5).toISOString() }))
  })
  // A visita já concluída pede a avaliação do cliente uma vez só: as outras barbearias ficam avaliadas.
  for (const a of b.appointments) {
    const c = b.clients.find((x) => x.id === a.client_id)
    if (c?.auth_user_id === 'u-cliente' && a.status === 'completed' && a.organization_id !== 'o-pro') {
      const dia = a.starts_at.slice(0, 10)
      if (!b.reviews.some((x) => x.user_id === 'u-cliente' && x.professional_id === a.professional_id && x.dia === dia)) b.reviews.push({ id: 'rev-' + a.id, organization_id: a.organization_id, professional_id: a.professional_id, user_id: 'u-cliente', dia, rating: 5, comment: 'Muito bom!', author: 'Carlos', service_name: null, created_at: a.starts_at })
    }
  }
  return b
}
