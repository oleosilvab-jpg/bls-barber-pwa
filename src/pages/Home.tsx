import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import Avatar from '../lib/Avatar'
import { displayName, hasTeam, logoUrl, useCatalog } from '../lib/catalog'
import { setOrg, useOrg, useOwnHost } from '../lib/org'
import { usePrecosDaRegiao } from '../lib/precosRegiao'
import { useRegiao } from '../lib/regiaoCliente'
import { AvisoPrecos, BarraRegiao, Preco } from './Regiao'
import { ShowcasePreview } from './Showcase'
import TeamList from './TeamList'

type BIPEvent = Event & { prompt: () => Promise<void> }

export default function Home() {
  const org = useOrg()
  const ownHost = useOwnHost()
  const { catalog, error, notFound } = useCatalog(org?.slug)
  // Barbearia guardada que não existe mais (ou link errado): volta para a busca.
  useEffect(() => { if (notFound) setOrg(null) }, [notFound])
  const team = hasTeam(catalog)
  // Voltou da agenda ou dos trabalhos de um barbeiro: cai direto na equipe.
  const toTeam = !!(useLocation().state as { equipe?: boolean } | null)?.equipe
  useEffect(() => { if (team && toTeam) document.getElementById('equipe')?.scrollIntoView() }, [team, toTeam])
  const home = catalog?.organization.organization_type === 'solo'
  const regiao = useRegiao(useAuth().session?.user.id)
  const { precos, falhou, carregando } = usePrecosDaRegiao(org?.slug, catalog?.services ?? [], regiao, home)
  const [installEvt, setInstallEvt] = useState<BIPEvent | null>(null)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)

  useEffect(() => {
    const h = (e: Event) => { e.preventDefault(); setInstallEvt(e as BIPEvent) }
    window.addEventListener('beforeinstallprompt', h)
    return () => window.removeEventListener('beforeinstallprompt', h)
  }, [])

  return (
    <div className="stack">
      {!ownHost && <Link to="/" className="link left">← Voltar para as barbearias</Link>}
      <section className="hero">
        <p className="eyebrow">A barbearia mais próxima de você</p>
        <div className="feed-head">
          {catalog?.organization.logo_path && <Avatar url={logoUrl(catalog.organization.logo_path)} name={displayName(catalog) ?? ''} />}
          <h1>{displayName(catalog) ?? org?.name}</h1>
        </div>
        {catalog?.organization.bio && <p className="bio">{catalog.organization.bio}</p>}
        {!ownHost && <button className="link left" onClick={() => setOrg(null)}>Trocar barbearia</button>}
        <p className="muted">{team ? 'Escolha o barbeiro para ver os horários dele.' : 'Escolha o serviço, o dia e o horário.'}{catalog ? (home ? ' O barbeiro vai até você.' : ' É só chegar na barbearia no horário marcado.') : ''}</p>
        {!team && <Link to="/agendar" className="btn primary big">Agendar agora</Link>}
      </section>

      {error && !catalog && <p className="alert">{error}</p>}

      {team && (
        <section id="equipe">
          <h2>Equipe</h2>
          <TeamList professionals={catalog!.professionals} />
        </section>
      )}

      {org && catalog && !team && <ShowcasePreview slug={org.slug} />}

      <section>
        <h2>Serviços</h2>
        {home && <BarraRegiao regiao={regiao} semRegiao="Cidade não escolhida" />}
        <AvisoPrecos regiao={regiao} precos={precos} falhou={falhou} />
        <div className="list">
          {(catalog?.services ?? []).map((s) => (
            <Link key={s.id} to={`/agendar?servico=${s.id}`} className="card row">
              <div>
                <strong>{s.name}</strong>
                <div className="muted small">{s.duration_minutes} min</div>
              </div>
              <Preco base={Number(s.price)} area={precos?.[s.id]} carregando={carregando} />
            </Link>
          ))}
          {!catalog && !error && <div className="card skeleton" />}
        </div>
      </section>

      {org && team && <ShowcasePreview slug={org.slug} photos={false} />}

      {!standalone && (
        <section className="card install">
          <strong>Instale o app no celular</strong>
          {installEvt ? (
            <button className="btn" onClick={() => installEvt.prompt()}>Instalar</button>
          ) : isIOS ? (
            <p className="muted small">No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.</p>
          ) : (
            <p className="muted small">No Chrome, abra o menu ⋮ e toque em “Instalar app” ou “Adicionar à tela inicial”.</p>
          )}
        </section>
      )}
    </div>
  )
}
