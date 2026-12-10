#!/usr/bin/env python3
# Mutação do cadastro feito por admin do app (src/modules/auth/routes.ts).
#
# Cada mutante é aplicado UMA vez (âncora única) e tem de morrer no teste NOMEADO
# de cadastro-por-admin-do-app.test.mjs. O arquivo volta byte a byte (conferido).
# A base tem de estar verde, com o total exato de testes.
#
# Não mutado, de propósito: "role no corpo vira papel". A conta é criada com os
# campos escritos um a um (`roles: { create: [{ roleId: papelInicial.id }] }`) e
# o zod descarta chave desconhecida; não há linha que copie o corpo para mutar. O
# teste "role/roles no corpo do admin são ignorados" fica como guarda de regressão.
#
# Roda com: python3 scripts/testes/mutacao-cadastro-por-admin-do-app.py   (de packages/api,
#           numa cópia com node_modules)
import os, re, subprocess, sys

API = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..'))
ROTA = os.path.join(API, 'src/modules/auth/routes.ts')
TESTE = 'scripts/testes/cadastro-por-admin-do-app.test.mjs'
TOTAL = 17

MUTANTES = [
    ('credencial inválida cai no caminho sem credencial',
     "    const actor = comCredencial ? await requireActor(request, reply, app.prisma) : null\n    if (comCredencial && !actor) return\n",
     "    const actor = comCredencial ? (request.actor ?? null) : null\n",
     'JWT vencido: 401, sem criar e sem token na resposta'),
    ('admin sem appSlug segue',
     "      if (!appSlug) {", "      if (false) {",
     'admin sem appSlug: 400 sem criar'),
    ('app inexistente segue',
     "      if (!alvo) {", "      if (!alvo && false) {",
     'admin com app inexistente: 404 sem criar'),
    ('não confere quem administra',
     "      if (!(await podeAdministrarApp(actor, alvo, app.prisma))) {", "      if (false) {",
     'membro user: 403 sem criar'),
    ('chave de app administra',
     "      if (!(await podeAdministrarApp(actor, alvo, app.prisma))) {",
     "      if (!(actor.type === 'apiKey' || (await podeAdministrarApp(actor, alvo, app.prisma)))) {",
     'chave de app válida: 403 sem criar'),
    ('admin recebe os tokens da conta nova',
     "    if (actor) {\n      return reply.status(201)", "    if (false) {\n      return reply.status(201)",
     'admin global cria a conta: 201 só com o user, sem tokens da conta nova'),
    ('caminho sem credencial perde os tokens',
     "    if (actor) {\n      return reply.status(201)", "    if (true) {\n      return reply.status(201)",
     'contraste: sem credencial continua como hoje (201 com tokens)'),
]


def rodar():
    r = subprocess.run(['node', '--import', 'tsx', '--test', TESTE], cwd=API, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


rc, s = rodar()
if rc != 0 or not re.search(rf'^ℹ tests {TOTAL}$', s, re.M) or not re.search(r'^ℹ fail 0$', s, re.M):
    sys.exit('BASE VERMELHA')
print(f'base verde: {TOTAL} testes, 0 falhas\n')

mortos = 0
for nome, a, b, esperado in MUTANTES:
    original = open(ROTA, 'rb').read()
    try:
        t = original.decode('utf-8')
        assert t.count(a) == 1, f'{nome}: âncora aparece {t.count(a)} vezes'
        open(ROTA, 'wb').write(t.replace(a, b).encode('utf-8'))
        rc, s = rodar()
        morreu = rc != 0 and any(l.startswith('✖ ' + esperado) for l in s.splitlines())
        print(('morto ' if morreu else 'VIVO  ') + nome + '\n        ' + esperado)
        mortos += morreu
    finally:
        open(ROTA, 'wb').write(original)
        assert open(ROTA, 'rb').read() == original, 'restauração falhou'

print(f'\n{mortos}/{len(MUTANTES)} mutantes mortos; arquivo restaurado byte a byte')
sys.exit(0 if mortos == len(MUTANTES) else 1)
