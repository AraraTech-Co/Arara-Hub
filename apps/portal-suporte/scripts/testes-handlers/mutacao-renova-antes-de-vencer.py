#!/usr/bin/env python3
# Mutação da renovação antecipada do login (client.ts + auth-storage.ts).
#
# Cada mutante é aplicado UMA vez (âncora única), roda renova-antes-de-vencer.test.js
# e tem de morrer na asserção NOMEADA esperada. O arquivo volta byte a byte
# (conferido). Antes de tudo, a base tem de estar verde.
#
# Mutante equivalente, fora da lista: tirar o `getRefreshToken() &&` da condição.
# Sem refresh guardado, `renovarUmaVez` devolve false sem chamar a rede, então o
# comportamento visível é o mesmo; a condição só evita um passo inútil.
#
# Roda com: python3 mutacao-renova-antes-de-vencer.py
import os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, '../..'))
CLIENT = os.path.join(APP, 'app/lib/arara/client.ts')
STORAGE = os.path.join(APP, 'app/lib/arara/auth-storage.ts')
TESTE = 'renova-antes-de-vencer.test.js'

MUTANTES = [
    ('bloqueia a chamada quando a renovação falha', CLIENT,
     "    await renovarSessaoPlataforma()\n    jwt = getJwt()",
     "    if (!(await renovarSessaoPlataforma())) throw new AraraError(401, 'Sessão expirada')\n    jwt = getJwt()",
     'renovação falhou (rede): a chamada vai, com o token atual'),
    ('margem fixa de 5 min', CLIENT,
     'Math.min(MARGEM_MAXIMA_MS, validade / 4)', 'MARGEM_MAXIMA_MS',
     'validade de 4 min, 10 s depois de recebido: nenhum refresh'),
    ('sem margem', CLIENT,
     'return agora - recebidoEm > validade - margem', 'return agora - recebidoEm > validade',
     'faltando 4 min de 60: um refresh'),
    ('relógio local contra o exp sempre', CLIENT,
     'if (validade !== null && recebidoEm !== null) return', 'if (false) return',
     'relógio deslocado, token recém-recebido: nenhum refresh'),
    ('setJwt não guarda o horário', STORAGE,
     "    localStorage.setItem(JWT_RECEBIDO_KEY, String(Date.now()))\n", '',
     'setJwt guarda o token e mais um registro (o horário de recebimento)'),
    ('setJwt(null) deixa o horário', STORAGE,
     "    localStorage.removeItem(JWT_RECEBIDO_KEY)\n", '',
     'setJwt(null) apaga o token e o horário'),
    ('usa o token velho depois de renovar', CLIENT,
     "    await renovarSessaoPlataforma()\n    jwt = getJwt()", "    await renovarSessaoPlataforma()",
     'faltando 4 min de 60: a chamada vai com o token novo, uma vez'),
    ('renova depois de 401', CLIENT,
     "    const res = await fetch(rewrite(path), { ...rest, headers })\n",
     "    const res = await fetch(rewrite(path), { ...rest, headers })\n    if (res.status === 401 && i === 0) await renovarSessaoPlataforma()\n",
     '401 longe do vencimento: nenhum refresh'),
    ('renova depois de 403', CLIENT,
     "    const res = await fetch(rewrite(path), { ...rest, headers })\n",
     "    const res = await fetch(rewrite(path), { ...rest, headers })\n    if (res.status === 403 && i === 0) await renovarSessaoPlataforma()\n",
     '403 longe do vencimento: nenhum refresh'),
    ("renova em chamada sem credencial", CLIENT,
     "const usaJwt = auth !== 'none' && !(auth === 'appKey' && appKey)", 'const usaJwt = true',
     "auth 'none' perto do fim: nenhum refresh"),
]


def rodar():
    r = subprocess.run(['node', TESTE], cwd=AQUI, capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


rc, s = rodar()
if rc != 0 or 'todos os casos passaram' not in s:
    sys.exit('BASE VERMELHA')
print('base verde\n')

mortos = 0
for nome, arq, a, b, esperado in MUTANTES:
    original = open(arq, 'rb').read()
    try:
        t = original.decode('utf-8')
        assert t.count(a) == 1, f'{nome}: âncora aparece {t.count(a)} vezes'
        open(arq, 'wb').write(t.replace(a, b).encode('utf-8'))
        assert open(arq, 'rb').read() != original
        rc, s = rodar()
        morreu = rc != 0 and any(l.startswith('FALHA ' + esperado) for l in s.splitlines())
        print(('morto ' if morreu else 'VIVO  ') + nome + '\n        ' + esperado)
        mortos += morreu
    finally:
        open(arq, 'wb').write(original)
        assert open(arq, 'rb').read() == original, f'restauração falhou em {arq}'

print(f'\n{mortos}/{len(MUTANTES)} mutantes mortos; arquivos restaurados byte a byte')
sys.exit(0 if mortos == len(MUTANTES) else 1)
