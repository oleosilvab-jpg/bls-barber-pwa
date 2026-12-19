import type { AdmOrg, useOrgActions } from './orgs'

/** Botões de aprovação, busca, renovação, plano e suspensão. */
export default function OrgActions({ r, a }: { r: AdmOrg; a: ReturnType<typeof useOrgActions> }) {
  const b = a.busy === r.id
  return (
    <div className="actions">
      {r.status === 'active' && !r.listed && r.approval_status !== 'rejected' && <button className="btn small primary" disabled={b} onClick={() => a.list(r, true)}>{r.approval_status === 'approved' ? 'Colocar na busca' : 'Aprovar e publicar'}</button>}
      {r.status === 'active' && r.approval_status === 'pending' && <button className="btn small" disabled={b} onClick={() => a.approval(r, 'approved')}>Aprovar sem busca</button>}
      {r.status === 'active' && r.approval_status === 'pending' && <button className="btn small danger" disabled={b} onClick={() => a.approval(r, 'rejected')}>Recusar</button>}
      {r.status === 'active' && r.approval_status === 'rejected' && <button className="btn small" disabled={b} onClick={() => a.approval(r, 'pending')}>Reabrir análise</button>}
      {r.status === 'active' && r.listed && <button className="btn small" disabled={b} onClick={() => a.list(r, false)}>Tirar da busca</button>}
      {r.plan_code && <button className="btn small" disabled={b} onClick={() => a.renew(r)}>Renovar acesso</button>}
      {r.plan_code && <button className="btn small ghost" disabled={b} onClick={() => a.plan(r)}>{r.plan_code === 'white_label' ? 'Voltar ao plano padrão' : 'Passar para White Label'}</button>}
      {r.status === 'active'
        ? <button className="btn small danger" disabled={b} onClick={() => a.list(r, false, 'suspended')}>Suspender</button>
        : <button className="btn small" disabled={b} onClick={() => a.list(r, false, 'active')}>Reativar</button>}
    </div>
  )
}
