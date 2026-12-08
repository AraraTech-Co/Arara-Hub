// Conta nova na plataforma só nasce em Membros (lib/api/membros.ts).
// A tela de Usuários do CRM não cria conta: ela edita quem já tem acesso e
// aponta o caminho de Membros. Desenho: docs/plataforma/2026-12-08-desenho-cadastro-na-plataforma.md
//
// Lê o código-fonte SEM comentários (o comentário que explica a mudança traz as
// mesmas palavras procuradas).
// Roda com: node conta-so-em-membros.test.js
const fs = require('node:fs')
const path = require('node:path')
const { ok: okBase, fim } = require('./_carregar.js')

const APP = path.resolve(__dirname, '../../app')
let casos = 0
function ok(nome, cond, detalhe) { casos++; okBase(nome, cond, detalhe) }

const semComentarios = (t) => t
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1')

function arquivos(dir) {
  const saida = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) saida.push(...arquivos(p))
    else if (/\.(ts|tsx|js|jsx)$/.test(e.name)) saida.push(p)
  }
  return saida
}

const todos = arquivos(APP)
ok('varredura: achou os arquivos do app', todos.length > 100, todos.length)

// Quem chama o cadastro da plataforma, fora dos comentários.
const chamam = todos
  .filter((f) => semComentarios(fs.readFileSync(f, 'utf8')).includes('/v1/auth/register'))
  .map((f) => path.relative(APP, f))
  .sort()
// lib/arara/client.ts é a tela "Criar conta" (autocadastro), que sai numa fatia própria.
ok('register só em Membros (e no autocadastro, que sai depois)',
  JSON.stringify(chamam) === JSON.stringify(['lib/api/membros.ts', 'lib/arara/client.ts']), JSON.stringify(chamam))

const tela = semComentarios(fs.readFileSync(path.join(APP, '_components/admin/crm-users-manager.tsx'), 'utf8'))
ok('Usuários do CRM: sem o botão de criar', !tela.includes('Novo usuário do CRM') && !tela.includes('NovoUsuarioDialog'))
ok('Usuários do CRM: sem chamada de criar', !/crmApi\.(criar|vincular)\b/.test(tela))

// O que fica na tela: listar, papel/ativo, acesso ao app e senha.
for (const chamada of ['crmApi.listar(', 'crmApi.acessos(', 'crmApi.editar(', 'crmApi.darAcesso(', 'crmApi.tirarAcesso(', 'crmApi.redefinirSenha(']) {
  ok(`Usuários do CRM: continua chamando ${chamada}`, tela.replace(/\s+/g, '').includes(chamada))
}
ok('Usuários do CRM: continua com a troca de senha', tela.includes('<SenhaDialog'))

ok('sentinela: total de casos', casos === 11, casos)
fim()
