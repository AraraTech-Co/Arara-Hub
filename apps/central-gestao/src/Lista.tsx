import { useCallback, useEffect, useState } from 'react'
import { api, type Cartao, ErroApi, instanteBr, type Membro, nomeMes, type RegistroMkt } from './lib/api'
import { avisoDoEstado, avisoFaltou, avisoMudou, type ItemLista, juntar, linhaDe, type PedidoLista, type RespostaLista } from './lib/lista'
import { abaDaLista, conferir, exigirEquipe, lerTudo, montarArquivo, recorteDaLista } from './lib/exportar'
import { BaixarExcel } from './BaixarExcel'
import { CartaoPainel } from './CartaoPainel'
import { MktPainel } from './Marketing'

type Props = { pedido: PedidoLista; membros: Membro[]; nomeDe: (id: string | null) => string; leitura: boolean; onResumo: () => void; onSessaoPerdida: () => void }

/** Os registros por trás de um número do Resumo, de 50 em 50. */
export function Lista({ pedido, membros, nomeDe, leitura, onResumo, onSessaoPerdida }: Props) {
  const [dados, setDados] = useState<RespostaLista | null>(null)
  const [itens, setItens] = useState<ItemLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [cartao, setCartao] = useState<Cartao | null>(null)
  const [mkt, setMkt] = useState<RegistroMkt | null>(null)

  const tratar = useCallback(
    (e: unknown) => {
      if (e instanceof ErroApi && (e.status === 401 || (e.status === 403 && e.codigo !== 'sem_permissao'))) return onSessaoPerdida()
      // API de antes desta tela: a rota ainda não existe.
      if (e instanceof ErroApi && e.status === 404) return setErro('Esta lista ainda não está disponível.')
      setErro(e instanceof Error ? e.message : 'Falha ao carregar a lista.')
    },
    [onSessaoPerdida],
  )
  const ler = useCallback(
    (offset: number) => {
      setCarregando(true)
      setErro(null)
      api
        .lista(pedido.indicador, pedido.mes, offset)
        .then((r) => {
          // Página seguinte que falhou: o que já está na tela fica, com o aviso.
          if (offset && r.state !== 'ok') return setErro(avisoDoEstado(r))
          setDados(r)
          setItens((a) => (offset ? juntar(a, r.itens) : r.itens))
        })
        .catch(tratar)
        .finally(() => setCarregando(false))
    },
    [pedido, tratar],
  )
  useEffect(() => ler(0), [ler])

  async function preparar() {
    setErro(null)
    const r = await lerTudo((offset) => api.lista(pedido.indicador, pedido.mes, offset))
    const linhas = conferir(r)
    if (linhas.some((i) => i.tipo === 'cartao' || i.tipo === 'marketing')) exigirEquipe(membros)
    setDados(r)
    setItens(linhas)
    return montarArquivo(pedido.indicador.replace(/[._]/g, '-'), abaDaLista(linhas, nomeDe), recorteDaLista(r), new Date())
  }

  const naoVeio = dados && avisoDoEstado(dados)
  const mudou = dados && avisoMudou(pedido.antes, dados.total)
  const faltou = dados && avisoFaltou(itens.length, dados)
  const recarregar = () => { setCartao(null); setMkt(null); ler(0) }

  return (
    <>
      <div className="cabeca">
        <div>
          <p className="mudo"><button type="button" className="link" onClick={onResumo}>← Resumo</button>{dados && ` · ${dados.area}`}</p>
          <h1>{dados ? dados.label : 'Lista'}{dados?.periodo ? ` · ${nomeMes(dados.periodo.mes)}` : ''}</h1>
          <p className="mudo">
            {dados && dados.total !== null ? <>{dados.total} {dados.total === 1 ? 'registro' : 'registros'} · lido em {instanteBr(dados.lido_em)}</> : carregando ? 'Carregando…' : ''}
          </p>
        </div>
        <div className="cabeca-acoes">
          {dados && !naoVeio && <BaixarExcel preparar={preparar} onFalha={tratar} desligado={carregando} />}
          <button type="button" className="botao" onClick={() => ler(0)} disabled={carregando}>{carregando ? 'Atualizando…' : 'Atualizar'}</button>
        </div>
      </div>

      {mudou && <p className="aviso" role="status">{mudou}</p>}
      {naoVeio && <p className="aviso aviso-erro" role="alert">{naoVeio}</p>}
      {erro && <p className="aviso aviso-erro" role="alert">{erro}</p>}

      {dados && !naoVeio && (
        <>
          {itens.length === 0 ? (
            <p className="mudo">Nenhum registro neste número.</p>
          ) : (
            <ul className="lista-mkt">
              {itens.map((i) => {
                const l = linhaDe(i, pedido.indicador, nomeDe)
                const miolo = (
                  <>
                    <span className="mkt-titulo">{l.codigo && <span className="lista-codigo">{l.codigo}</span>}{l.titulo}{l.url && <span aria-hidden="true"> ↗</span>}</span>
                    <span className="item-meta">{l.meta.map((m, n) => <span key={n}>{m}</span>)}</span>
                  </>
                )
                return (
                  <li key={`${i.tipo}:${i.id}`}>
                    {i.tipo === 'cartao' || i.tipo === 'marketing' ? (
                      <button type="button" className="mkt-item" onClick={() => (i.tipo === 'cartao' ? setCartao(i.registro) : setMkt(i.registro))}>{miolo}</button>
                    ) : l.url ? (
                      <a className="mkt-item" href={l.url} target="_blank" rel="noopener noreferrer">{miolo}</a>
                    ) : (
                      <div className="mkt-item">{miolo}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {dados.proximo_offset !== null && (
            <p className="lista-mais">
              <button type="button" className="botao" disabled={carregando} onClick={() => ler(dados.proximo_offset!)}>{carregando ? 'Carregando…' : 'Mostrar mais'}</button>{' '}
              <span className="mudo">{itens.length} de {dados.total}</span>
            </p>
          )}
          {faltou && <p className="aviso" role="status">{faltou}</p>}
          <p className="mudo nota lista-nota">O que entra: {dados.universe}.</p>
        </>
      )}

      {cartao && <CartaoPainel cartao={cartao} membros={membros} nomeDe={nomeDe} onFechar={() => setCartao(null)} onSalvo={recarregar} leitura={leitura} concluir={false} />}
      {mkt && <MktPainel registro={mkt} membros={membros} leitura={leitura} onFechar={() => setMkt(null)} onSalvo={recarregar} />}
    </>
  )
}
