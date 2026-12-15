import { useEffect, useMemo, useRef, useState } from 'react'
import { parecidos as acharParecidos } from './lib/quadro'
import { CAMPOS_PASSO, faltaEvidencia, semPasso } from './lib/fechamento'
import {
  abrir as abrirVinculo,
  acrescentar,
  alterar,
  doServidor,
  linhas,
  paraApi,
  remover,
  resumo as resumoVinculos,
  TIPOS_VINCULO,
  tornarPrincipal,
  urlSegura,
  VINCULOS_MAX,
} from './lib/vinculos'
import { type Documento, ehDocDaCentral, estadoDoDoc, faltaLer, idsDosVinculos, type Lidos, numerarVisiveis, registrarLidos } from './lib/documentos'
import { chave as chaveOrigem, codigoDiverge, codigoPadrao, consulta, type Pedido, pedidoDe, type RespostaOrigens, type Situacao, situacoes, textoSituacao } from './lib/origens'
import {
  api,
  type Cartao,
  ErroApi,
  type Evento,
  instanteBr,
  dataBr,
  MARCOS,
  type Membro,
  novaChave,
  ORIGENS,
  STATUS,
} from './lib/api'

type Form = {
  titulo: string
  descricao: string
  status: string
  responsavel_id: string
  /** Ids dos apoios, em ordem e separados por vírgula: compara como texto. */
  apoios_ids: string
  prazo: string
  origem_tipo: string
  origem_texto: string
  /** Vínculos em JSON, sempre na mesma ordem de campos: compara como texto. */
  vinculos: string
  decisao: string
  passo_texto: string
  passo_resp: string
  passo_data: string
  evidencia: string
  marco: string
}

const vazio: Form = {
  titulo: '',
  descricao: '',
  status: 'para_decidir',
  responsavel_id: '',
  apoios_ids: '',
  prazo: '',
  origem_tipo: '',
  origem_texto: '',
  vinculos: '[]',
  decisao: '',
  passo_texto: '',
  passo_resp: '',
  passo_data: '',
  evidencia: '',
  marco: '',
}

/** Consulta a origem. Falha (rede, rota ainda fora do ar) vira aviso na linha; nunca impede usar o cartão. */
async function lerOrigens(pedidos: Pedido[]): Promise<Record<string, Situacao>> {
  let r: RespostaOrigens | null = null
  try {
    r = await api.origens(consulta(pedidos))
  } catch (e) {
    if (e instanceof ErroApi && e.status === 404) r = { state: 'sem_configuracao', lido_em: '', itens: [] }
  }
  return situacoes(pedidos, r)
}

const listaApoios = (s: string) => (s ? s.split(',') : [])

/** O formulário guarda apoios e vínculos como texto; a API recebe as listas. */
function paraEnvio(k: keyof Form, v: string): unknown {
  if (k === 'vinculos') return paraApi(v)
  return k === 'apoios_ids' ? listaApoios(v) : v
}

function doCartao(c: Cartao): Form {
  return {
    titulo: c.titulo,
    descricao: c.descricao ?? '',
    status: c.status,
    responsavel_id: c.responsavel_id ?? '',
    apoios_ids: [...(c.apoios_ids || [])].sort().join(','),
    prazo: c.prazo ?? '',
    origem_tipo: c.origem_tipo ?? '',
    origem_texto: c.origem_texto ?? '',
    vinculos: doServidor(c.vinculos),
    decisao: c.decisao ?? '',
    passo_texto: c.proximo_passo?.texto ?? '',
    passo_resp: c.proximo_passo?.responsavel_id ?? '',
    passo_data: c.proximo_passo?.data ?? '',
    evidencia: c.evidencia ?? '',
    marco: c.marco ?? '',
  }
}

const NOMES_CAMPO: Record<string, string> = {
  titulo: 'Título',
  descricao: 'Descrição',
  status: 'Status',
  responsavel_id: 'Responsável',
  apoios_ids: 'Apoios',
  prazo: 'Prazo',
  origem_tipo: 'Origem',
  origem_texto: 'Detalhe da origem',
  referencia_url: 'Referência',
  vinculos: 'Vínculos',
  decisao: 'Decisão',
  proximo_passo: 'Próximo passo',
  evidencia: 'Evidência',
  marco: 'Marco',
  concluido_em: 'Concluído em',
  arquivado: 'Arquivado',
}

