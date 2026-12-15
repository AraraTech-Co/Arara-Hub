import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Membro } from './lib/api'
import { CAMPOS, type Cabecalho, conferirLigacao, contar, digital, type Envio, type Existente, enviar, type Ligacao, ligarPorNome, modelo, montarPrevia, paraEnviar, separar } from './lib/importar'
import { type Linha, lerPlanilha, NaoLe, TETO_BYTES } from './lib/ler-planilha'

type Lido = { nome: string; dig: string; cabecalho: Cabecalho; linhas: Linha[]; existentes: Existente[] }
type Falha = { status: number; codigo: string; message: string }

const SITUACAO = { criar: 'Vai criar', erro: 'Com erro', repetido: 'Título repetido' }
const RESULTADO: Record<Envio['resultado'], string> = {
  criado: 'Criado',
  ja_criado: 'Já estava criado por você',
  de_outra_pessoa: 'Já importada por outra pessoa',
  recusado: 'Recusado',
  nao_enviado: 'Não enviado',
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

function baixarModelo() {
  const url = URL.createObjectURL(new Blob([modelo()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'modelo-importar-cartoes.xlsx'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

/** Títulos de todos os cartões, ativos e arquivados. Leitura parcial não serve: o aviso de repetido ficaria furado. */
async function titulosDaBase(): Promise<Existente[]> {
  const todos: Existente[] = []
  for (const arquivados of [false, true]) {
    const r = await api.cartoes({ arquivados })
    if (r.incompleto || r.itens.length !== r.total) throw new NaoLe('Não deu para ler todos os cartões para conferir títulos repetidos. Tente de novo.')
    for (const c of r.itens) todos.push({ titulo: c.titulo, arquivado: !!c.arquivado })
  }
  return todos
}

export function Importar({ membros, onFechar, onFalha, onCriados }: {
  membros: Membro[]
  onFechar: () => void
  /** Sessão perdida e falhas que não são da planilha. */
  onFalha: (e: unknown) => void
  /** Chamado ao fechar, se algum cartão foi criado. */
  onCriados: (n: number) => void
}) {
  const [lido, setLido] = useState<Lido | null>(null)
  const [lendo, setLendo] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [lig, setLig] = useState<Ligacao>({})
  const [escolha, setEscolha] = useState<Map<number, boolean>>(new Map())
  const [entendi, setEntendi] = useState(false)
  const [enviando, setEnviando] = useState<{ feitos: number; total: number } | null>(null)
  const [resultado, setResultado] = useState<{ envios: Envio[]; parou: Falha | null } | null>(null)
  const criados = useRef(0)
  const entrada = useRef<HTMLInputElement>(null)

  const fechar = () => {
    if (enviando) return
    if (criados.current > 0) onCriados(criados.current)
    onFechar()
  }
  const fecharRef = useRef(fechar)
  fecharRef.current = fechar
  useEffect(() => {
    // O foco entra na janela: quem usa teclado não fica preso no quadro por trás.
    entrada.current?.focus()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && fecharRef.current()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])

  async function escolherArquivo(f: File | undefined) {
    if (!f) return
    setAviso(null)
    setLido(null)
    setResultado(null)
    if (f.size > TETO_BYTES) {
      setAviso('O arquivo passa de 5 MB.')
      return
    }
    if (membros.length === 0) {
      setAviso('A lista de pessoas não carregou. Recarregue a página e tente de novo.')
      return
    }
    setLendo(true)
    try {
      const bytes = new Uint8Array(await f.arrayBuffer())
      const { cabecalho, linhas } = separar(await lerPlanilha(f.name, bytes))
      const [dig, existentes] = await Promise.all([digital(bytes), titulosDaBase()])
      setLido({ nome: f.name, dig, cabecalho, linhas, existentes })
      setLig(ligarPorNome(cabecalho.nomes))
      setEscolha(new Map())
      setEntendi(false)
    } catch (e) {
      if (e instanceof NaoLe) setAviso(e.message)
      else onFalha(e)
    } finally {
      setLendo(false)
      if (entrada.current) entrada.current.value = ''
    }
  }

  const erroLigacao = lido ? conferirLigacao(lig) : null
  const previa = useMemo(() => {
    if (!lido || erroLigacao) return null
    return montarPrevia(lido.linhas, lig, membros, lido.existentes).map((l) =>
      escolha.has(l.numero) && l.situacao !== 'erro' ? { ...l, marcada: escolha.get(l.numero)! } : l,
    )
  }, [lido, lig, membros, escolha, erroLigacao])
  const conta = useMemo(() => {
    const c = { criar: 0, erro: 0, repetido: 0 }
    for (const l of previa ?? []) c[l.situacao]++
    return c
  }, [previa])
  const vao = previa ? paraEnviar(previa) : []

  function ligar(campo: keyof Ligacao, valor: string) {
    setLig((l) => {
      const n = { ...l }
      if (valor === '') delete n[campo]
      else n[campo] = Number(valor)
      return n
    })
    setEscolha(new Map())
    setEntendi(false)
  }

  async function gravar() {
    if (!lido || vao.length === 0) return
    setEnviando({ feitos: 0, total: vao.length })
    setResultado(null)
    const r = await enviar(vao, lido.dig, (dados) => api.criar(dados), (feitos) => setEnviando({ feitos, total: vao.length }))
    criados.current += contar(r.envios).criado
    setEnviando(null)
    setResultado(r)
    if (r.parou && (r.parou.status === 401 || (r.parou.status === 403 && r.parou.codigo !== 'sem_permissao'))) onFalha(r.parou)
  }

  const res = resultado ? contar(resultado.envios) : null
  const comMotivo = resultado?.envios.filter((e) => e.resultado !== 'criado' && e.resultado !== 'ja_criado') ?? []

  return (
    <div className="veu" onMouseDown={(e) => e.target === e.currentTarget && fechar()}>
      <aside className="painel painel-largo" role="dialog" aria-modal="true" aria-labelledby="importar-titulo">
        <header className="painel-topo">
          <h2 id="importar-titulo">Importar cartões</h2>
          <button type="button" className="botao fantasma" onClick={fechar} aria-label="Fechar" disabled={!!enviando}>✕</button>
        </header>

        <p className="mudo">
          Planilha .xlsx (a primeira aba) ou .csv, até 5 MB e 1.000 linhas. O arquivo é lido aqui no navegador e não fica guardado.
          Nenhum cartão existente é alterado.
        </p>
        <div className="acoes-inicio">
          <label className="botao">
            {lendo ? 'Lendo…' : lido ? 'Escolher outro arquivo' : 'Escolher arquivo'}
            <input ref={entrada} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr"
              disabled={lendo || !!enviando} onChange={(e) => void escolherArquivo(e.target.files?.[0])} />
          </label>
          <button type="button" className="botao fantasma" onClick={baixarModelo}>Baixar modelo</button>
        </div>
        {aviso && <p className="aviso aviso-erro" role="alert">{aviso}</p>}

        {lido && !resultado && !enviando && (
          <>
            <section aria-labelledby="ligar-titulo">
              <h3 id="ligar-titulo">{lido.nome}: {lido.linhas.length} {lido.linhas.length === 1 ? 'linha' : 'linhas'}</h3>
              <p className="mudo">Escolha de qual coluna vem cada campo. As colunas com o mesmo nome já vêm ligadas.</p>
              <div className="ligacoes formulario">
                {CAMPOS.map((c) => (
                  <label key={c.id} title={c.ajuda}>
                    {c.nome}{c.id === 'titulo' ? ' *' : ''}
                    <select value={lig[c.id] ?? ''} onChange={(e) => ligar(c.id, e.target.value)}>
                      <option value="">— não usar —</option>
                      {lido.cabecalho.nomes.map((n, i) => (
                        <option key={i} value={i}>{n.trim() || `Coluna ${i + 1} (sem nome)`}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {erroLigacao && <p className="aviso aviso-erro" role="alert">{erroLigacao}</p>}
            </section>

            {previa && (
              <section aria-labelledby="previa-titulo">
                <h3 id="previa-titulo">Prévia</h3>
                <p role="status">
                  {conta.criar} para criar · {conta.repetido} com título repetido · {conta.erro} com erro
                </p>
                {conta.repetido > 0 && <p className="mudo">Linha com título repetido vem desmarcada. Marque se quiser criar mesmo assim.</p>}
                <div className="previa-rolagem">
                  <table className="previa">
                    <thead>
                      <tr><th scope="col"><span className="sr">Criar</span></th><th scope="col">Linha</th><th scope="col">Título</th><th scope="col">Responsável</th><th scope="col">Situação</th></tr>
                    </thead>
                    <tbody>
                      {previa.map((l) => (
                        <tr key={l.numero} className={`previa-${l.situacao}`}>
                          <td>
                            <input type="checkbox" checked={l.marcada && l.situacao !== 'erro'} disabled={l.situacao === 'erro'}
                              aria-label={`Criar a linha ${l.numero}`}
                              onChange={(e) => setEscolha((m) => new Map(m).set(l.numero, e.target.checked))} />
                          </td>
                          <td>{l.numero}</td>
                          <td className="previa-texto">{l.titulo || <span className="mudo">(sem título)</span>}</td>
                          <td>{l.responsavel ?? <span className="mudo">—</span>}</td>
                          <td>
                            <strong>{SITUACAO[l.situacao]}</strong>
                            {l.motivos.length > 0 && <ul className="motivos">{l.motivos.map((m, i) => <li key={i}>{m}</li>)}</ul>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {conta.erro > 0 && (
                  <label className="confirmar">
                    <input type="checkbox" checked={entendi} onChange={(e) => setEntendi(e.target.checked)} />
                    Entendi: {conta.erro === 1 ? 'a linha com erro não será criada' : `as ${conta.erro} linhas com erro não serão criadas`}. Corrija na planilha e importe de novo, se quiser.
                  </label>
                )}
                <div className="acoes">
                  <button type="button" className="botao" onClick={fechar}>Cancelar</button>
                  <button type="button" className="botao primario" onClick={() => void gravar()} disabled={vao.length === 0 || (conta.erro > 0 && !entendi)}>
                    {vao.length === 1 ? 'Criar 1 cartão' : `Criar ${vao.length} cartões`}
                  </button>
                </div>
              </section>
            )}
          </>
        )}

        {enviando && (
          <section aria-live="polite">
            <p>Gravando {enviando.feitos} de {enviando.total}…</p>
            <progress max={enviando.total} value={enviando.feitos} />
            <p className="mudo">Não feche esta janela até terminar.</p>
          </section>
        )}

        {resultado && res && (
          <section aria-labelledby="resultado-titulo">
            <h3 id="resultado-titulo">Resultado</h3>
            <ul className="resultado">
              <li><strong>{res.criado}</strong> {res.criado === 1 ? 'cartão criado' : 'cartões criados'}</li>
              {res.ja_criado > 0 && <li>{plural(res.ja_criado, 'linha já estava criada', 'linhas já estavam criadas')} por você, deste mesmo arquivo</li>}
              {res.de_outra_pessoa > 0 && <li>{plural(res.de_outra_pessoa, 'linha já importada', 'linhas já importadas')} por outra pessoa</li>}
              {res.recusado > 0 && <li>{plural(res.recusado, 'linha recusada', 'linhas recusadas')} pelo servidor</li>}
              {res.nao_enviado > 0 && <li>{plural(res.nao_enviado, 'linha não enviada', 'linhas não enviadas')}</li>}
            </ul>
            {resultado.parou && (
              <p className="aviso aviso-erro" role="alert">
                A gravação parou: {resultado.parou.message} Tentar de novo continua de onde parou, sem criar duas vezes.
              </p>
            )}
            {comMotivo.length > 0 && (
              <ul className="motivos">
                {comMotivo.map((e) => <li key={e.numero}>Linha {e.numero}: {RESULTADO[e.resultado]}{e.mensagem ? ` — ${e.mensagem}` : ''}</li>)}
              </ul>
            )}
            <div className="acoes">
              {resultado.parou && <button type="button" className="botao" onClick={() => void gravar()}>Tentar de novo</button>}
              <button type="button" className="botao primario" onClick={fechar}>Fechar</button>
            </div>
          </section>
        )}
      </aside>
    </div>
  )
}
