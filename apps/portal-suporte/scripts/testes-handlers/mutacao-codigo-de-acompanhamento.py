#!/usr/bin/env python3
"""Mutação do teste codigo-de-acompanhamento-sorteio.test.js.

Cada mutante muda UM handler em routes.generated.ts (literal decodificado,
recodificado com json.dumps), roda o teste e exige que ele falhe na asserção
com o nome esperado. O arquivo é restaurado byte a byte depois de cada um.
Roda com: python3 mutacao-codigo-de-acompanhamento.py
"""
import json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ARQ = os.path.normpath(os.path.join(AQUI, '../../../../packages/api/src/apps/portal-suporte/routes.generated.ts'))
TESTE = 'codigo-de-acompanhamento-sorteio.test.js'
SITE = '// 398 tickets POST /tickets ('
CONFERIR = '// 412 tickets POST /tickets/acompanhar ('
CONVERSA = '// 471 whatsapp POST /whatsapp/:id/ticket ('

BLOCO_SITE_INI = '  // ── Acompanhamento pelo cliente (scripts/acompanhamento-site.py) ──\n'
BLOCO_SITE_FIM = '    body.acomp_bloqueado_ate = "";\n  }\n'


def gerar_depois_da_reserva(c):
    """Volta o sorteio do site para depois da reserva do número."""
    a = c.index(BLOCO_SITE_INI)
    b = c.index(BLOCO_SITE_FIM, a) + len(BLOCO_SITE_FIM)
    bloco = c[a:b]
    c = c[:a] + c[b:]
    alvo = '      const row = await model.create(body);\n'
    assert c.count(alvo) == 1
    recuado = ''.join('    ' + l if l.strip() else l for l in bloco.splitlines(True))
    return c.replace(alvo, recuado + alvo, 1)


MUTANTES = [
    ('site: volta o Math.random quando falta randomBytes', SITE,
     lambda c: c.replace('  throw new Error("Sorteio criptográfico indisponível para o código de acompanhamento");\n}',
                         '  var s = ""; for (var i = 0; i < 6; i++) s += _ALFABETO_SITE.charAt(Math.floor(Math.random() * _ALFABETO_SITE.length));\n  return s;\n}', 1),
     'site: sem randomBytes a abertura falha'),
    ('site: sorteio depois da reserva do número', SITE, gerar_depois_da_reserva,
     'site: sem randomBytes nada é gravado'),
    ('site: sem descarte dos bytes 248..255', SITE,
     lambda c: c.replace('      if (v >= teto) continue;\n', '', 1),
     'site: bytes de 248 a 255 são descartados'),
    ('conversa: devolve vazio em vez de falhar', CONVERSA,
     lambda c: c.replace('  if (!s) throw new Error("Sorteio criptográfico indisponível para o código de acompanhamento");\n', '', 1),
     'conversa: sem randomBytes a abertura falha'),
    ('conversa: volta o Math.random quando falta randomBytes', CONVERSA,
     lambda c: c.replace('  if (!s) throw new Error("Sorteio criptográfico indisponível para o código de acompanhamento");\n',
                         '  if (!s) return Math.random().toString(36).slice(2, 8).toUpperCase();\n', 1),
     'conversa: sem randomBytes não consulta Math.random'),
    ('conversa: sorteio dentro do create, depois da reserva', CONVERSA,
     lambda c: c.replace('  var _codigoAcomp = _gerarCodigoAcomp(ctx);\n', '', 1).replace('acomp_codigo: _codigoAcomp,', 'acomp_codigo: _gerarCodigoAcomp(ctx),', 1),
     'conversa: sem randomBytes nada é gravado'),
    ('conversa: sem descarte dos bytes 248..255', CONVERSA,
     lambda c: c.replace('      if (v >= teto) continue;\n', '', 1),
     'conversa: bytes de 248 a 255 são descartados'),
    ('conferência: gerador com Math.random de volta', CONFERIR,
     lambda c: c.replace('var _ALFABETO = ', 'function _sorteio(n) { var s = ""; for (var i = 0; i < n; i++) s += _ALFABETO.charAt(Math.floor(Math.random() * _ALFABETO.length)); return s; }\nfunction _gerarCodigo() { return _sorteio(6); }\nvar _ALFABETO = ', 1),
     'conferência: sem gerador próprio'),
]


def literal(s, marca):
    i = s.index(marca)
    j = s.index('compileController(', i)
    k = s.index('\n', j)
    ini = j + len('compileController(')
    fim = s.rindex(')', j, k)
    return ini, fim


def rodar():
    r = subprocess.run(['node', TESTE], cwd=AQUI, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


original = open(ARQ, encoding='utf-8').read()
codigo, saida = rodar()
if codigo != 0 or 'FALHA' in saida or 'total 30' not in saida:
    print('BASE NÃO ESTÁ VERDE\n' + saida)
    sys.exit(2)
print('base: verde, total 30')

mortos = 0
for nome, marca, mudar, esperado in MUTANTES:
    try:
        ini, fim = literal(original, marca)
        antes = json.loads(original[ini:fim])
        depois = mudar(antes)
        if depois == antes:
            print(f'NÃO APLICOU  {nome}')
            continue
        mutado = original[:ini] + json.dumps(depois, ensure_ascii=False) + original[fim:]
        compile_ok = subprocess.run(['node', '-e', 'new Function("module","exports",JSON.parse(require("fs").readFileSync(0,"utf8")))'],
                                    input=json.dumps(depois), capture_output=True, text=True).returncode == 0
        if not compile_ok:
            print(f'NÃO COMPILA  {nome}')
            continue
        open(ARQ, 'w', encoding='utf-8').write(mutado)
        codigo, saida = rodar()
        linha = [l for l in saida.splitlines() if l.startswith('FALHA') and esperado in l]
        if codigo != 0 and linha:
            mortos += 1
            print(f'morto        {nome}  <- "{esperado}"')
        else:
            falhas = [l[:120] for l in saida.splitlines() if l.startswith('FALHA')]
            print(f'VIVO/OUTRO   {nome}  (exit {codigo}; falhas: {falhas})')
    finally:
        open(ARQ, 'w', encoding='utf-8').write(original)

assert open(ARQ, encoding='utf-8').read() == original, 'arquivo não restaurado'
print(f'\n{mortos}/{len(MUTANTES)} mutantes mortos na asserção esperada; arquivo restaurado byte a byte')
sys.exit(0 if mortos == len(MUTANTES) else 1)
