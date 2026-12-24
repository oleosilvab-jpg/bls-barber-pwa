// Perguntas do diagnóstico de visagismo, com seleção por toque.
import type { ReactNode } from 'react'
import { BRANCOS, CABELOS, CORES, IMAGENS, NADA_NA_SAUDE, OPCOES, ROSTOS, SERVICOS, caracteristicasDe, opcoesDoServico, type CampoLista, type CampoTexto, type Diagnostico } from '../lib/visagismo'
import { Field } from './ui.tsx'

const CONTORNOS: Record<string, string> = {
  Oval: 'M30 6C46 6 52 20 52 34C52 52 42 66 30 66C18 66 8 52 8 34C8 20 14 6 30 6Z',
  Redondo: 'M30 10C46 10 56 22 56 37C56 52 46 63 30 63C14 63 4 52 4 37C4 22 14 10 30 10Z',
  Quadrado: 'M12 10H48Q53 10 53 18V50Q53 57 46 62H14Q7 57 7 50V18Q7 10 12 10Z',
  Retangular: 'M17 5H43Q48 5 48 12V56Q48 62 41 67H19Q12 62 12 56V12Q12 5 17 5Z',
  Triangular: 'M22 8H38Q44 10 46 26L54 50Q55 58 46 63H14Q5 58 6 50L14 26Q16 10 22 8Z',
  'Triângulo invertido': 'M12 8H48Q56 12 54 26Q50 46 36 64Q30 69 24 64Q10 46 6 26Q4 12 12 8Z',
  Losango: 'M24 6H36Q42 12 54 36Q46 54 36 66H24Q14 54 6 36Q18 12 24 6Z',
}
/** Três fios com a curvatura do tipo: [largura, número de voltas] por letra. */
const CURVAS = [[[0, 1], [0.6, 1], [1.4, 1.5]], [[2.5, 1.2], [4, 1.8], [5.5, 2.4]], [[6, 3], [6, 4], [5.5, 5.5]], [[4.5, 7], [4, 9], [3, 12]]]
const fios = (n: number, letra: number) => [14, 30, 46].map((x) => Array.from({ length: 91 }, (_, i) =>
  `${i ? 'L' : 'M'}${(x + CURVAS[n][letra][0] * Math.sin((i / 90) * CURVAS[n][letra][1] * 2 * Math.PI)).toFixed(1)} ${(4 + (52 * i) / 90).toFixed(1)}`).join('')).join('')
const Desenho = ({ d, box }: { d: string; box: string }) => <svg viewBox={box} aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="2.2" /></svg>

function Bloco({ titulo, dica, children }: { titulo: string; dica?: string; children: ReactNode }) {
  return <section className="g-diag" aria-label={titulo}><h4>{titulo}</h4>{dica && <p className="g-sub">{dica}</p>}{children}</section>
}
const Opcao = ({ on, escolher, children }: { on: boolean; escolher: () => void; children: ReactNode }) =>
  <button type="button" className={on ? 'active' : ''} aria-pressed={on} onClick={escolher}>{children}</button>

export type MudarDiagnostico = (p: Diagnostico) => void

