import { useState } from 'react'
import { downloadSheet, openInGoogleSheets, type Sheet } from '../../lib/sheet'

/** Botões para salvar um resumo em planilha. */
export default function SheetButtons({ sheet, disabled }: { sheet: () => Sheet; disabled?: boolean }) {
  const [msg, setMsg] = useState<string | null>(null)
  async function google() {
    const ok = await openInGoogleSheets(sheet())
    setMsg(ok ? 'Tabela copiada. Na planilha nova do Google, toque na célula A1 e cole.' : 'Não foi possível copiar. Use “Baixar planilha” e abra o arquivo no Google Sheets.')
  }
  return (
    <div className="stack tight">
      <div className="actions">
        <button type="button" className="btn small" disabled={disabled} onClick={google}>Abrir no Google Sheets</button>
        <button type="button" className="btn small ghost" disabled={disabled} onClick={() => downloadSheet(sheet())}>Baixar planilha</button>
      </div>
      {msg && <p className="muted small">{msg}</p>}
    </div>
  )
}
