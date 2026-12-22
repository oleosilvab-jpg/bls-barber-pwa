/** Turnos de um dia de atendimento (ex.: manhã e tarde), sempre em HH:MM. O intervalo é o espaço entre eles. */
export type Turno = { inicio: string; fim: string }

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

/** Divide um dia de turno único em dois. Se o meio-dia cabe no turno, sugere almoço das 12:00 às 13:00; senão, abre outro turno depois.
    Devolve null quando não sobra espaço no dia. */
export function dividirTurno(t: Turno): [Turno, Turno] | null {
  if (min(t.inicio) < 12 * 60 && min(t.fim) > 13 * 60) return [{ inicio: t.inicio, fim: '12:00' }, { inicio: '13:00', fim: t.fim }]
  const inicio = min(t.fim) + 60, fim = Math.min(inicio + 4 * 60, 23 * 60 + 45)
  return inicio < fim ? [t, { inicio: hm(inicio), fim: hm(fim) }] : null
}

/** O que impede de salvar os turnos do dia, ou null se estiver tudo certo. */
export function erroNosTurnos(turnos: Turno[]): string | null {
  for (const [i, t] of turnos.entries()) {
    const nome = turnos.length > 1 ? `no ${i + 1}º turno, ` : ''
    if (!t.inicio || !t.fim) return `${nome}preencha o início e o fim.`
    if (t.fim <= t.inicio) return `${nome}o fim precisa ser depois do início.`
    if (i > 0 && t.inicio <= turnos[i - 1].fim) return `o ${i + 1}º turno precisa começar depois do fim do ${i}º.`
  }
  return null
}

/** Junta turnos que se encostam ou se sobrepõem (ex.: de profissionais diferentes); o que sobra separado é intervalo de verdade. */
export function juntarTurnos(turnos: Turno[]): Turno[] {
  const out: Turno[] = []
  for (const t of [...turnos].sort((a, b) => a.inicio.localeCompare(b.inicio))) {
    const u = out.at(-1)
    if (u && t.inicio <= u.fim) { if (t.fim > u.fim) u.fim = t.fim } else out.push({ inicio: t.inicio, fim: t.fim })
  }
  return out
}
