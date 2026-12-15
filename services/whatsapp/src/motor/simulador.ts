/**
 * O simulador do editor de fluxo (490k): caminha o grafo como o motor
 * caminharia, sem enviar nem gravar nada, e devolve os passos e o desfecho.
 *
 * Tradução literal do handler, inclusive onde ele diverge do motor: o horário
 * sem `atendimento` configurado é "fechado" (o motor usa o padrão), o card
 * de espera mostra o teto antigo (3 s por card, 6 s por mensagem) e os
 * validadores são os do objeto literal (regra com nome de propriedade
 * herdada, como `constructor`, faz o que o JavaScript faz lá).
 */
import { escolher, textoDoMenu } from './grafo.js'

type Obj = Record<string, any>

function emMin(hhmm: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = parseInt(m[1], 10)
  const mi = parseInt(m[2], 10)
  if (h > 24 || mi > 59) return null
  return h * 60 + mi
}

function relogioSim(fuso: string, quando: unknown, agoraMs: number): { data: string; dia: number; minutos: number } {
  let base = quando ? new Date(quando as string) : new Date(agoraMs)
  if (isNaN(base.getTime())) base = new Date(agoraMs)
  try {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(base)
    const p: Obj = {}
    for (let i = 0; i < partes.length; i++) p[partes[i].type] = partes[i].value
    const data = p.year + '-' + p.month + '-' + p.day
    return { data, dia: new Date(data + 'T00:00:00Z').getUTCDay(), minutos: (parseInt(p.hour, 10) % 24) * 60 + parseInt(p.minute, 10) }
  } catch {
    const d = new Date(base.getTime() - 3 * 3600 * 1000)
    const mm = String(d.getUTCMonth() + 1)
    const dd = String(d.getUTCDate())
    return {
      data: d.getUTCFullYear() + '-' + (mm.length < 2 ? '0' + mm : mm) + '-' + (dd.length < 2 ? '0' + dd : dd),
      dia: d.getUTCDay(), minutos: d.getUTCHours() * 60 + d.getUTCMinutes(),
    }
  }
}