export function PerguntasDiagnostico({ d, mudar }: { d: Diagnostico; mudar: MudarDiagnostico }) {
  /** Tocar de novo na opção marcada desmarca. */
  const uma = (k: CampoTexto, opcoes: string[]) => (
    <div className="g-chips">{opcoes.map((o) => <Opcao key={o} on={d[k] === o} escolher={() => mudar({ [k]: d[k] === o ? '' : o })}>{o}</Opcao>)}</div>
  )
  const varias = (k: CampoLista, opcoes: string[], max = 20, so?: string) => {
    const tem = d[k] ?? []
    const trocar = (o: string) => {
      if (tem.includes(o)) return mudar({ [k]: tem.filter((x) => x !== o) })
      if (o === so) return mudar({ [k]: [o] })
      const outros = tem.filter((x) => x !== so)
      if (outros.length < max) mudar({ [k]: [...outros, o] })
    }
    return <div className="g-chips">{opcoes.map((o) => <Opcao key={o} on={tem.includes(o)} escolher={() => trocar(o)}>{o}</Opcao>)}</div>
  }
  const texto = (k: CampoTexto, rot: string, linhas = 0) => (
    <Field label={rot}>{linhas
      ? <textarea rows={linhas} maxLength={1000} value={d[k] ?? ''} onChange={(e) => mudar({ [k]: e.target.value })} />
      : <input maxLength={1000} value={d[k] ?? ''} onChange={(e) => mudar({ [k]: e.target.value })} />}</Field>
  )
  const cor = (parte: 'cabelo' | 'barba') => {
    const c = `${parte}_cor` as const
    return (
      <>
        <div className="g-figuras g-fig4 g-cores">{CORES.map(([nome, hex]) => <Opcao key={nome} on={d[c] === nome} escolher={() => mudar({ [c]: d[c] === nome ? '' : nome })}><i style={{ background: hex }} aria-hidden="true" /><b>{nome.slice(0, 3)}</b>{nome.slice(4)}</Opcao>)}</div>
        <p className="g-sub">Fios brancos (grisalho), se tiver</p>
        <div role="group" aria-label={parte === 'cabelo' ? 'Fios brancos no cabelo' : 'Fios brancos na barba'}>{uma(`${parte}_brancos`, BRANCOS)}</div>
      </>
    )
  }
  const n = Number(d.cabelo_tipo?.[0] ?? 0), letra = d.cabelo_tipo?.[1] ?? ''
  const mudarImagem = (imagem: string) => {
    if (imagem === d.imagem) return
    const lista = caracteristicasDe(imagem)
    mudar({ imagem, caracteristicas: (d.caracteristicas ?? []).filter((c) => lista.includes(c)) })
  }
  const naRegua = (e: { currentTarget: HTMLInputElement }) => mudarImagem(IMAGENS[Number(e.currentTarget.value)])

  const servico = (
    <Bloco titulo="Qual é o serviço?" dica={d.servico ? undefined : 'Escolha para abrir as perguntas certas.'}>
      <div className="g-figuras g-fig3">{SERVICOS.map((s) => <Opcao key={s} on={d.servico === s} escolher={() => mudar({ servico: s })}>{s}</Opcao>)}</div>
    </Bloco>
  )
  if (!d.servico) return servico
  const op = opcoesDoServico(d.servico), cabelo = d.servico !== 'Barba', barba = d.servico !== 'Cabelo'
  const onde = cabelo && barba ? 'no cabelo ou na barba' : cabelo ? 'no cabelo' : 'na barba'

  return (
    <>
      {servico}
      <Bloco titulo="Formato do rosto">
        <div className="g-figuras">{ROSTOS.map((r) => <Opcao key={r} on={d.rosto === r} escolher={() => mudar({ rosto: d.rosto === r ? '' : r })}><Desenho d={CONTORNOS[r]} box="0 0 60 72" />{r}</Opcao>)}</div>
      </Bloco>
      {cabelo && <Bloco titulo="Tipo de cabelo" dica="Primeiro o número, depois a letra.">
        <div className="g-figuras g-fig4">{CABELOS.map(([nome], i) => <Opcao key={nome} on={n === i + 1} escolher={() => mudar({ cabelo_tipo: n === i + 1 ? '' : `${i + 1}${letra}` })}><b>{i + 1}</b>{nome}</Opcao>)}</div>
        {n > 0 && <div className="g-figuras g-fig3">{CABELOS[n - 1][1].map((nome, i) => <Opcao key={nome} on={letra === 'ABC'[i]} escolher={() => mudar({ cabelo_tipo: `${n}${'ABC'[i]}` })}><Desenho d={fios(n - 1, i)} box="0 0 60 60" /><b>{n}{'ABC'[i]}</b>{nome}</Opcao>)}</div>}
      </Bloco>}
      {cabelo && <Bloco titulo="Cor do cabelo">{cor('cabelo')}</Bloco>}
      {barba && <Bloco titulo="Barba">{texto('barba', 'Como é a barba')}<p className="g-sub">Cor da barba</p>{cor('barba')}</Bloco>}
      <Bloco titulo="Preferências">
        {texto('gosta', `O que gosta ${onde}`, 2)}
        {texto('nao_gosta', `O que não gosta ${onde}`, 2)}
      </Bloco>
      <Bloco titulo="Qual imagem quer passar?" dica={d.imagem ? undefined : 'Arraste ou toque na régua para escolher.'}>
        {d.imagem && <b className="g-imagem">{d.imagem}</b>}
        {/* Tocar no meio não muda o valor inicial da régua: por isso também ouve o toque. */}
        <input type="range" min={0} max={4} step={1} aria-label="Imagem, de disponível a austero" aria-valuetext={d.imagem || 'Não escolhida'} className={d.imagem ? '' : 'g-vazia'}
          value={d.imagem ? IMAGENS.indexOf(d.imagem) : 2} onChange={naRegua} onClick={naRegua} />
        <div className="g-regua"><span>Disponível</span><span>Médio</span><span>Austero</span></div>
        {d.imagem && <><p className="g-sub">Características (até 4)</p>{varias('caracteristicas', caracteristicasDe(d.imagem), 4)}</>}
      </Bloco>
      <Bloco titulo="Como costuma se vestir" dica="Pode marcar mais de uma.">{varias('vestimenta', OPCOES.vestimenta)}</Bloco>
      <Bloco titulo="Atividade física">{uma('atividade', OPCOES.atividade)}</Bloco>
      <Bloco titulo={`Rotina com ${cabelo && barba ? 'o cabelo e a barba' : cabelo ? 'o cabelo' : 'a barba'}`}>
        <p className="g-sub">Costuma arrumar</p>{uma('arruma', op.arruma)}
        <p className="g-sub">O que usa</p>{varias('usa', op.usa, 20, 'Nada')}
        <p className="g-sub">Tempo que leva</p>{uma('tempo_arrumar', OPCOES.tempo_arrumar)}
      </Bloco>
      <Bloco titulo={cabelo && barba ? 'Saúde do cabelo, da barba e da pele' : cabelo ? 'Saúde do cabelo e do couro cabeludo' : 'Saúde da barba e da pele'} dica="Opcional. Só entra com a autorização do cliente.">
        {varias('saude', op.saude, 20, NADA_NA_SAUDE)}
        {texto('saude_detalhes', 'Detalhes (qual alergia, qual química e quando)')}
      </Bloco>
      <Bloco titulo="Disposição para investir">
        <p className="g-sub">Tempo por dia para arrumar</p>{uma('invest_tempo', OPCOES.invest_tempo)}
        <p className="g-sub">Volta à barbearia</p>{uma('invest_retorno', OPCOES.invest_retorno)}
        <p className="g-sub">Dinheiro no projeto</p>{uma('invest_dinheiro', op.invest_dinheiro)}
      </Bloco>
    </>
  )
}

/** Depois das fotos: o que o profissional conclui. */
export function ConclusaoDiagnostico({ d, mudar }: { d: Diagnostico; mudar: MudarDiagnostico }) {
  return (
    <Bloco titulo="Conclusão do profissional">
      <Field label="Recomendação"><textarea rows={2} maxLength={1000} value={d.recomendacao ?? ''} onChange={(e) => mudar({ recomendacao: e.target.value })} /></Field>
      <Field label="Observações"><textarea rows={2} maxLength={1000} value={d.observacoes ?? ''} onChange={(e) => mudar({ observacoes: e.target.value })} /></Field>
    </Bloco>
  )
}
