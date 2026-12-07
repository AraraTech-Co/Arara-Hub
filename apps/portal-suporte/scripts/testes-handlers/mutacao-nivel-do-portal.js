// Mutação de nivel-do-portal-tela.test.js. Rode numa CÓPIA do portal (altera e
// restaura os arquivos):  node mutacao-nivel-do-portal.js
// Cada mutante é uma lista de trocas [arquivo, de, para]; `de` tem de aparecer
// exatamente uma vez. O mutante só conta como morto se o teste rodar até o fim
// (total exato) e falhar numa asserção com nome.
// Sem mutante, de propósito: o menu lateral usar o hook é conferido por leitura
// do texto (o .tsx não carrega sem renderizador); o comportamento que ele
// recebe é o do hook, que está coberto.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const APP = path.resolve(__dirname, '../../app')
const NP = path.join(APP, 'lib/auth/nivel-do-portal.ts')
const H = path.join(APP, '_hooks/use-nivel-do-portal.ts')
const MV = path.join(APP, '_components/admin/menu-visivel.ts')
const MA = path.join(APP, '_hooks/use-meu-acesso.ts')
const TOTAL = 60

function roda() {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'nivel-do-portal-tela.test.js')], { encoding: 'utf8', timeout: 120000 })
  const m = r.stdout.match(/^total (\d+) · ok (\d+) · falhas (\d+)$/m)
  return {
    total: m ? Number(m[1]) : -1, ok: m ? Number(m[2]) : -1, falhas: m ? Number(m[3]) : -1,
    nome: (r.stdout.match(/^FALHA (?!erro de carga)(.+?)(  ->|$)/m) || [])[1],
  }
}

const M = [
  ['sem "support conta como developer"', [[NP, "  if (p === 'support') return 'developer'\n", '']]],
  ['o global passando por cima do Profile', [[H, '        if (peloProfile) setNivel(peloProfile)\n', '        if (peloProfile && !reserva) setNivel(peloProfile)\n']]],
  ["Profile 'user' deixando de rebaixar", [[NP, "p === 'developer' || p === 'user'", "p === 'developer'"]]],
  ['sem a reserva da sessão', [[H, '    if (reserva) setNivel(reserva)\n', '']]],
  ['leitura que falha zera o nível', [[H, '.catch(() => { /* mantém a reserva */ })', '.catch(() => { setNivel(null) })']]],
  ['reserva sem developer', [[NP, "  if (roles.includes('developer')) return 'developer'\n", '']]],
  ['menu sem o grant', [[MV, '  return byLevel || byGrant', '  return byLevel']]],
  ['item hidden aparece', [[MV, '  if (item.hidden) return false\n', '']]],
  ['grupo sempre visível', [[MV, '  return !grupo.minLevel || (!!role && verify(grupo.minLevel, { role }))', '  return true']]],
  ['sem a regra própria (pode)', [[MV, "  if (item.pode) return item.pode({ role: role || 'user', featureGrants: grants })\n", '']]],
  ['Profile só pelo id, sem o e-mail', [[H, '          linhas.find((p) => p.id === user?.id) ||\n          linhas.find(\n            (p) => String(p.email || \'\').toLowerCase() === String(user?.email || \'\').toLowerCase(),\n          )\n', '          linhas.find((p) => p.id === user?.id)\n']]],
  ['useMeuAcesso ignora o nível do hook', [[MA, '  const { nivel, grants, carregando } = useNivelDoPortal()\n', "  const { grants, carregando } = useNivelDoPortal()\n  const nivel = 'user' as SystemAccessLevel | null\n"]]],
]

const base = roda()
if (base.falhas !== 0 || base.total !== TOTAL) throw new Error('base ruim: ' + JSON.stringify(base))
let mortos = 0
const ruins = []
for (const [nome, trocas] of M) {
  const originais = new Map()
  let aplicou = true
  let r
  try {
    for (const [arq, de, para] of trocas) {
      if (!originais.has(arq)) originais.set(arq, fs.readFileSync(arq, 'utf8'))
      const s = fs.readFileSync(arq, 'utf8')
      if (s.split(de).length !== 2) { aplicou = false; ruins.push(`NÃO APLICOU (${nome})`); break }
      fs.writeFileSync(arq, s.replace(de, () => para))
    }
    if (aplicou) r = roda()
  } finally {
    for (const [arq, s] of originais) fs.writeFileSync(arq, s)
  }
  if (!aplicou) continue
  if (r.total === TOTAL && r.falhas > 0 && r.nome) { mortos++; console.log('morto |', nome, '|', r.falhas, 'falhas | ex.:', r.nome) }
  else ruins.push('VIVO: ' + nome + ' ' + JSON.stringify(r))
}
const fim = roda()
console.log(`base ${base.ok} · mutantes ${M.length} · mortos ${mortos} · base no fim: ${fim.falhas === 0 && fim.total === TOTAL ? 'verde' : 'RUIM'}`)
for (const x of ruins) console.log(x)
process.exit(ruins.length || fim.falhas ? 1 : 0)