const TIPOS: Record<string, string> = {
  criado: 'criou o cartão',
  edicao: 'editou',
  status: 'mudou o status',
  apoios: 'mudou os apoios',
  proximo_passo: 'mudou o próximo passo',
  fechamento: 'registrou o fechamento',
  vinculo: 'mudou os vínculos',
  arquivado: 'arquivou',
  restaurado: 'restaurou',
}

type Props = {
  cartao: Cartao | null // null = novo
  membros: Membro[]
  nomeDe: (id: string | null) => string
  onFechar: () => void
  onSalvo: (c: Cartao, aviso?: string) => void
  /** Papel de leitura: mostra o cartão sem permitir alterar. */
  leitura?: boolean
  /** Aberto ao mover para Concluído sem evidência: já vem em Concluído, pedindo a evidência. */
  concluir?: boolean
}

export function CartaoPainel({ cartao, membros, nomeDe, onFechar, onSalvo, leitura, concluir }: Props) {
  const [form, setForm] = useState<Form>(() => {
    const f = cartao ? doCartao(cartao) : vazio
    return concluir ? { ...f, status: 'concluido' } : f
  })
  const evidenciaRef = useRef<HTMLTextAreaElement>(null)
  const [base, setBase] = useState<Cartao | null>(cartao)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<{ msg: string; campo?: string } | null>(null)
  const [conflito, setConflito] = useState<Cartao | null>(null)
  const [eventos, setEventos] = useState<Evento[] | null>(null)
  const chave = useRef(novaChave()) // reenviada se a criação for repetida
  const confirmado = useRef<string | null>(null) // título já avisado: o próximo envio cria
  const [parecidos, setParecidos] = useState<Cartao[] | null>(null)
  const titulo = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (concluir) evidenciaRef.current?.focus()
    else titulo.current?.focus()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onFechar()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onFechar])

  // O erro de um campo pode estar longe do botão Salvar: leva a tela até ele.
  useEffect(() => {
    if (erro?.campo) document.querySelector('.painel .erro-campo')?.scrollIntoView({ block: 'center' })
  }, [erro])

  useEffect(() => {
    if (!base) return
    let vivo = true
    api
      .eventos(base.id)
      .then((r) => vivo && setEventos(r.itens))
      .catch(() => vivo && setEventos([]))
    return () => {
      vivo = false
    }
  }, [base])

  // Situação na origem, lida ao abrir o cartão e a cada "Buscar". Fica só na tela.
  const [origens, setOrigens] = useState<Record<string, Situacao>>({})
  const [buscas, setBuscas] = useState<Record<string, string>>({})
  useEffect(() => {
    const pedidos = linhas(doServidor(base?.vinculos)).flatMap((v) => pedidoDe(v) ?? [])
    if (!pedidos.length) return
    let vivo = true
    void lerOrigens(pedidos).then((s) => vivo && setOrigens((o) => ({ ...o, ...s })))
    return () => {
      vivo = false
    }
  }, [base])

  async function buscarNaOrigem(i: number, cru: string) {
    const codigo = codigoPadrao(cru)
    if (!codigo) return
    setBuscas((b) => ({ ...b, [codigo]: 'Buscando…' }))
    const s = (await lerOrigens([{ codigo }]))[`codigo:${codigo}`]
    if (!('item' in s) || !s.item.url) {
      setBuscas((b) => ({ ...b, [codigo]: `${'aviso' in s ? s.aviso : 'Sem link na origem.'} Você pode colar o link e salvar mesmo assim.` }))
      return
    }
    const { tipo, url, id } = s.item
    setBuscas(({ [codigo]: _, ...resto }) => resto)
    setOrigens((o) => ({ ...o, [`codigo:${codigo}`]: s, [`id:${id}`]: s }))
    // Só preenche se a linha ainda é a mesma: a pessoa pode ter mudado enquanto buscava.
    mudarVinculos((t) => (linhas(t)[i]?.codigo === cru ? alterar(t, i, { tipo: tipo ?? undefined, codigo: s.item.codigo ?? codigo, url }) : t))
  }

  const mudou = useMemo(() => {
    if (!base) return true
    const b = doCartao(base)
    return (Object.keys(b) as (keyof Form)[]).some((k) => b[k] !== form[k])
  }, [base, form])

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }))
  // Quem vira responsável sai dos apoios.
  const setResponsavel = (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, responsavel_id: e.target.value, apoios_ids: listaApoios(f.apoios_ids).filter((x) => x !== e.target.value).join(',') }))
  const alternarApoio = (id: string, marcado: boolean) =>
    setForm((f) => {
      const l = listaApoios(f.apoios_ids).filter((x) => x !== id)
      if (marcado) l.push(id)
      return { ...f, apoios_ids: l.sort().join(',') }
    })
  const apoiosEscolhidos = listaApoios(form.apoios_ids)
  const mudarVinculos = (f: (t: string) => string) => setForm((x) => ({ ...x, vinculos: f(x.vinculos) }))
  const listaVinculos = linhas(form.vinculos)
  // Documentos da Central citados: lidos pela rota que confere quem vê. Sem acesso, a linha some da tela.
  const [docs, setDocs] = useState<Lidos>({})
  const [docsFalhou, setDocsFalhou] = useState(false)
  const [escolhendo, setEscolhendo] = useState<number | null>(null)
  const idsDocs = idsDosVinculos(listaVinculos).join(',')
  useEffect(() => {
    const pedir = faltaLer(idsDocs ? idsDocs.split(',') : [], docs)
    if (!pedir.length) return
    let vivo = true
    api
      .documentosPorIds(pedir)
      .then((r) => vivo && setDocs((d) => registrarLidos(d, pedir, r.itens)))
      .catch(() => vivo && setDocsFalhou(true))
    return () => {
      vivo = false
    }
  }, [idsDocs, docs])
  // Número de cada linha contando só as visíveis: um buraco na contagem revelaria o vínculo oculto.
  const numeros = numerarVisiveis(listaVinculos.map((v) => ehDocDaCentral(v) && 'oculto' in estadoDoDoc(v.codigo.trim(), docs, docsFalhou)))
  const escolherDoc = (i: number, d: Documento) => {
    setDocs((x) => ({ ...x, [d.id]: d }))
    mudarVinculos((t) => alterar(t, i, { codigo: d.id, url: '' }))
    setEscolhendo(null)
  }
  // Link único de antes dos vínculos: aparece só para leitura, sem converter.
  const refAntiga = urlSegura(base?.referencia_url)
  // Membros da Central, mais quem já é apoio e não está mais na lista (continua marcado e pode sair).
  const candidatosApoio = [
    ...membros.filter((m) => m.id !== form.responsavel_id).map((m) => ({ id: m.id, nome: m.name || m.id })),
    ...apoiosEscolhidos.filter((id) => !membros.some((m) => m.id === id)).map((id) => ({ id, nome: nomeDe(id) })),
  ]

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    if (!form.titulo.trim()) {
      setErro({ msg: 'Título é obrigatório.', campo: 'titulo' })
      return
    }
    if (faltaEvidencia(form, base)) {
      setErro({ msg: 'Para concluir, registre a evidência do que foi entregue.', campo: 'evidencia' })
      evidenciaRef.current?.focus()
      return
    }
    if (!form.passo_texto.trim() && (form.passo_resp || form.passo_data)) {
      setErro({ msg: 'Descreva o próximo passo.', campo: 'proximo_passo' })
      return
    }
    setSalvando(true)
    setErro(null)
    try {
      if (!base && confirmado.current !== form.titulo.trim()) {
        // Antes de criar, procura cartão aberto com título parecido. Falha na busca não impede criar.
        let achados: Cartao[] = []
        try {
          achados = acharParecidos(form.titulo, (await api.cartoes({})).itens)
        } catch {
          achados = []
        }
        if (achados.length) {
          setParecidos(achados)
          confirmado.current = form.titulo.trim()
          return
        }
      }
      if (!base) {
        const r = await api.criar(semPasso({ ...form, apoios_ids: listaApoios(form.apoios_ids), vinculos: paraApi(form.vinculos), chave_criacao: chave.current }, form, !!form.passo_texto.trim()))
        onSalvo(r.cartao, r.historico_incompleto ? 'Cartão salvo, mas o histórico não foi registrado.' : undefined)
      } else {
        const b = doCartao(base)
        const dados: Record<string, unknown> = { versao: base.versao }
        for (const k of Object.keys(b) as (keyof Form)[]) if (b[k] !== form[k]) dados[k] = paraEnvio(k, form[k])
        semPasso(dados, form, CAMPOS_PASSO.some((k) => b[k] !== form[k]))
        const r = await api.editar(base.id, dados)
        onSalvo(r.cartao, r.historico_incompleto ? 'Cartão salvo, mas o histórico não foi registrado.' : undefined)
      }
    } catch (err) {
      if (err instanceof ErroApi && err.status === 409 && err.corpo.atual) {
        setConflito(err.corpo.atual as Cartao)
      } else if (err instanceof ErroApi) {
        if (err.codigo === 'chave_em_uso') chave.current = novaChave()
        setErro({ msg: err.message, campo: typeof err.corpo.campo === 'string' ? err.corpo.campo : undefined })
      } else {
        setErro({ msg: 'Não foi possível salvar. Tente de novo.' })
      }
    } finally {
      setSalvando(false)
    }
  }

  function carregarAtual() {
    if (!conflito) return
    setBase(conflito)
    setForm(doCartao(conflito))
    setConflito(null)
  }

  async function alternarArquivo() {
    if (!base) return
    setSalvando(true)
    setErro(null)
    try {
      const r = base.arquivado ? await api.restaurar(base.id) : await api.arquivar(base.id)
      onSalvo(r.cartao)
    } catch (err) {
      setErro({ msg: err instanceof ErroApi ? err.message : 'Não foi possível concluir.' })
    } finally {
      setSalvando(false)
    }
  }

  const somenteLeitura = !!base?.arquivado || !!leitura
  const erroDe = (c: string) => (erro?.campo === c ? erro.msg : null)

  function valorLegivel(k: string, v: unknown): string {
    if (v === null || v === undefined || v === '') return '—'
    if (k === 'status') return STATUS.find((s) => s.id === v)?.nome ?? String(v)
    if (k === 'responsavel_id') return nomeDe(String(v))
    if (k === 'apoios_ids') return Array.isArray(v) && v.length ? v.map((id) => nomeDe(String(id))).join(', ') : '—'
    if (k === 'vinculos') return resumoVinculos(v)
    if (k === 'prazo') return dataBr(String(v))
    if (k === 'marco') return MARCOS.find((m) => m.id === v)?.nome ?? String(v)
    if (k === 'proximo_passo' && typeof v === 'object') {
      const p = v as { texto?: string; responsavel_id?: string | null; data?: string | null }
      return [p.texto, p.responsavel_id ? nomeDe(p.responsavel_id) : null, p.data ? dataBr(p.data) : null].filter(Boolean).join(' · ')
    }
    if (k === 'origem_tipo') return ORIGENS.find((o) => o.id === v)?.nome ?? String(v)
    if (k === 'concluido_em') return instanteBr(String(v))
    if (k === 'arquivado') return v ? 'sim' : 'não'
    const s = String(v)
    return s.length > 80 ? s.slice(0, 80) + '…' : s
  }

  return (
    <div className="veu" onMouseDown={(e) => e.target === e.currentTarget && onFechar()}>
      <aside className="painel" role="dialog" aria-modal="true" aria-labelledby="painel-titulo">
        <header className="painel-topo">
          <h2 id="painel-titulo">{base ? 'Cartão' : 'Novo cartão'}</h2>
          <button type="button" className="botao fantasma" onClick={onFechar} aria-label="Fechar">
            ✕
          </button>
        </header>

        {conflito && (
          <div className="aviso aviso-erro" role="alert">
            <strong>Outra pessoa alterou este cartão.</strong> Sua edição não foi salva.
            <button type="button" className="botao" onClick={carregarAtual}>
              Carregar versão atual
            </button>
          </div>
        )}
        {somenteLeitura && (
          <div className="aviso" role="status">
            {leitura ? 'Seu papel na Central é de leitura: você vê o cartão, mas não altera.' : 'Cartão arquivado. Restaure para editar.'}
          </div>
        )}
        {concluir && !somenteLeitura && (
          <div className="aviso" role="status">Para mover para Concluído, registre a evidência do que foi entregue e salve.</div>
        )}
        {base?.legado_a_revisar && (
          <div className="aviso" role="status">
            <strong>Legado a revisar:</strong> concluído antes da regra de evidência. Registre a evidência quando puder.
          </div>
        )}

        <form onSubmit={salvar} className="formulario" noValidate>
          <fieldset disabled={somenteLeitura || salvando}>
            <label>
              Título *
              <input ref={titulo} value={form.titulo} onChange={set('titulo')} maxLength={200} required
                aria-invalid={!!erroDe('titulo')} />
              {erroDe('titulo') && <span className="erro-campo">{erroDe('titulo')}</span>}
            </label>
            <div className="duas">
              <label>
                Status
                <select value={form.status} onChange={set('status')}>
                  {STATUS.map((s) => (
                    <option key={s.id} value={s.id}>{s.nome}</option>
                  ))}
                </select>
              </label>
              <label>
                Responsável
                <select value={form.responsavel_id} onChange={setResponsavel} aria-invalid={!!erroDe('responsavel_id')}>
                  <option value="">Sem responsável</option>
                  {membros.map((m) => (
                    <option key={m.id} value={m.id}>{m.name || m.id}</option>
                  ))}
                  {form.responsavel_id && !membros.some((m) => m.id === form.responsavel_id) && (
                    <option value={form.responsavel_id}>{nomeDe(form.responsavel_id)}</option>
                  )}
                </select>
                {erroDe('responsavel_id') && <span className="erro-campo">{erroDe('responsavel_id')}</span>}
              </label>
            </div>
            <fieldset className="apoios" aria-invalid={!!erroDe('apoios_ids')}>
              <legend>Apoios <small>(até 10; ser apoio não dá acesso à Central)</small></legend>
              {candidatosApoio.length === 0 && <p className="vazio">Ninguém além do responsável.</p>}
              {candidatosApoio.map((p) => {
                const marcado = apoiosEscolhidos.includes(p.id)
                return (
                  <label key={p.id} className="apoio">
                    <input type="checkbox" checked={marcado} disabled={!marcado && apoiosEscolhidos.length >= 10}
                      onChange={(e) => alternarApoio(p.id, e.target.checked)} />
                    {p.nome}
                  </label>
                )
              })}
              {erroDe('apoios_ids') && <span className="erro-campo">{erroDe('apoios_ids')}</span>}
            </fieldset>
            <div className="duas">
              <label>
                Prazo
                <input type="date" value={form.prazo} onChange={set('prazo')} aria-invalid={!!erroDe('prazo')} />
                {erroDe('prazo') && <span className="erro-campo">{erroDe('prazo')}</span>}
              </label>
              <label>
                Origem
                <select value={form.origem_tipo} onChange={set('origem_tipo')}>
                  <option value="">—</option>
                  {ORIGENS.map((o) => (
                    <option key={o.id} value={o.id}>{o.nome}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Detalhe da origem
              <input value={form.origem_texto} onChange={set('origem_texto')} maxLength={200} placeholder="Ex.: reunião de 18/11" />
            </label>
            <label>
              Descrição
              <textarea value={form.descricao} onChange={set('descricao')} rows={4} maxLength={5000} />
              {erroDe('descricao') && <span className="erro-campo">{erroDe('descricao')}</span>}
            </label>
            <fieldset className="grupo" aria-invalid={!!erroDe('vinculos')}>
              <legend>Vínculos</legend>
              {!numeros.some(Boolean) && !refAntiga && <p className="vazio">Nenhum vínculo.</p>}
              {listaVinculos.map((v, i) => {
                const n = numeros[i]
                const daCentral = ehDocDaCentral(v)
                const estadoDoc = daCentral ? estadoDoDoc(v.codigo.trim(), docs, docsFalhou) : null
                // Documento restrito de outra pessoa: não aparece, e o cartão o mantém ao salvar.
                if (estadoDoc && 'oculto' in estadoDoc) return null
                const docVigente = estadoDoc && 'doc' in estadoDoc ? urlSegura(estadoDoc.doc.vigente?.url) : null
                const pedido = pedidoDe(v)
                const situacao = pedido ? origens[chaveOrigem(pedido)] : undefined
                const codigo = v.tipo === 'tck' || v.tipo === 'dev' ? codigoPadrao(v.codigo) : null
                const busca = codigo ? buscas[codigo] : undefined
                const diverge = codigoDiverge(v, situacao)
                // Sem link salvo, abre o endereço que a origem acabou de informar.
                const destino = abrirVinculo({ ...v, url: v.url.trim() || (situacao && 'item' in situacao && situacao.item.url) || '' })
                return (
                  <div key={i} className="vinculo">
                    <select value={v.tipo} aria-label={`Tipo do vínculo ${n}`}
                      onChange={(e) => mudarVinculos((t) => alterar(t, i, { tipo: e.target.value }))}>
                      {TIPOS_VINCULO.map((t) => (
                        <option key={t.id} value={t.id}>{t.nome}</option>
                      ))}
                    </select>
                    {estadoDoc ? (
                      <p className="vinculo-doc" aria-label={`Documento do vínculo ${n}`}>
                        {'doc' in estadoDoc ? (
                          <>
                            <strong>{estadoDoc.doc.titulo}</strong>
                            <span className="mudo"> · {estadoDoc.doc.vigente ? `vigente: ${estadoDoc.doc.vigente.nome}` : 'sem versão vigente'}</span>
                          </>
                        ) : (
                          <span className="mudo">{estadoDoc.aviso}</span>
                        )}
                      </p>
                    ) : (
                      <>
                        <input value={v.codigo} maxLength={60} aria-label={`Código do vínculo ${n}`}
                          placeholder={v.tipo === 'dev' ? 'DEV-00194 *' : v.tipo === 'tck' ? 'TCK001002' : 'Código'}
                          onChange={(e) => mudarVinculos((t) => alterar(t, i, { codigo: e.target.value }))} />
                        <input className="vinculo-url" type="url" inputMode="url" value={v.url} aria-label={`Link do vínculo ${n}`}
                          placeholder={v.tipo === 'dev' ? 'https://… (opcional)' : v.tipo === 'documento' ? 'https://… ou escolha da Central' : 'https://… *'}
                          onChange={(e) => mudarVinculos((t) => alterar(t, i, { url: e.target.value }))} />
                      </>
                    )}
                    {(busca || diverge || situacao) && (
                      <p className="vinculo-situacao" role="status">
                        {busca ?? diverge ?? (situacao && 'item' in situacao ? textoSituacao(situacao) : situacao?.aviso)}
                      </p>
                    )}
                    <div className="vinculo-acoes">
                      {!somenteLeitura && (v.tipo === 'tck' || v.tipo === 'dev') && (
                        <button type="button" className="botao" disabled={!codigo || busca === 'Buscando…'} aria-label={`Buscar o código do vínculo ${n} na origem`}
                          onClick={() => void buscarNaOrigem(i, v.codigo)}>
                          Buscar
                        </button>
                      )}
                      {!somenteLeitura && v.tipo === 'documento' && (
                        <button type="button" className="botao" aria-label={`Escolher documento da Central para o vínculo ${n}`}
                          aria-expanded={escolhendo === i} onClick={() => setEscolhendo(escolhendo === i ? null : i)}>
                          {daCentral ? 'Trocar documento' : 'Escolher da Central'}
                        </button>
                      )}
                      <label className="vinculo-principal">
                        <input type="radio" name="vinculo-principal" checked={v.principal}
                          onChange={() => mudarVinculos((t) => tornarPrincipal(t, i))} />
                        Principal
                      </label>
                      {destino && (
                        <a className="link-ref" href={destino.href} target="_blank" rel="noopener noreferrer">{destino.texto} ↗</a>
                      )}
                      {docVigente && (
                        <a className="link-ref" href={docVigente} target="_blank" rel="noopener noreferrer">Abrir versão vigente ↗</a>
                      )}
                      {!somenteLeitura && (
                        <button type="button" className="botao fantasma" aria-label={`Remover o vínculo ${n}`}
                          onClick={() => mudarVinculos((t) => remover(t, i))}>
                          Remover
                        </button>
                      )}
                    </div>
                    {escolhendo === i && !somenteLeitura && (
                      <EscolherDocumento n={n} onEscolher={(d) => escolherDoc(i, d)} onFechar={() => setEscolhendo(null)} />
                    )}
                  </div>
                )
              })}
              {refAntiga && (
                <p className="vinculo-antigo">
                  Externo (referência antiga):{' '}
                  <a className="link-ref" href={refAntiga} target="_blank" rel="noopener noreferrer">Abrir origem ↗</a>
                </p>
              )}
              {erroDe('vinculos') && <span className="erro-campo" role="alert">{erroDe('vinculos')}</span>}
              {!somenteLeitura && (
                <button type="button" className="botao" disabled={listaVinculos.length >= VINCULOS_MAX}
                  onClick={() => mudarVinculos(acrescentar)}>
                  Adicionar vínculo
                </button>
              )}
            </fieldset>
            <label>
              Decisão tomada
              <textarea value={form.decisao} onChange={set('decisao')} rows={3} maxLength={5000}
                placeholder={form.status === 'concluido' ? 'Se houve decisão, registre aqui (opcional).' : ''} />
            </label>
            <fieldset className="grupo" aria-invalid={!!erroDe('proximo_passo')}>
              <legend>Próximo passo</legend>
              <label>
                O que fazer
                <input value={form.passo_texto} onChange={set('passo_texto')} maxLength={280} placeholder="Ex.: enviar proposta revisada" />
              </label>
              <div className="duas">
                <label>
                  Quem faz
                  <select value={form.passo_resp} onChange={set('passo_resp')}>
                    <option value="">—</option>
                    {membros.map((m) => (
                      <option key={m.id} value={m.id}>{m.name || m.id}</option>
                    ))}
                    {form.passo_resp && !membros.some((m) => m.id === form.passo_resp) && (
                      <option value={form.passo_resp}>{nomeDe(form.passo_resp)}</option>
                    )}
                  </select>
                </label>
                <label>
                  Até
                  <input type="date" value={form.passo_data} onChange={set('passo_data')} />
                </label>
              </div>
              {erroDe('proximo_passo') && <span className="erro-campo">{erroDe('proximo_passo')}</span>}
            </fieldset>
            <label>
              Evidência{form.status === 'concluido' ? ' *' : ''}
              <textarea ref={evidenciaRef} value={form.evidencia} onChange={set('evidencia')} rows={3} maxLength={2000}
                aria-invalid={!!erroDe('evidencia')} aria-required={form.status === 'concluido'}
                placeholder="O que foi entregue e como conferir (link, número do TCK, aceite do cliente…)" />
              {erroDe('evidencia') && <span className="erro-campo">{erroDe('evidencia')}</span>}
            </label>
            <label>
              Marco
              <select value={form.marco} onChange={set('marco')} aria-invalid={!!erroDe('marco')}>
                <option value="">—</option>
                {MARCOS.map((m) => (
                  <option key={m.id} value={m.id}>{m.nome}</option>
                ))}
              </select>
              {erroDe('marco') && <span className="erro-campo">{erroDe('marco')}</span>}
            </label>
          </fieldset>

          {erro && !erro.campo && <p className="aviso aviso-erro" role="alert">{erro.msg}</p>}
          {!base && parecidos && confirmado.current === form.titulo.trim() && (
            <div className="aviso" role="alert">
              <p>Já existe cartão com título parecido. Confira antes de criar outro:</p>
              <ul>
                {parecidos.map((c) => (
                  <li key={c.id}>“{c.titulo}” · {STATUS.find((s) => s.id === c.status)?.nome ?? c.status}</li>
                ))}
              </ul>
              <p>Se for outro assunto, clique em “Criar mesmo assim”.</p>
            </div>
          )}

          <div className="acoes">
            {base && !leitura && (
              <button type="button" className="botao fantasma" onClick={alternarArquivo} disabled={salvando}>
                {base.arquivado ? 'Restaurar' : 'Arquivar'}
              </button>
            )}
            {!somenteLeitura && (
              <button type="submit" className="botao primario" disabled={salvando || !mudou || !!conflito}>
                {salvando ? 'Salvando…' : base ? 'Salvar' : parecidos && confirmado.current === form.titulo.trim() ? 'Criar mesmo assim' : 'Criar cartão'}
              </button>
            )}
          </div>
        </form>

        {base && (
          <section className="historico" aria-label="Histórico">
            <h3>Histórico</h3>
            {eventos === null && <p className="mudo">Carregando…</p>}
            {eventos?.length === 0 && <p className="mudo">Sem registros.</p>}
            <ol>
              {eventos?.map((ev) => (
                <li key={ev.id}>
                  <div>
                    <strong>{nomeDe(ev.autor_id)}</strong> {TIPOS[ev.tipo] ?? ev.tipo}
                    <time className="mudo"> · {instanteBr(ev.em)}</time>
                  </div>
                  {ev.tipo !== 'criado' && ev.depois && (
                    <ul className="mudancas">
                      {Object.keys(ev.depois).map((k) => (
                        <li key={k}>
                          {NOMES_CAMPO[k] ?? k}: {valorLegivel(k, ev.antes?.[k])} → {valorLegivel(k, ev.depois?.[k])}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}
      </aside>
    </div>
  )
}

/** Busca de documentos da Central para o vínculo: só aparece o que a pessoa vê (o servidor filtra). */
function EscolherDocumento({ n, onEscolher, onFechar }: { n: number; onEscolher: (d: Documento) => void; onFechar: () => void }) {
  const [busca, setBusca] = useState('')
  const [achados, setAchados] = useState<{ itens: Documento[]; total: number } | 'falhou' | null>(null)
  const campo = useRef<HTMLInputElement>(null)
  useEffect(() => campo.current?.focus(), [])
  useEffect(() => {
    let vivo = true
    const t = setTimeout(() => {
      api
        .buscarDocumentos(busca)
        .then((r) => vivo && setAchados(r))
        .catch(() => vivo && setAchados('falhou'))
    }, 250)
    return () => {
      vivo = false
      clearTimeout(t)
    }
  }, [busca])
  return (
    <div className="escolher-doc" role="group" aria-label={`Escolher documento para o vínculo ${n}`}>
      <input ref={campo} type="search" value={busca} maxLength={200} placeholder="Buscar no título" aria-label="Buscar documento no título"
        onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onFechar())} />
      {achados === null && <p className="mudo">Buscando…</p>}
      {achados === 'falhou' && <p className="aviso aviso-erro" role="alert">Não foi possível buscar os documentos.</p>}
      {achados && achados !== 'falhou' && (achados.itens.length === 0 ? (
        <p className="vazio">Nenhum documento encontrado.</p>
      ) : (
        <ul>
          {achados.itens.slice(0, 10).map((d) => (
            <li key={d.id}>
              <button type="button" className="link" onClick={() => onEscolher(d)}>{d.titulo}</button>
              <span className="mudo"> · {d.vigente?.nome ?? 'sem versão vigente'}</span>
            </li>
          ))}
          {achados.total > 10 && <li className="mudo">Mostrando 10 de {achados.total}. Refine a busca.</li>}
        </ul>
      ))}
      <button type="button" className="botao fantasma" onClick={onFechar}>Cancelar</button>
    </div>
  )
}
