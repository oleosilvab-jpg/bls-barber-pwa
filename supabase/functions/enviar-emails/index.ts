// Envia os e-mails da fila (cadastro, pedido e confirmação) pelo Gmail da BLS.
// Publicar com verify_jwt = false: quem chama é o banco, e o token dele é conferido no próprio banco.
// Segredos: EMAIL_USUARIO (Gmail da BLS) e EMAIL_SENHA_APP (senha de app). Opcional: EMAIL_LINK_APP.
import { createClient } from 'npm:@supabase/supabase-js@2'
import nodemailer from 'npm:nodemailer@7'
import { emailCadastro, emailConfirmado, emailPedido } from './modelos.ts'

type Linha = {
  id: string; kind: 'cadastro' | 'pedido' | 'confirmado'; email: string | null; client_name: string
  organization_name: string; service_name: string; professional_name: string; starts_at: string; timezone: string
}

const app = Deno.env.get('EMAIL_LINK_APP') || 'https://bls-barber-pro.vercel.app/'
const responder = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })

function montar(l: Linha) {
  if (l.kind === 'cadastro') return emailCadastro(l.client_name, app)
  const a = { barbearia: l.organization_name, servico: l.service_name, profissional: l.professional_name, inicio: l.starts_at, fuso: l.timezone }
  return (l.kind === 'pedido' ? emailPedido : emailConfirmado)(l.client_name, a, app + '#/conta')
}

Deno.serve(async (req) => {
  const token = req.headers.get('x-bls-token')
  if (!token) return responder(401, { erro: 'Acesso negado.' })
  const usuario = Deno.env.get('EMAIL_USUARIO')?.trim()
  const senha = Deno.env.get('EMAIL_SENHA_APP')?.replace(/\s/g, '')
  // Sem a conta configurada, nada sai da fila: os e-mails esperam.
  if (!usuario || !senha) return responder(503, { erro: 'Faltam EMAIL_USUARIO e EMAIL_SENHA_APP.' })
  // Segredo com formato errado nem tenta o login. Só o registro interno descreve o formato, nunca o valor.
  const formato = { endereco_completo: /^[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]+$/i.test(usuario), endereco_gmail: /@gmail\.com$/i.test(usuario), senha_caracteres: senha.length, senha_so_letras: /^[a-z]+$/i.test(senha) }
  if (!formato.endereco_completo || senha.length !== 16 || !formato.senha_so_letras) {
    console.error('Segredo com formato errado', JSON.stringify(formato))
    return responder(503, { erro: 'Segredo com formato errado.' })
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data, error } = await db.rpc('claim_client_emails_v1', { p_token: token })
  if (error) return responder(error.code === '42501' ? 401 : 500, { erro: error.message })

  // Porta 465: o Supabase bloqueia a 25 e a 587.
  const correio = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: usuario, pass: senha }, connectionTimeout: 10000, socketTimeout: 15000 })
  let enviados = 0, falhas = 0
  for (const l of (data ?? []) as Linha[]) {
    let erro: string | null = null
    try {
      if (!l.email) throw new Error('Conta sem e-mail')
      const m = montar(l)
      await correio.sendMail({ from: { name: 'BLS Barber', address: usuario }, to: { name: '', address: l.email }, subject: m.assunto, html: m.html, text: m.texto })
      enviados++
    } catch (e) {
      erro = e instanceof Error ? e.message : String(e)
      falhas++
    }
    const { error: falha } = await db.rpc('finish_client_email_v1', { p_token: token, p_id: l.id, p_error: erro })
    if (falha) console.error('Resultado não gravado', l.id, falha.message)
  }
  correio.close()
  if (falhas) console.error('Envio com falha', JSON.stringify(formato))
  return responder(200, { enviados, falhas })
})
