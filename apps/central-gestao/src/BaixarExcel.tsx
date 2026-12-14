import { useState } from 'react'
import { type Arquivo, NaoExporta } from './lib/exportar'

const TIPO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

function baixar(a: Arquivo) {
  const url = URL.createObjectURL(new Blob([a.conteudo], { type: TIPO }))
  const link = document.createElement('a')
  link.href = url
  link.download = a.nome
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** `preparar` relê o recorte inteiro na hora do clique: o arquivo nunca sai pela metade nem com filtro antigo. */
export function BaixarExcel({ preparar, onFalha, desligado }: { preparar: () => Promise<Arquivo>; onFalha: (e: unknown) => void; desligado?: boolean }) {
  const [preparando, setPreparando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  async function clicar() {
    setPreparando(true)
    setAviso(null)
    try {
      baixar(await preparar())
    } catch (e) {
      if (e instanceof NaoExporta) setAviso(e.message)
      else onFalha(e)
    } finally {
      setPreparando(false)
    }
  }
  return (
    <span className="baixar">
      <button type="button" className="botao" onClick={clicar} disabled={desligado || preparando}>{preparando ? 'Preparando…' : 'Baixar Excel'}</button>
      <span className="baixar-aviso" role="status">{aviso}</span>
    </span>
  )
}
