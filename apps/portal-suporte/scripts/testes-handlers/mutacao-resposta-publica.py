#!/usr/bin/env python3
# Mutação da resposta pública pelo link (rota 415, client.ts e a página /acompanhar).
#
# Cada mutante é aplicado UMA vez (a âncora tem de aparecer exatamente uma vez),
# roda os testes indicados e tem de morrer na asserção NOMEADA esperada. Depois o
# arquivo volta byte a byte (conferido). Antes de tudo, a base tem de estar verde.
#
# Roda com: python3 mutacao-resposta-publica.py [pasta-da-api-com-node_modules]
#   O segundo argumento é uma cópia de packages/api com node_modules (laboratório);
#   sem ele, os mutantes que dependem do teste da API são pulados e o runner falha.
import json, os, re, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, '../../../..'))
ROTAS = os.path.join(RAIZ, 'packages/api/src/apps/portal-suporte/routes.generated.ts')
CLIENT = os.path.join(RAIZ, 'apps/portal-suporte/app/lib/arara/client.ts')
PAGINA = os.path.join(RAIZ, 'apps/portal-suporte/app/(public)/acompanhar/page.tsx')
API = sys.argv[1] if len(sys.argv) > 1 else None
if not API:
    sys.exit('informe a cópia da API com node_modules')
ROTAS_API = os.path.join(API, 'src/apps/portal-suporte/routes.generated.ts')
MARCA = '// 415 tickets POST /tickets/public/reply'


def ler(p):
    return open(p, 'rb').read()


def trocar_texto(p, a, b):
    s = ler(p).decode('utf-8')
    assert s.count(a) == 1, f'âncora aparece {s.count(a)} vezes em {p}: {a[:70]!r}'
    open(p, 'wb').write(s.replace(a, b).encode('utf-8'))


def trocar_no_literal(p, a, b):
    s = ler(p).decode('utf-8')
    i = s.index(MARCA); j = s.index('\n  // ', i + 10)
    m = re.search(r'compileController\("((?:[^"\\]|\\.)*)"\)', s[i:j])
    dec = json.loads('"' + m.group(1) + '"')
    assert dec.count(a) == 1, f'âncora do literal aparece {dec.count(a)} vezes: {a[:70]!r}'
    enc = json.dumps(dec.replace(a, b), ensure_ascii=False)[1:-1]
    ini, fim = i + m.start(1), i + m.end(1)
    open(p, 'wb').write((s[:ini] + enc + s[fim:]).encode('utf-8'))


