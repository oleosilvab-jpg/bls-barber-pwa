import { pendenciasCliente } from './calc.ts'
import { remotoSupabase } from './conta.ts'
import { dadosVazios } from './demoData.ts'
import { deLinhas } from './store.ts'

/** Fiado e pacotes em aberto de um cliente do app, lidos direto da Gestão na nuvem. Só lê: não abre nem muda a Gestão deste aparelho. */
export async function pendenciasDoCliente(orgId: string, clienteAppId: string) {
  const d = deLinhas(await remotoSupabase(orgId).carregar(), dadosVazios(new Date().toISOString().slice(0, 10)))
  const c = d.clientes.find((x) => x.appId === clienteAppId || x.id === clienteAppId)
  return c ? pendenciasCliente(d, c.id) : { saldo: 0, pacotes: 0 }
}
