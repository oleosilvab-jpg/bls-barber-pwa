import { useEffect, useRef, useState } from 'react'
import { appUrl, errorMessage, supabase } from './supabase'

/** Se a página do Google não abrir nesse tempo, o botão volta a funcionar. */
const ESPERA = 15000

/**
 * Botão "Continuar com Google". Cada início de login troca o código guardado no aparelho: iniciar dois seguidos
 * pode fazer o Google devolver o primeiro, que já não vale. Por isso o botão trava depois do primeiro toque.
 */
export function useLoginGoogle(antes: () => void, aoErrar: (mensagem: string) => void) {
  const [abrindo, setAbrindo] = useState(false)
  const travado = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const soltar = () => { clearTimeout(timer.current); travado.current = false; setAbrindo(false) }
  useEffect(() => {
    // Voltou do Google pelo botão voltar: o navegador mostra a página como estava, com o botão travado.
    const voltou = (e: PageTransitionEvent) => { if (e.persisted) soltar() }
    window.addEventListener('pageshow', voltou)
    return () => { window.removeEventListener('pageshow', voltou); clearTimeout(timer.current) }
  }, [])
  async function google() {
    if (travado.current) return
    travado.current = true
    setAbrindo(true)
    timer.current = setTimeout(soltar, ESPERA)
    antes()
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: appUrl() } })
    if (error) { soltar(); aoErrar(errorMessage(error)) }
  }
  return { google, abrindo }
}

/** A tela de entrar abriu na volta de um login que não se completou: avisa, em vez de só mostrar a tela de novo. */
export function useLoginIncompleto(): string | null {
  const [incompleto] = useState(() => /[?&](code|error)=/.test(window.location.search))
  useEffect(() => {
    if (!incompleto) return
    const p = new URLSearchParams(window.location.search)
    for (const k of ['code', 'state', 'error', 'error_code', 'error_description']) p.delete(k)
    const q = p.toString()
    window.history.replaceState(window.history.state, '', window.location.pathname + (q ? '?' + q : '') + window.location.hash)
  }, [incompleto])
  return incompleto ? 'A entrada não foi concluída. Tente de novo.' : null
}
