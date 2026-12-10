import { useCallback, useEffect, useState } from 'react'
import { type Acesso, api, ErroApi, type Eu, instanteBr, type Papel, PAPEIS } from './lib/api'

const nomePapel = (p: string) => PAPEIS.find((x) => x.id === p)?.nome ?? p

/** Quem tem acesso à Central e com que papel. Só admin vê esta aba; o servidor confere de novo. */
export function Acessos({ eu, onSessaoPerdida }: { eu: Eu; onSessaoPerdida: () => void }) {
  const [itens, setItens] = useState<Acesso[] | null>(null)
  const [incompleto, setIncompleto] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [mudando, setMudando] = useState<string | null>(null)

  const carregar = useCallback(() => {
    setErro(null)
    api
      .acessos()
      .then((r) => { setItens(r.itens); setIncompleto(!!r.incompleto) })
      .catch((e) => {
        if (e instanceof ErroApi && e.status === 401) return onSessaoPerdida()
        setErro(e instanceof Error ? e.message : 'Falha ao carregar.')
      })
  }, [onSessaoPerdida])
  useEffect(carregar, [carregar])

  async function mudar(p: Acesso, novo: Papel) {
    if (novo === p.papel) return
    const proprio = p.id === eu.id ? ' Você está mudando o seu próprio papel.' : ''
    if (!window.confirm(`Mudar o papel de ${p.name || 'esta pessoa'} de ${nomePapel(p.papel)} para ${nomePapel(novo)}?${proprio}`)) return
    setMudando(p.id)
    setErro(null)
    try {
      const r = await api.mudarPapel(p.id, novo, p.papel)
      setItens((l) => l && l.map((x) => (x.id === p.id ? r.pessoa : x)))
      setAviso(`${p.name || 'Pessoa'} agora é ${nomePapel(novo)}.`)
    } catch (e) {
      if (e instanceof ErroApi && e.status === 401) return onSessaoPerdida()
      setErro(e instanceof Error ? e.message : 'Não foi possível mudar o papel.')
      carregar()
    } finally {
      setMudando(null)
    }
  }

  return (
    <>
      <div className="cabeca">
        <div>
          <h1>Acessos</h1>
          <p className="mudo">
            Quem entra na Central e o que pode fazer. Ser responsável por um cartão não dá acesso nem papel.
            Quem entra só pelo Hub começa como Leitor.
          </p>
        </div>
      </div>
      <ul className="papeis-legenda">
        {PAPEIS.map((p) => <li key={p.id}><strong>{p.nome}:</strong> {p.texto}</li>)}
      </ul>
      {erro && <p className="aviso aviso-erro" role="alert">{erro}</p>}
      {incompleto && <p className="aviso aviso-erro">A lista pode estar incompleta.</p>}
      <div aria-live="polite" className="sr">{aviso}</div>
      {!itens && !erro && <p className="mudo">Carregando acessos…</p>}
      {itens && (
        <table className="acessos">
          <thead>
            <tr><th scope="col">Pessoa</th><th scope="col">Papel</th><th scope="col">Última mudança</th></tr>
          </thead>
          <tbody>
            {itens.map((p) => {
              const h = p.historico[0]
              return (
                <tr key={p.id}>
                  <td>
                    {p.name || '—'}
                    {p.id === eu.id && <span className="mudo"> (você)</span>}
                    {!p.tem_cadastro && <span className="mudo"> · entrou pelo Hub</span>}
                  </td>
                  <td>
                    <select value={p.papel} disabled={mudando === p.id} aria-label={`Papel de ${p.name}`}
                      onChange={(e) => void mudar(p, e.target.value as Papel)}>
                      {PAPEIS.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                    </select>
                  </td>
                  <td className="mudo">{h ? `${nomePapel(h.antes)} → ${nomePapel(h.depois)}, ${instanteBr(h.em)}` : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </>
  )
}
