// Textos e visual dos três e-mails para o cliente. Só monta a mensagem: não envia nada e não acessa o banco.
export type Agendamento = { barbearia: string; servico: string; profissional: string; inicio: string; fuso: string }
export type Email = { assunto: string; html: string; texto: string }
type Conteudo = { assunto: string; titulo: string; paragrafos: string[]; dados?: [string, string][]; botao: [string, string]; rodape: string }

// Nome, barbearia e serviço são digitados por pessoas: nunca entram no HTML sem passar por aqui.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const linha = (s: string) => s.replace(/\s+/g, ' ').trim()
const ola = (nome: string) => { const n = linha(nome).split(' ')[0]; return n ? `Olá, ${n}!` : 'Olá!' }

function quando({ inicio, fuso }: Agendamento) {
  const d = new Date(inicio)
  return {
    data: d.toLocaleDateString('pt-BR', { timeZone: fuso, weekday: 'long', day: 'numeric', month: 'long' }),
    hora: d.toLocaleTimeString('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' }),
  }
}
const dados = (a: Agendamento): [string, string][] => {
  const q = quando(a)
  return [['Barbearia', linha(a.barbearia)], ['Serviço', linha(a.servico)], ['Profissional', linha(a.profissional)], ['Data', q.data], ['Horário', q.hora]]
}

function montar(c: Conteudo): Email {
  const tabela = c.dados
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;border-top:1px solid #e6e1d6">${c.dados.map(([k, v]) =>
      `<tr><td style="padding:10px 0;border-bottom:1px solid #e6e1d6;color:#6b665c;font-size:14px">${esc(k)}</td><td align="right" style="padding:10px 0;border-bottom:1px solid #e6e1d6;font-size:15px;font-weight:bold">${esc(v)}</td></tr>`).join('')}</table>`
    : ''
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(c.assunto)}</title></head>
<body style="margin:0;background:#f3efe6;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff">
<tr><td style="background:#0f0f0f;padding:18px 24px;color:#c9a24b;font-family:Georgia,serif;font-size:20px;font-weight:bold">BLS Barber</td></tr>
<tr><td style="padding:28px 24px">
<h1 style="margin:0 0 16px;font-family:Georgia,serif;font-size:24px;line-height:1.25">${esc(c.titulo)}</h1>
${c.paragrafos.map((p) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${esc(p)}</p>`).join('\n')}
${tabela}
<a href="${esc(c.botao[1])}" style="display:inline-block;background:#c9a24b;color:#0f0f0f;padding:13px 22px;border-radius:8px;font-size:16px;font-weight:bold;text-decoration:none">${esc(c.botao[0])}</a>
</td></tr>
<tr><td style="padding:16px 24px 22px;border-top:1px solid #e6e1d6;color:#6b665c;font-size:13px;line-height:1.5">${esc(c.rodape)}</td></tr>
</table></td></tr></table></body></html>`
  const texto = [c.titulo, ...c.paragrafos, ...(c.dados ? [c.dados.map(([k, v]) => `${k}: ${v}`).join('\n')] : []), `${c.botao[0]}: ${c.botao[1]}`, c.rodape].join('\n\n')
  return { assunto: c.assunto, html, texto }
}

export const emailCadastro = (nome: string, app: string): Email => montar({
  assunto: 'Seu cadastro no BLS Barber está pronto',
  titulo: 'Cadastro feito',
  paragrafos: [ola(nome), 'Sua conta no BLS Barber foi criada. Agora você pode escolher a barbearia, o serviço e o horário direto pelo app.'],
  botao: ['Agendar um horário', app],
  rodape: 'Você recebeu este e-mail porque uma conta foi criada no BLS Barber com este endereço.',
})

export const emailPedido = (nome: string, a: Agendamento, app: string): Email => montar({
  assunto: `Recebemos seu pedido de horário na ${linha(a.barbearia)}`,
  titulo: 'Pedido de horário recebido',
  paragrafos: [ola(nome), 'Seu pedido foi enviado para a barbearia. O horário ainda não está confirmado: você recebe outro e-mail assim que o profissional confirmar.'],
  dados: dados(a),
  botao: ['Ver meus horários', app],
  rodape: 'Você recebeu este e-mail porque pediu um horário pelo BLS Barber.',
})

export const emailConfirmado = (nome: string, a: Agendamento, app: string): Email => {
  const q = quando(a)
  return montar({
    assunto: `Horário confirmado: ${q.data}, às ${q.hora}`,
    titulo: 'Seu horário está confirmado',
    paragrafos: [ola(nome), `A ${linha(a.barbearia)} confirmou seu horário. Esperamos você!`],
    dados: dados(a),
    botao: ['Ver meus horários', app],
    rodape: 'Você recebeu este e-mail porque pediu um horário pelo BLS Barber.',
  })
}
