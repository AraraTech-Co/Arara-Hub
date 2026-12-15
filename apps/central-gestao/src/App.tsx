import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type Cartao, dataBr, ErroApi, type Eu, type Filtros, type PapelNoCartao, HUB_URL, type Membro, podeEditar, sair, STATUS, type Status, token } from './lib/api'
import { Acessos } from './Acessos'
import { moverPedeEvidencia } from './lib/fechamento'
import { aplicarSalvo } from './lib/quadro'
import { colunasCartao, conferir, exigirEquipe, montarArquivo, recorteDoQuadro } from './lib/exportar'
import { montarAba } from './lib/planilha'
import { BaixarExcel } from './BaixarExcel'
import { Importar } from './Importar'
import { CartaoPainel } from './CartaoPainel'
import { Lista } from './Lista'
import { pedidoDaUrl } from './lib/lista'
import { Resumo } from './Resumo'
import { Marketing } from './Marketing'
import { Documentos } from './Documentos'

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'sem_sessao' }
  | { tipo: 'sem_acesso' }
  | { tipo: 'indisponivel'; msg: string }
  | { tipo: 'ok'; eu: Eu }

export default function App() {
  const [estado, setEstado] = useState<Estado>(token() ? { tipo: 'carregando' } : { tipo: 'sem_sessao' })

  const entrar = useCallback(() => {
    if (!token()) return setEstado({ tipo: 'sem_sessao' })
    setEstado({ tipo: 'carregando' })
    api
      .eu()
      .then((eu) => setEstado({ tipo: 'ok', eu }))
      .catch((e) => {
        if (e instanceof ErroApi && e.status === 401) {
          sair()
          setEstado({ tipo: 'sem_sessao' })
        } else if (e instanceof ErroApi && e.status === 403) setEstado({ tipo: 'sem_acesso' })
        else setEstado({ tipo: 'indisponivel', msg: e instanceof Error ? e.message : 'Falha ao carregar.' })
      })
  }, [])

  useEffect(() => {
    if (token()) entrar()
  }, [entrar])

  if (estado.tipo === 'ok') return <Principal eu={estado.eu} onSessaoPerdida={() => { sair(); setEstado({ tipo: 'sem_sessao' }) }} />

  return (
    <div className="casca">
      <Topo />
      <main className="centro">
        {estado.tipo === 'carregando' && <p className="mudo">Carregando…</p>}
        {estado.tipo === 'sem_sessao' && (
          <div className="cartao-msg">
            <h1>Entre pelo Hub</h1>
            <p>A Central de Gestão usa o mesmo acesso do Hub da Arara Tech.</p>
            <a className="botao primario" href={HUB_URL}>Ir para o Hub</a>
          </div>
        )}
        {estado.tipo === 'sem_acesso' && (
          <div className="cartao-msg">
            <h1>Sem acesso</h1>
            <p>Sua conta ainda não tem acesso à Central de Gestão. Peça a liberação ao administrador da Central.</p>
            <a className="botao" href={HUB_URL}>Voltar ao Hub</a>
          </div>
        )}
        {estado.tipo === 'indisponivel' && (
          <div className="cartao-msg">
            <h1>Não foi possível abrir</h1>
            <p>{estado.msg}</p>
            <button type="button" className="botao primario" onClick={entrar}>Tentar de novo</button>
          </div>
        )}
      </main>
    </div>
  )
}

type Aba = 'resumo' | 'kanban' | 'marketing' | 'documentos' | 'acessos' | 'lista'