def harness(teste):
    r = subprocess.run(['node', teste], cwd=AQUI, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def api():
    r = subprocess.run(['node', '--import', 'tsx', '--test', 'scripts/testes/resposta-publica-pelo-link.test.mjs'],
                       cwd=API, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def morreu_harness(saida, nome):
    return any(l.startswith('FALHA ' + nome) for l in saida.splitlines())


def morreu_api(saida, nome):
    return any(l.startswith('✖ ' + nome) for l in saida.splitlines())


CORPO, TELA = 'resposta-publica-corpo.test.js', 'resposta-publica-tela.test.js'
PERIM = 'perimetro-sem-pessoa.test.js'

# (nome, [(arquivo, tipo, a, b)], [(onde, teste, asserção esperada)])
MUTANTES = [
    ('rota volta a actor',
     [(ROTAS, 'texto', '    path: "/tickets/public/reply",\n    authMode: "webhook_secret",', '    path: "/tickets/public/reply",\n    authMode: "actor",'),
      (ROTAS_API, 'texto', '    path: "/tickets/public/reply",\n    authMode: "webhook_secret",', '    path: "/tickets/public/reply",\n    authMode: "actor",')],
     [('api', None, 'rota real: a resposta pelo link usa webhook_secret com portal_publico_token'),
      ('api', None, 'runtime: token certo e nenhuma credencial entram no handler como webhook'),
      ('harness', PERIM, 'toda rota de PUBLICAS com motivo webhook_secret tem authMode webhook_secret')]),
    ('segredo de outro nome',
     [(ROTAS_API, 'texto', '    authMode: "webhook_secret",\n    webhookSecretName: "portal_publico_token",\n    requiredPermissions: [],\n    source: "cms3uj45f00r9o64ixmyn4icx",',
       '    authMode: "webhook_secret",\n    webhookSecretName: "outro_token",\n    requiredPermissions: [],\n    source: "cms3uj45f00r9o64ixmyn4icx",')],
     [('api', None, 'rota real: a resposta pelo link usa webhook_secret com portal_publico_token'),
      ('api', None, 'runtime: token certo e nenhuma credencial entram no handler como webhook')]),
    ('aceita qualquer tipo como texto',
     [(ROTAS, 'literal', 'var texto = typeof cru === "string" ? _limparTexto(cru) : "";', 'var texto = _limparTexto(String(cru == null ? "" : cru));')],
     [('harness', CORPO, 'mensagem como objeto: 400 sem gravar nada')]),
    ('não remove caracteres de controle',
     [(ROTAS, 'literal', 'return s.replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/g, "").trim().toWellFormed();', 'return s.trim().toWellFormed();')],
     [('harness', CORPO, '\\u0000 sai e a mensagem grava sem ele')]),
    ('remove também \\n, \\r e \\t',
     [(ROTAS, 'literal', '/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/g', '/[\\u0000-\\u001F\\u007F]/g')],
     [('harness', CORPO, '\\n, \\r e \\t ficam')]),
    ('esquece o \\u007F',
     [(ROTAS, 'literal', '\\u000E-\\u001F\\u007F]', '\\u000E-\\u001F]')],
     [('harness', CORPO, 'os demais caracteres de controle e o \\u007F saem')]),
    ('deixa surrogate solto passar',
     [(ROTAS, 'literal', '"").trim().toWellFormed();', '"").trim();')],
     [('harness', CORPO, 'surrogate alto solto vira U+FFFD e grava')]),
    ('volta a cortar em silêncio',
     [(ROTAS, 'literal', '    return ctx.reply.status(400).send({ error: "A mensagem passou de 4000 caracteres." });', '    texto = texto.slice(0, 4000);')],
     [('harness', CORPO, '4001 caracteres: 400 sem gravar')]),
    ('teto fora por um',
     [(ROTAS, 'literal', 'if (texto.length > 4000) {', 'if (texto.length >= 4000) {')],
     [('harness', CORPO, '4000 caracteres gravam inteiros')]),
    ('responder volta a mandar credencial',
     [(CLIENT, 'texto', "      body: JSON.stringify({ numero, codigo, mensagem }),\n      auth: 'none',", "      body: JSON.stringify({ numero, codigo, mensagem }),\n      auth: 'auto',")],
     [('harness', TELA, 'responder sem sessão: sem authorization e sem x-api-key')]),
    ('consultar volta a mandar credencial',
     [(CLIENT, 'texto', "      body: JSON.stringify({ numero, codigo }),\n      auth: 'none',", "      body: JSON.stringify({ numero, codigo }),\n      auth: 'auto',")],
     [('harness', TELA, 'consultar sem sessão: sem authorization e sem x-api-key')]),
    ('responder sem o token',
     [(CLIENT, 'texto', "request<T>(`/api/tickets/public/reply?token=${TOKEN_PUBLICO_DO_PORTAL}`", "request<T>(`/api/tickets/public/reply`")],
     [('harness', TELA, 'responder sem sessão: URL com o token público')]),
    ('tela limpa o texto antes do envio',
     [(PAGINA, 'texto', "    try {\n      await acompanhamentoPublico.responder(cred.numero, cred.codigo, texto)\n      setResposta('')",
       "    setResposta('')\n    try {\n      await acompanhamentoPublico.responder(cred.numero, cred.codigo, texto)")],
     [('harness', TELA, 'a limpeza vem depois do await do envio, dentro do try')]),
    ('tela volta a chamar a rota por conta própria',
     [(PAGINA, 'texto', '(await acompanhamentoPublico.consultar(n, c))', "(await araraFetch.post(`/api/tickets/acompanhar?token=x`, { numero: n, codigo: c }))")],
     [('harness', TELA, 'página chama acompanhamentoPublico.consultar uma vez')]),
]

# ── base verde ──────────────────────────────────────────────────────────────
falhou = False
for t in (CORPO, TELA, PERIM, 'perimetro-desativado.test.js'):
    rc, s = harness(t)
    if rc != 0 or 'todos os casos passaram' not in s:
        print('BASE VERMELHA', t); falhou = True
rc, s = api()
if rc != 0 or not re.search(r'^ℹ tests 6$', s, re.M) or not re.search(r'^ℹ fail 0$', s, re.M):
    print('BASE VERMELHA api'); falhou = True
if falhou:
    sys.exit(1)
print('base verde: 4 testes do harness + api (6 testes, 0 falhas)\n')

mortos = 0
for nome, trocas, esperados in MUTANTES:
    originais = {p: ler(p) for p, *_ in trocas}
    try:
        for p, tipo, a, b in trocas:
            (trocar_texto if tipo == 'texto' else trocar_no_literal)(p, a, b)
        for p in originais:
            assert ler(p) != originais[p], f'mutante não alterou {p}'
        resultados = []
        cache = {}
        for onde, teste, assercao in esperados:
            chave = (onde, teste)
            if chave not in cache:
                cache[chave] = api() if onde == 'api' else harness(teste)
            rc, saida = cache[chave]
            ok = rc != 0 and (morreu_api(saida, assercao) if onde == 'api' else morreu_harness(saida, assercao))
            resultados.append((ok, onde, teste, assercao))
        vivo = [r for r in resultados if not r[0]]
        if vivo:
            print(f'VIVO  {nome}')
            for _, onde, teste, assercao in vivo:
                print(f'        não morreu em {onde}{" " + teste if teste else ""}: {assercao}')
        else:
            mortos += 1
            print(f'morto {nome}')
            for _, onde, teste, assercao in resultados:
                print(f'        {onde}{" " + teste if teste else ""}: {assercao}')
    finally:
        for p, conteudo in originais.items():
            open(p, 'wb').write(conteudo)
            assert ler(p) == conteudo, f'restauração falhou em {p}'

print(f'\n{mortos}/{len(MUTANTES)} mutantes mortos; arquivos restaurados byte a byte')
sys.exit(0 if mortos == len(MUTANTES) else 1)
