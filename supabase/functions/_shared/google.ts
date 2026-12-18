// Acesso ao Google pelo servidor (Edge Functions). Nenhuma credencial do Google vai para o app.
// Escopo pedido ao proprietário: drive.file — o app só enxerga as planilhas que ele mesmo criou.
import { type Celula, type PlanilhaApi, columnLetter } from './planilha.ts'

export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/drive.file', 'openid', 'email']
const env = (k: string) => Deno.env.get(k) ?? (() => { throw new Error(`Falta a variável ${k}`) })()

export function urlAutorizacao(state: string) {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  u.search = new URLSearchParams({
    client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: env('GOOGLE_REDIRECT_URI'), response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  }).toString()
  return u.toString()
}

export async function trocarCodigo(code: string) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), redirect_uri: env('GOOGLE_REDIRECT_URI'), grant_type: 'authorization_code' }),
  })
  if (!r.ok) throw new Error(`Google recusou a autorização (${r.status})`)
  return await r.json() as { access_token: string; refresh_token?: string; id_token?: string; expires_in: number }
}

export async function tokenDeAcesso(refreshToken: string) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), grant_type: 'refresh_token' }),
  })
  if (r.status === 400 || r.status === 401) throw new ErroPermanente('A autorização do Google foi revogada. Conecte a conta de novo.')
  if (!r.ok) throw new Error(`Google indisponível (${r.status})`)
  return (await r.json() as { access_token: string }).access_token
}

/** Erro que não adianta repetir (ex.: acesso revogado). */
export class ErroPermanente extends Error {}

const q = (aba: string) => `'${aba.replace(/'/g, "''")}'`

export class Sheets implements PlanilhaApi {
  private sheetIds = new Map<string, number>()
  constructor(private token: string, public spreadsheetId: string) {}

  async req(path: string, init: RequestInit = {}): Promise<any> {
    for (let tentativa = 0; ; tentativa++) {
      const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets${path}`, { ...init, headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } })
      if (r.ok) return r.status === 204 ? null : await r.json()
      // limite de uso: espera e tenta de novo dentro da mesma execução (até 3 vezes)
      if ((r.status === 429 || r.status >= 500) && tentativa < 3) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** tentativa)); continue }
      const corpo = await r.text()
      if (r.status === 403 || r.status === 404) throw new ErroPermanente(`Sem acesso à planilha (${r.status}). ${corpo.slice(0, 200)}`)
      throw new Error(`Google Sheets ${r.status}: ${corpo.slice(0, 200)}`)
    }
  }

  async criar(titulo: string, abas: string[]) {
    const r = await this.req('', { method: 'POST', body: JSON.stringify({ properties: { title: titulo, locale: 'pt_BR', timeZone: 'America/Sao_Paulo' }, sheets: abas.map((title) => ({ properties: { title } })) }) })
    this.spreadsheetId = r.spreadsheetId
    return r.spreadsheetId as string
  }

  private async idDaAba(aba: string) {
    if (!this.sheetIds.size) {
      const r = await this.req(`/${this.spreadsheetId}?fields=sheets.properties(sheetId,title)`)
      for (const s of r.sheets) this.sheetIds.set(s.properties.title, s.properties.sheetId)
    }
    const id = this.sheetIds.get(aba)
    if (id == null) throw new ErroPermanente(`A aba "${aba}" não existe na planilha.`)
    return id
  }

  async lerIds(aba: string, col: string, primeira: number) {
    const r = await this.req(`/${this.spreadsheetId}/values/${encodeURIComponent(`${q(aba)}!${col}${primeira}:${col}`)}?majorDimension=COLUMNS`)
    return ((r.values?.[0] ?? []) as unknown[]).map((v) => String(v ?? ''))
  }

  async lerLinha(aba: string, r: number, ultimaCol: string) {
    const x = await this.req(`/${this.spreadsheetId}/values/${encodeURIComponent(`${q(aba)}!A${r}:${ultimaCol}${r}`)}?valueRenderOption=FORMULA`)
    return (x.values?.[0] ?? []) as Celula[]
  }

  async gravar(aba: string, linhas: { r: number; valores: Celula[] }[]) {
    if (!linhas.length) return
    await this.req(`/${this.spreadsheetId}/values:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: linhas.map((l) => ({ range: `${q(aba)}!A${l.r}:${columnLetter(l.valores.length - 1)}${l.r}`, values: [l.valores.map((v) => v ?? '')] })) }),
    })
  }

  async gravarCelulas(aba: string, celulas: Record<string, Celula>) {
    const data = Object.entries(celulas).map(([a1, v]) => ({ range: `${q(aba)}!${a1}`, values: [[v ?? '']] }))
    for (let i = 0; i < data.length; i += 500) {
      await this.req(`/${this.spreadsheetId}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: data.slice(i, i + 500) }) })
    }
  }

  async limpar(aba: string, intervalo: string) {
    await this.req(`/${this.spreadsheetId}/values/${encodeURIComponent(`${q(aba)}!${intervalo}`)}:clear`, { method: 'POST', body: '{}' })
  }

  async apagarLinhas(aba: string, rs: number[]) {
    const sheetId = await this.idDaAba(aba)
    const requests = [...rs].sort((a, b) => b - a).map((r) => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: r - 1, endIndex: r } } }))
    if (requests.length) await this.req(`/${this.spreadsheetId}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) })
  }

  async batch(requests: unknown[]) {
    if (requests.length) await this.req(`/${this.spreadsheetId}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) })
  }
  async sheetIdDe(aba: string) { return this.idDaAba(aba) }
}