function Topo({ eu, aba, onAba }: { eu?: Eu; aba?: Aba; onAba?: (a: Aba) => void }) {
  return (
    <header className="topo">
      <div className="marca">
        <span className="marca-ponto" aria-hidden="true" />
        Central de Gestão
      </div>
      {aba && onAba && (
        <nav className="abas" aria-label="Seções">
          <button type="button" className={aba === 'resumo' ? 'ativa' : ''} aria-current={aba === 'resumo' ? 'page' : undefined} onClick={() => onAba('resumo')}>Resumo</button>
          <button type="button" className={aba === 'kanban' ? 'ativa' : ''} aria-current={aba === 'kanban' ? 'page' : undefined} onClick={() => onAba('kanban')}>Kanban</button>
          <button type="button" className={aba === 'marketing' ? 'ativa' : ''} aria-current={aba === 'marketing' ? 'page' : undefined} onClick={() => onAba('marketing')}>Marketing</button>
          <button type="button" className={aba === 'documentos' ? 'ativa' : ''} aria-current={aba === 'documentos' ? 'page' : undefined} onClick={() => onAba('documentos')}>Documentos</button>
          {eu?.role === 'admin' && (
            <button type="button" className={aba === 'acessos' ? 'ativa' : ''} aria-current={aba === 'acessos' ? 'page' : undefined} onClick={() => onAba('acessos')}>Acessos</button>
          )}
        </nav>
      )}
      <nav className="topo-dir">
        {eu && <span className="mudo">{eu.name}</span>}
        <a href={HUB_URL}>← Hub</a>
      </nav>
    </header>
  )
}

const FILTRO_VAZIO: Filtros = { status: '', responsavel: '', papel: 'dono', vencidos: false, q: '', arquivados: false }

function Principal({ eu, onSessaoPerdida }: { eu: Eu; onSessaoPerdida: () => void }) {
  // Aberta por um número do Resumo (`/?lista=…`), começa na lista dele.
  const [pedido] = useState(() => pedidoDaUrl(window.location.search))
  const [aba, setAba] = useState<Aba>(pedido ? 'lista' : 'resumo')
  const [versao, setVersao] = useState(0) // remonta o quadro, sem filtro, a cada vez que a aba é aberta
  const irPara = (a: Aba) => {
    // Fora da lista, o endereço volta ao da Central: recarregar não reabre a lista.
    if (aba === 'lista') window.history.replaceState(null, '', '/')
    setVersao((v) => v + 1)
    setAba(a)
  }
  const [membros, setMembros] = useState<Membro[]>([])
  useEffect(() => {
    api.membros().then(setMembros).catch(() => setMembros([]))
  }, [])
  const nomes = useMemo(() => new Map(membros.map((m) => [m.id, m.name])), [membros])
  const nomeDe = useCallback(
    (id: string | null) => (!id ? 'Sem responsável' : nomes.get(id) || (id === eu.id ? eu.name : 'Pessoa sem acesso ativo')),
    [nomes, eu],
  )
  return (
    <div className="casca">
      <Topo eu={eu} aba={aba} onAba={irPara} />
      <main>
        {aba === 'lista' && pedido ? (
          <Lista pedido={pedido} membros={membros} nomeDe={nomeDe} leitura={!podeEditar(eu)} onResumo={() => irPara('resumo')} onSessaoPerdida={onSessaoPerdida} />
        ) : aba === 'resumo' ? (
          <Resumo onSessaoPerdida={onSessaoPerdida} onAbrirKanban={() => irPara('kanban')} onAbrirMarketing={() => irPara('marketing')} />
        ) : aba === 'marketing' ? (
          <Marketing membros={membros} nomeDe={nomeDe} onSessaoPerdida={onSessaoPerdida} leitura={!podeEditar(eu)} />
        ) : aba === 'documentos' ? (
          <Documentos eu={eu} nomeDe={nomeDe} onSessaoPerdida={onSessaoPerdida} />
        ) : aba === 'acessos' && eu.role === 'admin' ? (
          <Acessos eu={eu} onSessaoPerdida={onSessaoPerdida} />
        ) : (
          <Quadro key={versao} eu={eu} onSessaoPerdida={onSessaoPerdida} />
        )}
      </main>
    </div>
  )
}

