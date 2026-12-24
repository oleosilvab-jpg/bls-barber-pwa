import test from 'node:test'
import assert from 'node:assert/strict'
import { emailCadastro, emailConfirmado, emailPedido } from '../supabase/functions/enviar-emails/modelos.ts'

const app = 'https://exemplo.test/'
const a = { barbearia: 'Barbearia Modelo', servico: 'Corte', profissional: 'João', inicio: '2027-01-13T01:30:00Z', fuso: 'America/Sao_Paulo' }

test('mostra a data e a hora no fuso da barbearia', () => {
  const e = emailConfirmado('Ana Souza', a, app)
  assert.match(e.assunto, /terça-feira, 12 de janeiro, às 22:30/)
  assert.match(e.texto, /Horário: 22:30/)
})

test('o pedido avisa que o horário ainda não está confirmado', () => {
  assert.match(emailPedido('Ana', a, app).texto, /ainda não está confirmado/)
})

test('nome digitado não vira código no e-mail nem quebra o assunto', () => {
  const e = emailPedido('<img/src=x>', { ...a, barbearia: 'Casa\r\nBcc: x@x.test <b>' }, app)
  assert.doesNotMatch(e.html, /<img|<b>/)
  assert.doesNotMatch(e.assunto, /[\r\n]/)
})

test('sem nome, cumprimenta sem deixar espaço vazio', () => {
  assert.match(emailCadastro(' ', app).texto, /Olá!/)
})
