import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ErroApi, type Eu, instanteBr, novaChave, podeEditar, STATUS } from './lib/api'
import {
  type CartaoQueCita,
  conferirVersao,
  type Documento,
  nomeTipoDoc,
  podeMudarQuemVe,
  TIPOS_DOC,
  VERSOES_MAX,
  VISIBILIDADES,
} from './lib/documentos'
import { urlSegura } from './lib/vinculos'

type Props = { eu: Eu; nomeDe: (id: string | null) => string; onSessaoPerdida: () => void }

const sessaoPerdida = (e: unknown) => e instanceof ErroApi && (e.status === 401 || (e.status === 403 && e.codigo !== 'sem_permissao'))

export function Documentos({ eu, nomeDe, onSessaoPerdida }: Props) {
  const [tipo, setTipo] = useState('')
  const [busca, setBusca] = useState('')
  const [q, setQ] = useState('')
  const [dados, setDados] = useState<{ itens: Documento[]; total: number; incompleto: boolean } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aberto, setAberto] = useState<string | 'novo' | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  const tratar = useCallback(
    (e: unknown) => {
      if (sessaoPerdida(e)) return onSessaoPerdida()
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.')
    },
    [onSessaoPerdida],
  )
  const carregar = useCallback(() => {
    setErro(null)
    api.documentos({ tipo, q }).then(setDados).catch(tratar)
  }, [tipo, q, tratar])

  useEffect(carregar, [carregar])
  useEffect(() => {
    const t = setTimeout(() => setQ(busca), 300)
    return () => clearTimeout(t)
  }, [busca])
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), 4000)
    return () => clearTimeout(t)
  }, [aviso])

  const filtroAtivo = !!(tipo || q.trim())
  const fechar = useCallback(() => setAberto(null), [])

  return (
    <>
      <div className="cabeca">
        <div>
          <h1>Documentos</h1>
          <p className="mudo">Índice de contratos, PRDs, relatórios e materiais de parceiros. A Central guarda o link de cada versão; o arquivo fica onde já está.</p>
        </div>
        <div className="cabeca-acoes">
          {podeEditar(eu) && <button type="button" className="botao primario" onClick={() => setAberto('novo')}>+ Novo documento</button>}
        </div>
      </div>

      <section className="filtros" aria-label="Filtros">
        <label>
          Buscar no título
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={200} />
        </label>
        <label>
          Tipo
          <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="">Todos</option>
            {TIPOS_DOC.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
          </select>
        </label>
      </section>

      {filtroAtivo && dados && (
        <p className="aviso" role="status">
          Filtro ativo · {dados.total} {dados.total === 1 ? 'documento' : 'documentos'}.{' '}
          <button type="button" className="link" onClick={() => { setTipo(''); setBusca('') }}>Limpar filtros</button>
        </p>
      )}
      {dados?.incompleto && <p className="aviso" role="status">A lista passou do limite de leitura e pode estar incompleta.</p>}
      {erro && <p className="aviso aviso-erro" role="alert">{erro} <button type="button" className="link" onClick={carregar}>Tentar de novo</button></p>}
      {aviso && <div className="toast" role="status">{aviso}</div>}
      {!dados && !erro && <p className="mudo">Carregando…</p>}

      {dados && (
        <div className="tabela-wrap">
          {dados.itens.length === 0 ? (
            <p className="mudo">{filtroAtivo ? 'Nenhum documento neste filtro.' : 'Nenhum documento ainda.'}</p>
          ) : (
            <ul className="lista-mkt">
              {dados.itens.map((d) => (
                <li key={d.id}>
                  <button type="button" className="mkt-item" onClick={() => setAberto(d.id)}>
                    <span className="mkt-titulo">{d.titulo}</span>
                    <span className="item-meta">
                      <span className="selo selo-doc">{nomeTipoDoc(d.tipo)}</span>
                      {d.visibilidade === 'restrito' && <span className="selo selo-restrito">Restrito</span>}
                      <span>{d.vigente ? `Vigente: ${d.vigente.nome}` : 'Sem versão vigente'}</span>
                      <span>Dono: {nomeDe(d.dono_id)}</span>
                      <span>Alterado em {instanteBr(d.alterado_em)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {aberto && (
        <DocPainel
          id={aberto === 'novo' ? null : aberto}
          eu={eu}
          nomeDe={nomeDe}
          onFechar={fechar}
          onSessaoPerdida={onSessaoPerdida}
          onMudou={(texto, fecha) => {
            setAviso(texto)
            if (fecha) setAberto(null)
            carregar()
          }}
        />
      )}
    </>
  )
}

type Form = { titulo: string; tipo: string; visibilidade: string }
const doDoc = (d: Documento): Form => ({ titulo: d.titulo, tipo: d.tipo, visibilidade: d.visibilidade })

type PainelProps = {
  id: string | null
  eu: Eu
  nomeDe: (id: string | null) => string
  onFechar: () => void
  onSessaoPerdida: () => void
  /** `fecha`: o documento novo foi criado e o painel fecha. */
  onMudou: (aviso: string, fecha: boolean) => void
}

export function DocPainel({ id, eu, nomeDe, onFechar, onSessaoPerdida, onMudou }: PainelProps) {
  const leitura = !podeEditar(eu)
  const [doc, setDoc] = useState<Documento | null>(null)
  const [cartoes, setCartoes] = useState<{ itens: CartaoQueCita[]; incompleto: boolean } | null>(null)
  const [carga, setCarga] = useState<string | null>(id ? 'Carregando…' : null)
  const [form, setForm] = useState<Form>({ titulo: '', tipo: 'contrato', visibilidade: 'equipe' })
  const [versaoNova, setVersaoNova] = useState({ nome: '', url: '', vigente: true })
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<{ msg: string; campo?: string } | null>(null)
  const [conflito, setConflito] = useState<Documento | null>(null)
  const chave = useRef(novaChave())
  const titulo = useRef<HTMLInputElement>(null)

  const usar = (d: Documento) => {
    setDoc(d)
    setForm(doDoc(d))
  }

  useEffect(() => {
    if (!id) return
    let vivo = true
    api
      .documento(id)
      .then((r) => {
        if (!vivo) return
        usar(r.documento)
        setCartoes({ itens: r.cartoes, incompleto: !!r.cartoes_incompleto })
        setCarga(null)
      })
      .catch((e) => {
        if (!vivo) return
        if (sessaoPerdida(e)) return onSessaoPerdida()
        setCarga(e instanceof ErroApi && e.status === 404 ? 'Documento não encontrado.' : 'Não foi possível abrir o documento. Feche e tente de novo.')
      })
    return () => {
      vivo = false
    }
  }, [id, onSessaoPerdida])

  useEffect(() => {
    titulo.current?.focus()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onFechar()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onFechar, carga])

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const mudou = !doc || (Object.keys(form) as (keyof Form)[]).some((k) => doDoc(doc)[k] !== form[k])
  const mudaQuemVe = !doc || podeMudarQuemVe(doc, eu)

  /** Toda gravação passa aqui: o 409 mostra a versão atual em vez de sobrescrever. */
  async function gravar(f: () => Promise<{ documento: Documento }>, texto: string, fecha: boolean): Promise<boolean> {
    setSalvando(true)
    setErro(null)
    try {
      const r = await f()
      usar(r.documento)
      onMudou(texto, fecha)
      return true
    } catch (err) {
      if (sessaoPerdida(err)) onSessaoPerdida()
      else if (err instanceof ErroApi && err.status === 409 && err.corpo.atual) setConflito(err.corpo.atual as Documento)
      else if (err instanceof ErroApi) {
        if (err.codigo === 'chave_em_uso') chave.current = novaChave()
        setErro({ msg: err.message, campo: typeof err.corpo.campo === 'string' ? err.corpo.campo : undefined })
      } else setErro({ msg: 'Não foi possível salvar. Tente de novo.' })
      return false
    } finally {
      setSalvando(false)
    }
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (!form.titulo.trim()) return setErro({ msg: 'Título é obrigatório.', campo: 'titulo' })
    if (!doc) {
      const falta = conferirVersao(versaoNova.nome, versaoNova.url)
      if (falta) return setErro({ msg: falta, campo: 'versao_inicial' })
      await gravar(
        () => api.criarDoc({ ...form, chave_criacao: chave.current, versao_inicial: { nome: versaoNova.nome, url: versaoNova.url } }),
        'Documento criado.',
        true,
      )
      return
    }
    const b = doDoc(doc)
    const dados: Record<string, unknown> = { versao: doc.versao }
    for (const k of Object.keys(b) as (keyof Form)[]) if (b[k] !== form[k]) dados[k] = form[k]
    await gravar(() => api.editarDoc(doc.id, dados), 'Documento salvo.', false)
  }

  async function acrescentarVersao() {
    if (!doc) return
    const falta = conferirVersao(versaoNova.nome, versaoNova.url)
    if (falta) return setErro({ msg: falta, campo: 'versao_nova' })
    const ok = await gravar(
      () => api.novaVersao(doc.id, { versao: doc.versao, nome: versaoNova.nome, url: versaoNova.url, vigente: versaoNova.vigente }),
      'Versão acrescentada.',
      false,
    )
    if (ok) setVersaoNova({ nome: '', url: '', vigente: true })
  }

  const tornarVigente = (vid: string) => doc && void gravar(() => api.editarDoc(doc.id, { versao: doc.versao, vigente_id: vid }), 'Versão vigente trocada.', false)

  const erroDe = (c: string) => (erro?.campo === c ? erro.msg : null)
  const camposVersao = (campo: string) => (
    <div className="duas">
      <label>
        Nome da versão *
        <input value={versaoNova.nome} maxLength={120} placeholder="Ex.: v2 assinada" onChange={(e) => setVersaoNova((v) => ({ ...v, nome: e.target.value }))} aria-invalid={!!erroDe(campo)} />
      </label>
      <label>
        Link *
        <input type="url" inputMode="url" value={versaoNova.url} placeholder="https://…" onChange={(e) => setVersaoNova((v) => ({ ...v, url: e.target.value }))} aria-invalid={!!erroDe(campo)} />
      </label>
      {erroDe(campo) && <span className="erro-campo" role="alert">{erroDe(campo)}</span>}
    </div>
  )

  return (
    <div className="veu" onMouseDown={(e) => e.target === e.currentTarget && onFechar()}>
      <aside className="painel" role="dialog" aria-modal="true" aria-labelledby="doc-titulo">
        <header className="painel-topo">
          <h2 id="doc-titulo">{id ? 'Documento' : 'Novo documento'}</h2>
          <button type="button" className="botao fantasma" onClick={onFechar} aria-label="Fechar">✕</button>
        </header>
        {carga ? (
          <p className="mudo" role="status">{carga}</p>
        ) : (
          <>
            {conflito && (
              <div className="aviso aviso-erro" role="alert">
                <strong>Outra pessoa alterou este documento.</strong> Sua mudança não foi salva.
                <button type="button" className="botao" onClick={() => { usar(conflito); setConflito(null) }}>Carregar versão atual</button>
              </div>
            )}
            <form onSubmit={salvar} className="formulario" noValidate>
              {leitura && <div className="aviso" role="status">Seu papel na Central é de leitura: você vê o documento, mas não altera.</div>}
              <fieldset disabled={salvando || leitura}>
                <label>
                  Título *
                  <input ref={titulo} value={form.titulo} onChange={set('titulo')} maxLength={200} aria-invalid={!!erroDe('titulo')} />
                  {erroDe('titulo') && <span className="erro-campo">{erroDe('titulo')}</span>}
                </label>
                <div className="duas">
                  <label>
                    Tipo
                    <select value={form.tipo} onChange={set('tipo')}>
                      {TIPOS_DOC.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                    </select>
                  </label>
                  <label>
                    Quem vê
                    <select value={form.visibilidade} onChange={set('visibilidade')} disabled={!mudaQuemVe} aria-describedby="doc-quem-ve">
                      {VISIBILIDADES.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
                    </select>
                    <span id="doc-quem-ve" className="mudo">
                      {VISIBILIDADES.find((v) => v.id === form.visibilidade)?.texto}
                      {!mudaQuemVe && ' Só o dono ou um admin muda.'}
                    </span>
                  </label>
                </div>
                {!doc && camposVersao('versao_inicial')}
                {doc && <p className="mudo">Dono: {nomeDe(doc.dono_id)} · criado em {instanteBr(doc.criado_em)}</p>}
              </fieldset>
              {erro && !erro.campo && <p className="aviso aviso-erro" role="alert">{erro.msg}</p>}
              {!leitura && (
                <div className="acoes">
                  <button type="submit" className="botao primario" disabled={salvando || !mudou || !!conflito}>
                    {salvando ? 'Salvando…' : doc ? 'Salvar' : 'Criar documento'}
                  </button>
                </div>
              )}
            </form>

            {doc && (
              <section className="grupo" aria-labelledby="doc-versoes">
                <h3 id="doc-versoes">Versões ({doc.versoes?.length ?? doc.total_versoes})</h3>
                <ul className="doc-versoes">
                  {(doc.versoes ?? []).map((v) => {
                    const href = urlSegura(v.url)
                    const vigente = doc.vigente?.id === v.id
                    return (
                      <li key={v.id} className={vigente ? 'vigente' : ''}>
                        <span className="doc-versao-nome">{v.nome}{vigente && <span className="selo selo-vigente">Vigente</span>}</span>
                        <span className="item-meta">
                          <span>{nomeDe(v.autor_id)}</span>
                          {v.em && <span>{instanteBr(v.em)}</span>}
                        </span>
                        <span className="doc-versao-acoes">
                          {href && <a className="link-ref" href={href} target="_blank" rel="noopener noreferrer">Abrir ↗</a>}
                          {!leitura && !vigente && (
                            <button type="button" className="botao" disabled={salvando || !!conflito} onClick={() => tornarVigente(v.id)}>Tornar vigente</button>
                          )}
                        </span>
                      </li>
                    )
                  })}
                </ul>
                {!leitura && ((doc.versoes?.length ?? 0) >= VERSOES_MAX ? (
                  <p className="mudo">Este documento já tem {VERSOES_MAX} versões.</p>
                ) : (
                  <fieldset className="doc-nova-versao" disabled={salvando || !!conflito}>
                    <legend>Nova versão</legend>
                    {camposVersao('versao_nova')}
                    <label className="marcar">
                      <input type="checkbox" checked={versaoNova.vigente} onChange={(e) => setVersaoNova((v) => ({ ...v, vigente: e.target.checked }))} />
                      Virar a versão vigente
                    </label>
                    <button type="button" className="botao" onClick={() => void acrescentarVersao()}>Acrescentar versão</button>
                  </fieldset>
                ))}
              </section>
            )}

            {doc && cartoes && (
              <section className="grupo" aria-labelledby="doc-cartoes">
                <h3 id="doc-cartoes">Cartões que citam este documento</h3>
                {cartoes.itens.length === 0 ? (
                  <p className="vazio">Nenhum cartão cita este documento.</p>
                ) : (
                  <ul className="doc-cartoes">
                    {cartoes.itens.map((c) => (
                      <li key={c.id}>
                        {c.titulo}{' '}
                        <span className="mudo">· {STATUS.find((s) => s.id === c.status)?.nome ?? c.status}{c.arquivado ? ' · arquivado' : ''}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {cartoes.incompleto && <p className="aviso" role="status">A leitura dos cartões passou do limite; a lista pode estar incompleta.</p>}
              </section>
            )}
          </>
        )}
      </aside>
    </div>
  )
}