function Quadro({ eu, onSessaoPerdida }: { eu: Eu; onSessaoPerdida: () => void }) {
  const [membros, setMembros] = useState<Membro[]>([])
  const [filtros, setFiltros] = useState<Filtros>(FILTRO_VAZIO)
  const [busca, setBusca] = useState('')
  const [dados, setDados] = useState<{ itens: Cartao[]; total: number; incompleto: boolean } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [oculto, setOculto] = useState<string | null>(null)
  const editor = podeEditar(eu)
  const [aberto, setAberto] = useState<Cartao | 'novo' | null>(null)
  // Mover para Concluído sem evidência abre o cartão pedindo a evidência.
  const [concluindo, setConcluindo] = useState(false)
  const abrir = (c: Cartao | 'novo' | null, concluir = false) => { setConcluindo(concluir); setAberto(c) }
  const [importando, setImportando] = useState(false)
  const [arrastando, setArrastando] = useState<string | null>(null)
  const [alvo, setAlvo] = useState<Status | null>(null)

  const tratar = useCallback(
    (e: unknown) => {
      if (e instanceof ErroApi && (e.status === 401 || (e.status === 403 && e.codigo !== 'sem_permissao'))) return onSessaoPerdida()
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.')
    },
    [onSessaoPerdida],
  )

  const carregar = useCallback(() => {
    setErro(null)
    api.cartoes(filtros).then(setDados).catch(tratar)
  }, [filtros, tratar])

  useEffect(() => {
    api.membros().then(setMembros).catch(() => setMembros([]))
  }, [])
  useEffect(carregar, [carregar])
  useEffect(() => setOculto(null), [filtros])
  useEffect(() => {
    const t = setTimeout(() => setFiltros((f) => (f.q === busca ? f : { ...f, q: busca })), 300)
    return () => clearTimeout(t)
  }, [busca])
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), 5000)
    return () => clearTimeout(t)
  }, [aviso])

  const nomes = useMemo(() => new Map(membros.map((m) => [m.id, m.name])), [membros])
  const nomeDe = useCallback(
    (id: string | null) => (!id ? 'Sem responsável' : nomes.get(id) || (id === eu.id ? eu.name : 'Pessoa sem acesso ativo')),
    [nomes, eu],
  )

  const filtroAtivo = !!(filtros.status || filtros.responsavel || filtros.vencidos || filtros.q?.trim())

  async function mover(c: Cartao, status: Status) {
    if (c.status === status) return
    if (moverPedeEvidencia(c, status)) return abrir(c, true)
    setDados((d) => d && { ...d, itens: d.itens.map((x) => (x.id === c.id ? { ...x, status } : x)) })
    try {
      const r = await api.editar(c.id, { versao: c.versao, status })
      setDados((d) => d && { ...d, itens: d.itens.map((x) => (x.id === c.id ? r.cartao : x)) })
      setAviso(`“${c.titulo}” movido para ${STATUS.find((s) => s.id === status)?.nome}.`)
    } catch (e) {
      if (e instanceof ErroApi && e.status === 409) setAviso('Outra pessoa alterou este cartão. O quadro foi recarregado.')
      else if (e instanceof ErroApi && e.codigo === 'evidencia_obrigatoria') abrir(c, true)
      else tratar(e)
      carregar()
    }
  }

  // O cartão devolvido pelo servidor entra no quadro já; a recarga só confirma depois.
  function salvo(c: Cartao, msg?: string) {
    setAberto(null)
    const r = aplicarSalvo(dados, c, filtros)
    setDados(r.dados)
    setOculto(r.visivel ? null : c.titulo)
    setAviso(msg ?? 'Cartão salvo.')
    carregar()
  }

  async function preparar() {
    setErro(null)
    const f = { ...filtros, q: busca }
    const r = await api.cartoes(f)
    const linhas = conferir(r)
    exigirEquipe(membros)
    setDados(r)
    return montarArquivo('kanban', montarAba('Kanban', colunasCartao(nomeDe), linhas), recorteDoQuadro(f, nomeDe), new Date())
  }

  const colunas = filtros.arquivados ? null : STATUS

  return (
    <>
        <div className="cabeca">
          <div>
            <h1>Kanban da gestão</h1>
            <p className="mudo">Decisões e atividades da gestão. Não altera tickets, negócios nem outros sistemas.</p>
          </div>
          <div className="cabeca-acoes">
            <BaixarExcel preparar={preparar} onFalha={tratar} desligado={!dados} />
            {editor && (
              <button type="button" className="botao" onClick={() => setImportando(true)}>
                Importar planilha
              </button>
            )}
            {editor && (
              <button type="button" className="botao primario" onClick={() => abrir('novo')}>
                + Novo cartão
              </button>
            )}
          </div>
        </div>

        <section className="filtros" aria-label="Filtros">
          <label>
            Buscar no título
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={200} />
          </label>
          <label>
            Pessoa
            <select value={filtros.responsavel} onChange={(e) => setFiltros({ ...filtros, responsavel: e.target.value })}>
              <option value="">Todos</option>
              <option value="nenhum">Sem responsável</option>
              {membros.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
            </select>
          </label>
          {filtros.responsavel && filtros.responsavel !== 'nenhum' && (
            <label>
              Como
              <select value={filtros.papel || 'dono'} onChange={(e) => setFiltros({ ...filtros, papel: e.target.value as PapelNoCartao })}>
                <option value="dono">Dono</option>
                <option value="apoio">Apoio</option>
                <option value="qualquer">Dono ou apoio</option>
              </select>
            </label>
          )}
          <label>
            Status
            <select value={filtros.status} onChange={(e) => setFiltros({ ...filtros, status: e.target.value })}>
              <option value="">Todos</option>
              {STATUS.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={!!filtros.vencidos} onChange={(e) => setFiltros({ ...filtros, vencidos: e.target.checked })} />
            Só vencidos
          </label>
          <label className="check">
            <input type="checkbox" checked={!!filtros.arquivados} onChange={(e) => setFiltros({ ...filtros, arquivados: e.target.checked })} />
            Ver arquivados
          </label>
        </section>

        {(filtroAtivo || filtros.arquivados) && dados && (
          <p className="aviso" role="status">
            {filtros.arquivados ? 'Mostrando cartões arquivados' : 'Filtro ativo'} · {dados.total}{' '}
            {dados.total === 1 ? 'cartão' : 'cartões'}. Os demais continuam no quadro.{' '}
            <button type="button" className="link" onClick={() => { setBusca(''); setFiltros(FILTRO_VAZIO) }}>
              Limpar filtros
            </button>
          </p>
        )}
        {dados?.incompleto && <p className="aviso aviso-erro">A lista pode estar incompleta: há mais cartões do que o limite de leitura.</p>}
        {erro && (
          <p className="aviso aviso-erro" role="alert">
            {erro} <button type="button" className="link" onClick={carregar}>Tentar de novo</button>
          </p>
        )}
        {oculto && (
          <p className="aviso" role="status">
            “{oculto}” foi salvo, mas os filtros atuais o escondem.{' '}
            <button type="button" className="link" onClick={() => { setOculto(null); setBusca(''); setFiltros(FILTRO_VAZIO) }}>
              Limpar filtros
            </button>
          </p>
        )}
        <div aria-live="polite" className="sr">{aviso}</div>
        {aviso && <div className="toast" role="status">{aviso}</div>}

        {!dados && !erro && <p className="mudo">Carregando cartões…</p>}

        {dados && colunas && (
          <div className="quadro">
            {colunas.map((col) => {
              const itens = dados.itens.filter((c) => c.status === col.id)
              return (
                <section
                  key={col.id}
                  className={`coluna${alvo === col.id ? ' alvo' : ''}`}
                  aria-label={col.nome}
                  onDragOver={(e) => { if (arrastando) { e.preventDefault(); setAlvo(col.id) } }}
                  onDragLeave={() => setAlvo((a) => (a === col.id ? null : a))}
                  onDrop={(e) => {
                    e.preventDefault()
                    const c = dados.itens.find((x) => x.id === arrastando)
                    setArrastando(null)
                    setAlvo(null)
                    if (c) void mover(c, col.id)
                  }}
                >
                  <h2>{col.nome} <span className="contagem">{itens.length}</span></h2>
                  {itens.length === 0 && <p className="mudo vazio">Nenhum cartão</p>}
                  {itens.map((c) => (
                    <CartaoItem key={c.id} c={c} nomeDe={nomeDe} onAbrir={() => abrir(c)} onMover={editor ? (s) => mover(c, s) : undefined}
                      onArrastar={editor ? (on) => setArrastando(on ? c.id : null) : undefined} />
                  ))}
                </section>
              )
            })}
          </div>
        )}

        {dados && !colunas && (
          <div className="lista-arquivados">
            {dados.itens.length === 0 && <p className="mudo">Nenhum cartão arquivado.</p>}
            {dados.itens.map((c) => (
              <CartaoItem key={c.id} c={c} nomeDe={nomeDe} onAbrir={() => abrir(c)} />
            ))}
          </div>
        )}
      {importando && (
        <Importar
          membros={membros}
          onFechar={() => setImportando(false)}
          onFalha={(e) => { setImportando(false); tratar(e) }}
          onCriados={(n) => { setAviso(n === 1 ? '1 cartão importado.' : `${n} cartões importados.`); carregar() }}
        />
      )}
      {aberto && (
        <CartaoPainel
          cartao={aberto === 'novo' ? null : aberto}
          membros={membros}
          nomeDe={nomeDe}
          onFechar={() => setAberto(null)}
          onSalvo={salvo}
          leitura={!editor}
          concluir={concluindo}
        />
      )}
    </>
  )
}

function CartaoItem({
  c,
  nomeDe,
  onAbrir,
  onMover,
  onArrastar,
}: {
  c: Cartao
  nomeDe: (id: string | null) => string
  onAbrir: () => void
  onMover?: (s: Status) => void
  onArrastar?: (on: boolean) => void
}) {
  return (
    <article
      className={`item${c.vencido ? ' vencido' : ''}`}
      draggable={!!onArrastar}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onArrastar?.(true) }}
      onDragEnd={() => onArrastar?.(false)}
    >
      <button type="button" className="item-titulo" onClick={onAbrir}>{c.titulo}</button>
      <div className="item-meta">
        <span>{nomeDe(c.responsavel_id)}{c.apoios_ids?.length ? ` +${c.apoios_ids.length} apoio${c.apoios_ids.length > 1 ? 's' : ''}` : ''}</span>
        {c.prazo && <span>Prazo {dataBr(c.prazo)}</span>}
        {c.vencido && <span className="selo-vencido">⚠ Vencido</span>}
        {c.legado_a_revisar && <span className="selo-legado">Legado a revisar</span>}
      </div>
      {c.proximo_passo && <div className="item-passo">Próximo: {c.proximo_passo.texto}{c.proximo_passo.data ? ` · ${dataBr(c.proximo_passo.data)}` : ''}</div>}
      {onMover && (
        <label className="mover">
          <span className="sr">Mover “{c.titulo}” para</span>
          <select value={c.status} onChange={(e) => onMover(e.target.value as Status)} aria-label={`Mover ${c.titulo} para`}>
            {STATUS.map((s) => <option key={s.id} value={s.id}>{s.id === c.status ? `Em: ${s.nome}` : `Mover para ${s.nome}`}</option>)}
          </select>
        </label>
      )}
    </article>
  )
}