// Espelho dos validadores do motor, como objeto literal (ver o cabeçalho).
const VALIDA_SIM: Obj = {
  qualquer(t: unknown) { return String(t || '').trim() || null },
  numero(t: unknown) { const s = String(t || '').replace(/[^0-9]/g, ''); return s || null },
  email(t: unknown) {
    const v = String(t || '').trim().toLowerCase()
    return /^[^@\s]+@[^@\s.]+\.[^@\s]{2,}$/.test(v) ? v : null
  },
  telefone(t: unknown) {
    const s = String(t || '').replace(/[^0-9]/g, '')
    if (s.length === 10 || s.length === 11) return '55' + s
    if (s.length === 12 || s.length === 13) return s
    return null
  },
  cnpj(t: unknown) {
    const s = String(t || '').replace(/[^0-9]/g, '')
    if (s.length !== 14) return null
    const calc = (base: string, pesos: number[]) => {
      let soma = 0
      for (let i = 0; i < pesos.length; i++) soma += parseInt(base[i], 10) * pesos[i]
      const r = soma % 11
      return r < 2 ? 0 : 11 - r
    }
    const d1 = calc(s, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
    const d2 = calc(s, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
    if (parseInt(s[12], 10) !== d1 || parseInt(s[13], 10) !== d2) return null
    return s
  },
}
function validarSim(no: Obj, texto: unknown): any {
  const regra = String((no.data && no.data.validacao) || 'qualquer')
  const fn = VALIDA_SIM[regra] || VALIDA_SIM.qualquer
  return fn(texto)
}

const PADRAO_HANDOFF = 'Nossa equipe já foi avisada e entra em contato em instantes.'

export type EntradaSimulacao = {
  grafo: Obj
  mensagens: unknown[]
  estadoInicial: Obj
  agora: unknown
  horario: Obj | null
  prazoPainel: number
  agoraMs: number
}

export function simular(e: EntradaSimulacao): Obj {
  const { grafo, mensagens, estadoInicial, agora, horario } = e
  const _prazoPainel = e.prazoPainel
  const fuso = String((horario && (horario.fuso || horario.timezone)) || 'America/Sao_Paulo')
  function estaAberto(): boolean {
    const rel = relogioSim(fuso, agora, e.agoraMs)
    const tabela = (horario && horario.atendimento) || {}
    const exc = (horario && horario.excecoes) || {}
    const faixas = Object.prototype.hasOwnProperty.call(exc, rel.data) ? exc[rel.data] || [] : tabela[String(rel.dia)] || []
    for (let i = 0; i < faixas.length; i++) {
      const ini = emMin(faixas[i][0])
      const fim = emMin(faixas[i][1])
      if (ini === null || fim === null || fim <= ini) continue
      if (rel.minutos >= ini && rel.minutos < fim) return true
    }
    return false
  }

  const porId: Obj = {}
  for (let n = 0; n < grafo.nodes.length; n++) porId[grafo.nodes[n].id] = grafo.nodes[n]
  const saidas: Obj = {}
  for (let a = 0; a < (grafo.edges || []).length; a++) {
    const e2 = grafo.edges[a]
    saidas[e2.source + '|' + (e2.sourceHandle || 'next')] = e2.target
  }

  let menuNode: any = estadoInicial.menu_node || null
  let fase: any = estadoInicial.phase || 'novo'
  let naFila = !!estadoInicial.aguardando
  const nome = String(estadoInicial.nome || 'Cliente')
  const temChamado = !!estadoInicial.tem_chamado
  let avisouAusencia = estadoInicial.ausencia_avisada === true
  let tentativas = Number(estadoInicial.tentativas || 0)

  const passos: Obj[] = []
  let esperaSimulada = 0
  function dizer(texto: unknown, de?: string) {
    if (!texto) return
    passos.push({ de: de || 'robo', texto: String(texto) })
  }
  function comVariaveis(texto: unknown): any {
    if (!texto) return texto
    return String(texto)
      .replace(/\{\{\s*nome\s*\}\}/gi, nome)
      .replace(/\{\{\s*proxima_abertura\s*\}\}/gi, '(próxima abertura)')
  }

  function caminhar(idNo: any): string {
    for (let passo = 0; passo < 12; passo++) {
      const no = porId[idNo]
      if (!no) return 'fim: card inexistente'
      const tipo = no.type
      if (tipo === 'menu') {
        dizer(comVariaveis(textoDoMenu(no)))
        menuNode = no.id
        fase = 'triagem'
        return 'espera resposta'
      }
      if (tipo === 'content') {
        if (no.data && no.data.umaVezPorJanela) {
          if (avisouAusencia) return 'calado: já avisou nesta janela fechada'
          avisouAusencia = true
        }
        dizer(comVariaveis(no.data.text))
        const proximo = saidas[no.id + '|next']
        if (!proximo) { menuNode = null; return 'fim do fluxo' }
        idNo = proximo
        continue
      }
      if (tipo === 'condition') {
        const check = String((no.data && no.data.check) || 'businessHours')
        const resp = check === 'hasTicket' ? temChamado : estaAberto()
        passos.push({ de: 'sistema', texto: 'condição "' + check + '" = ' + (resp ? 'sim' : 'não') })
        idNo = saidas[no.id + '|' + (resp ? 'true' : 'false')]
        if (!idNo) return 'fim: a condição não tem saída ligada para ' + (resp ? 'sim' : 'não')
        continue
      }
      if (tipo === 'question') {
        dizer(comVariaveis(no.data.text))
        menuNode = no.id
        fase = 'triagem'
        tentativas = 0
        return 'espera resposta (' + String((no.data && no.data.validacao) || 'qualquer') + ')'
      }
      if (tipo === 'tag') {
        const ap = (no.data && no.data.tagsAplicar) || []
        const rm = (no.data && no.data.tagsRemover) || []
        const partes: string[] = []
        if (ap.length) partes.push('marca ' + ap.join(', '))
        if (rm.length) partes.push('desmarca ' + rm.join(', '))
        passos.push({ de: 'sistema', texto: partes.length ? 'etiqueta: ' + partes.join(' · ') : 'card de etiqueta sem nenhuma etiqueta escolhida' })
        idNo = saidas[no.id + '|next']
        if (!idNo) return 'fim do fluxo'
        continue
      }
      if (tipo === 'delay') {
        const ped = Number((no.data && no.data.seconds) || 0)
        const cabe = Math.max(0, Math.min(ped, 3, 6 - esperaSimulada))
        esperaSimulada += cabe
        passos.push({
          de: 'sistema',
          texto: cabe >= ped ? 'espera ' + cabe + 's' : 'espera ' + cabe + 's (pediu ' + ped + 's; o teto é 3s por card e 6s por mensagem)',
        })
        idNo = saidas[no.id + '|next']
        if (!idNo) return 'fim do fluxo'
        continue
      }
      if (tipo !== 'handoff') {
        passos.push({ de: 'sistema', texto: 'card "' + tipo + '" não é executado (saiu do editor na entrega 6): o motor entrega a uma pessoa' })
      }
      dizer(comVariaveis((no.data && no.data.text) || PADRAO_HANDOFF))
      menuNode = null
      fase = 'novo'
      naFila = true
      const apos = _prazoPainel > 0 ? _prazoPainel : 0
      if (apos > 0) {
        passos.push({ de: 'sistema', texto: 'o plantão seria avisado após ' + apos + ' min sem ninguém assumir (nada é enviado na simulação)' })
        return 'entregue a uma pessoa; plantão seria avisado após ' + apos + ' min'
      }
      passos.push({ de: 'sistema', texto: 'o plantão seria avisado na hora, se a conversa ficasse sem dono dentro da janela (nada é enviado na simulação)' })
      return 'entregue a uma pessoa; plantão seria avisado na hora'
    }
    return 'fim: 12 passos sem parar (possível laço no desenho)'
  }

  let desfecho: any = null
  if (!mensagens.length) desfecho = caminhar(grafo.root || grafo.nodes[0].id)
  for (let mi = 0; mi < mensagens.length; mi++) {
    const ev: any = mensagens[mi]
    if (ev && typeof ev === 'object' && ev.semResposta === true) {
      const no = menuNode ? porId[menuNode] : null
      if (!no) {
        passos.push({ de: 'sistema', texto: 'a conversa não está parada esperando resposta — nada a fazer' })
        continue
      }
      const pz = Math.round(Number((no.data && no.data.semRespostaMin) || 0))
      if (!(pz > 0) || !isFinite(pz)) {
        passos.push({ de: 'sistema', texto: 'o card "' + ((no.data && no.data.label) || no.id) + '" não tem prazo de espera: a conversa esperaria para sempre' })
        desfecho = 'esperaria para sempre (o card não tem prazo)'
        continue
      }
      const dest = saidas[no.id + '|timeout']
      if (!dest) {
        passos.push({ de: 'sistema', texto: 'passariam ' + pz + ' min, mas a saída "sem resposta" não está ligada: nada aconteceria' })
        desfecho = 'sem resposta em ' + pz + ' min: a saída não está ligada, nada aconteceria'
        continue
      }
      passos.push({ de: 'sistema', texto: pz + ' min sem resposta do cliente: o fluxo seguiria pela saída "sem resposta"' })
      menuNode = null
      tentativas = 0
      const destNo = porId[dest]
      const ondePara = caminhar(dest)
      desfecho = 'sem resposta em ' + pz + ' min: seguiria para "' +
        ((destNo && destNo.data && destNo.data.label) || dest) + '"' + (ondePara ? ' (' + ondePara + ')' : '')
      continue
    }
    const texto = String(mensagens[mi] == null ? '' : mensagens[mi])
    passos.push({ de: 'cliente', texto })
    if (naFila && !menuNode) {
      desfecho = 'na fila: o robô não responde (correção do loop de menu)'
      continue
    }
    const atual = menuNode ? porId[menuNode] : null
    if (!atual) { desfecho = caminhar(grafo.root || grafo.nodes[0].id); continue }
    if (atual.type === 'question') {
      const val = validarSim(atual, texto)
      if (val === null) {
        tentativas++
        let lim = Number((atual.data && atual.data.tentativas) || 2)
        if (lim < 1) lim = 1
        if (tentativas >= lim) {
          menuNode = null
          tentativas = 0
          const f = saidas[atual.id + '|fail']
          if (f) { desfecho = caminhar(f); continue }
          dizer(PADRAO_HANDOFF)
          naFila = true
          desfecho = 'desistiu depois de ' + lim + ' tentativa(s): foi para uma pessoa'
          continue
        }
        dizer(comVariaveis(String((atual.data && atual.data.erro) || 'Não consegui entender. Pode escrever de novo?')))
        desfecho = 'resposta não vale (tentativa ' + tentativas + ' de ' + lim + ')'
        continue
      }
      passos.push({ de: 'sistema', texto: 'resposta aceita, guardada como "' + val + '"' })
      menuNode = null
      tentativas = 0
      const n = saidas[atual.id + '|next']
      if (!n) {
        dizer(PADRAO_HANDOFF)
        naFila = true
        desfecho = 'respondeu certo, mas a saída não está ligada: foi para uma pessoa'
        continue
      }
      desfecho = caminhar(n)
      continue
    }
    const escolha = escolher(atual, texto)
    if (!escolha) {
      dizer('Não entendi. ' + textoDoMenu(atual))
      desfecho = 'não entendeu: repetiu o menu'
      continue
    }
    const destino = saidas[atual.id + '|opt:' + escolha.id]
    if (!destino) {
      dizer(PADRAO_HANDOFF)
      menuNode = null
      naFila = true
      desfecho = 'a opção "' + escolha.label + '" não tem destino ligado: vai para uma pessoa'
      continue
    }
    desfecho = caminhar(destino)
  }

  return {
    passos,
    desfecho,
    estado: { menu_node: menuNode, phase: fase, aguardando: naFila, ausencia_avisada: avisouAusencia, tentativas },
    nada_foi_enviado: true,
    nada_foi_gravado: true,
  }
}
