'use client'

// =============================================================================
// As setas de dependência, desenhadas por cima das barras.
//
// Camada própria (SVG) e não borda de elemento: uma seta liga DUAS linhas
// diferentes, e nenhum dos dois elementos pode desenhá-la sozinho. `pointer-
// events: none` na camada inteira, exceto na própria seta — senão ela roubaria
// o clique das barras que estão embaixo.
// =============================================================================

import { ALTURA_LINHA } from './gantt-linha'

export type Seta = {
  id: string
  /** coluna x do fim da barra de origem e da largada da barra de destino */
  xOrigem: number
  xDestino: number
  linhaOrigem: number
  linhaDestino: number
}

export function GanttDependencias({
  setas,
  largura,
  altura,
  podeRemover,
  aoRemover,
}: {
  setas: Seta[]
  largura: number
  altura: number
  podeRemover: boolean
  aoRemover: (id: string) => void
}) {
  if (!setas.length) return null
  const y = (linha: number) => linha * ALTURA_LINHA + ALTURA_LINHA / 2

  const traco = setas.map((s) => {
    const y1 = y(s.linhaOrigem)
    const y2 = y(s.linhaDestino)
    // Cotovelo: sai da origem, anda um pouco, desce/sobe, entra no destino.
    // Um traço reto na diagonal cruzaria as barras do meio e viraria teia.
    const meio = s.xDestino > s.xOrigem + 16
      ? s.xOrigem + 10
      : s.xDestino - 12
    return {
      id: s.id,
      meio,
      yMeio: (y1 + y2) / 2,
      d: `M ${s.xOrigem} ${y1} L ${meio} ${y1} L ${meio} ${y2} L ${s.xDestino - 4} ${y2}`,
    }
  })

  return (
    <>
      <svg
        className="absolute top-0 left-0 pointer-events-none z-[15]"
        width={largura}
        height={altura}
      >
        <defs>
          <marker id="seta-dep" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 z" className="fill-foreground/50" />
          </marker>
        </defs>
        {traco.map((t) => (
          <path
            key={t.id}
            d={t.d}
            fill="none"
            className="stroke-foreground/40"
            strokeWidth={1.5}
            markerEnd="url(#seta-dep)"
          />
        ))}
      </svg>

      {podeRemover && (
        // Alvo de clique ABAIXO das barras (z-5 < z-10): a seta nasce exatamente
        // no ponto de ligação da barra de origem, e um alvo por cima dele
        // impedia puxar a segunda flecha do mesmo card.
        <svg
          className="absolute top-0 left-0 pointer-events-none z-[5]"
          width={largura}
          height={altura}
        >
          {traco.map((t) => (
            <g key={t.id} className="group">
              {/* Alvo largo e invisível: uma linha de 1,5px é impossível de
                  acertar com o mouse. Só ele escuta o ponteiro. */}
              <path
                d={t.d}
                fill="none"
                stroke="transparent"
                strokeWidth={12}
                className="pointer-events-auto cursor-pointer"
                onClick={() => aoRemover(t.id)}
              >
                <title>Clique para remover esta dependência</title>
              </path>
              <circle
                cx={t.meio}
                cy={t.yMeio}
                r={6}
                className="fill-background stroke-red-500 opacity-0 group-hover:opacity-100 pointer-events-none"
              />
              <path
                d={`M ${t.meio - 2.5} ${t.yMeio} L ${t.meio + 2.5} ${t.yMeio}`}
                className="stroke-red-500 opacity-0 group-hover:opacity-100 pointer-events-none"
                strokeWidth={1.5}
              />
            </g>
          ))}
        </svg>
      )}
    </>
  )
}
