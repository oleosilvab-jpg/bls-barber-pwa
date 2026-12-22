import { useEffect, useRef, useState } from 'react'

const INTERVALO = 30 * 60 * 1000

/**
 * Telas carregadas só quando abrem. A versão nova apaga os arquivos da antiga, então a tela aberta precisa já ter
 * estas na memória; sem isso, abrir a comanda ou o caixa antes de atualizar daria erro. Ao criar outro lazy(), inclua aqui.
 */
const guardarTelas = () => {
  import('../gestao/CaixaNoApp').catch(() => {})
  import('../gestao/ComandaNoApp').catch(() => {})
}

/**
 * Faixa "Nova versão, toque para atualizar", igual em todos os apps.
 * O service worker baixa e ativa a versão nova sozinho, mas a tela aberta continua na antiga até recarregar.
 * Aqui só avisamos: quem recarrega é a pessoa, para não perder uma comanda ou um formulário aberto.
 */
export default function AvisoNovaVersao() {
  const [nova, setNova] = useState(false)
  const [fechado, setFechado] = useState(false)
  const ultima = useRef(0)

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const sw = navigator.serviceWorker
    // Na primeira visita o service worker também assume a página, mas aí não há versão nova.
    let jaTinha = !!sw.controller
    if (jaTinha) guardarTelas()
    const trocou = () => {
      if (jaTinha) { setNova(true); setFechado(false) } else guardarTelas()
      jaTinha = true
    }

    // App instalado pode ficar dias aberto sem recarregar: procura versão nova ao voltar para ele e de tempos em tempos.
    const procurar = () => {
      if (document.visibilityState !== 'visible' || Date.now() - ultima.current < 60_000) return
      ultima.current = Date.now()
      sw.getRegistration().then((r) => r?.update()).catch(() => {}) // sem internet: tenta na próxima
    }
    const voltou = () => { if (document.visibilityState === 'visible') { setFechado(false); procurar() } }

    sw.addEventListener('controllerchange', trocou)
    document.addEventListener('visibilitychange', voltou)
    const t = setInterval(procurar, INTERVALO)
    return () => {
      sw.removeEventListener('controllerchange', trocou)
      document.removeEventListener('visibilitychange', voltou)
      clearInterval(t)
    }
  }, [])

  if (!nova || fechado) return null
  return (
    <div className="nova-versao" role="status">
      <button type="button" className="nova-versao-ir" onClick={() => location.reload()}>
        <strong>Nova versão</strong><span>Toque para atualizar</span>
      </button>
      <button type="button" className="nova-versao-x" aria-label="Fechar aviso" onClick={() => setFechado(true)}>×</button>
    </div>
  )
}
