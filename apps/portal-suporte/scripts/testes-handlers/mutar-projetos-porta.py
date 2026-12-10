#!/usr/bin/env python3
# =============================================================================
# Mutação da porta do módulo `projetos` — ver = equipe inteira (support+).
#
# Vai versionado para a prova ser repetível por quem revisar. Cada mutante tem
# de morrer NA ASSERÇÃO QUE O NOMEIA; morrer em outra, ou por exceção, não
# conta, e mutante cuja âncora não casa é listado como NÃO APLICOU e reprova em
# vez de entrar na conta de mortos.
#
# Roda com: python3 mutar-projetos-porta.py
# =============================================================================

import io
import json
import os
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
GER = os.path.join(PS, "..", "..", "packages", "api", "src", "apps",
                   "portal-suporte", "routes.generated.ts")
COMUM = os.path.join(PS, "scripts", "_projetos_comum.py")
TELA = os.path.join(PS, "app", "lib", "auth", "feature-grants.ts")

SERVIDOR = "projetos-porta-de-acesso.test.js"
NA_TELA = "projetos-porta-na-tela.test.js"
DESVIO = "projetos-comum-nao-divergiu.test.js"

MARCA_292 = "// 292 projetos GET /projetos"
# Uma rota do módulo que NÃO é a 292, para o apply parcial: a varredura dos 25
# tem de pegar o handler que ficou para trás mesmo com a rota de listagem certa.
MARCA_OUTRA = "// 303 projetos POST /projetos/:id/marcos"
# A rota de card é a única que passa por `_podeMexerNoCard`: sem ela, o piso
# dessa terceira porta não é medido por ninguém.
MARCA_CARD = "// 300 projetos POST /projetos/:id/cards"

PORTA_VER = "  return _daEquipe(eu);"
PISO = "  if (!_daEquipe(eu)) return false;\n"
PISO_TELA = "  if (!ehDaEquipe(actor)) return false\n"

# (nome, arquivo, teste, de, para, assercao_que_deve_falhar)
EM_TEXTO = [
    ("a-tela-perde-o-piso-de-planejar", TELA, NA_TELA,
     ("canPlanejar", PISO_TELA, ""), None, "planeja:user+planejamento=false"),
    ("a-tela-sobe-o-piso-e-tranca-a-equipe", TELA, NA_TELA,
     ("ehDaEquipe", "hasMinLevel(actor.role, 'support')",
      "hasMinLevel(actor.role, 'developer')"), None, "tela:support=true"),
    ("a-tela-abre-o-piso-para-todo-mundo", TELA, NA_TELA,
     ("ehDaEquipe", "return hasMinLevel(actor.role, 'support')", "return true"),
     None, "tela:user=false"),
    ("o-gerador-perde-o-piso", COMUM, DESVIO,
     ("_daEquipe", "return eu.nivel >= _RANK.support;", "return true;"), None,
     "o-codigo-do-bloco-e-igual-em-todo-handler"),
    ("a-tela-tranca-a-equipe", TELA, NA_TELA,
     "export function canVerProjetos(actor: GrantActor): boolean {\n"
     "  return ehDaEquipe(actor)\n"
     "}",
     "export function canVerProjetos(actor: GrantActor): boolean {\n"
     "  return false\n"
     "}",
     "tela:support=true"),
    ("a-tela-libera-cliente", TELA, NA_TELA,
     "export function canVerProjetos(actor: GrantActor): boolean {\n"
     "  return ehDaEquipe(actor)\n"
     "}",
     "export function canVerProjetos(actor: GrantActor): boolean {\n"
     "  return true\n"
     "}",
     "tela:user=false"),
    ("o-bloco-comum-anda-sozinho", COMUM, DESVIO,
     "function _podeVer(eu) {\n  if (eu.servico) return true;\n  return _daEquipe(eu);\n}",
     "function _podeVer(eu) {\n  if (eu.servico) return true;\n  return eu.nivel >= _RANK.developer;\n}",
     "o-codigo-do-bloco-e-igual-em-todo-handler"),
]

# (nome, marca, teste, de, para, assercao) — no literal DECODIFICADO
NO_LITERAL = [
    ("a-rota-perde-o-piso-de-planejar", MARCA_OUTRA, SERVIDOR,
     ("_podePlanejar", PISO, ""), None, "escrita-recusa:user+planejamento:303"),
    ("a-rota-perde-o-piso-do-card", MARCA_CARD, SERVIDOR,
     ("_podeMexerNoCard", PISO, ""), None, "escrita-recusa:user+planejamento:300"),
    ("o-piso-sobe-e-tranca-a-equipe", MARCA_292, SERVIDOR,
     ("_daEquipe", "return eu.nivel >= _RANK.support;",
      "return eu.nivel >= _RANK.developer;"), None, "porta:support:292=200"),
    ("o-piso-aceita-todo-mundo", MARCA_292, SERVIDOR,
     ("_daEquipe", "return eu.nivel >= _RANK.support;", "return true;"), None,
     "porta:user:292=403"),
    ("a-porta-tranca-a-equipe", MARCA_292, SERVIDOR,
     ("_podeVer", PORTA_VER, "  return false;"), None, "porta:support:292=200"),
    ("a-porta-libera-cliente", MARCA_292, SERVIDOR,
     ("_podeVer", PORTA_VER, "  return true;"), None, "porta:user:292=403"),
    ("uma-rota-fica-para-tras", MARCA_OUTRA, SERVIDOR,
     PORTA_VER,
     "  if (eu.grants.indexOf(\"projetos\") >= 0) return true;\n"
     "  return eu.grants.indexOf(\"planejamento\") >= 0;",
     "porta-ver-em-todos:return _daEquipe(eu);"),
]


def em_funcao(texto, funcao, de, para):
    """Troca DENTRO do corpo de uma função nomeada.

    O piso é a mesma linha nas três portas: âncora de texto cru casaria nas
    três de uma vez e a mutação diria só "o piso existe em algum lugar". Aqui
    o recorte vai da assinatura até o `\\n}` que a fecha, e a âncora tem de ser
    única DENTRO desse recorte — senão a mutação não aplica e reprova.
    """
    marca = "function " + funcao + "("
    i = texto.index(marca)
    j = texto.index("\n}", i) + 2
    corpo = texto[i:j]
    if corpo.count(de) != 1:
        return None
    return texto[:i] + corpo.replace(de, para) + texto[j:]


def aplicar(texto, de, para):
    """Devolve o texto mutado, ou None se a âncora não casar exatamente 1x."""
    if isinstance(de, tuple):
        return em_funcao(texto, de[0], de[1], de[2])
    if texto.count(de) != 1:
        return None
    return texto.replace(de, para)


def literal(texto, marca):
    at = texto.index(marca)
    i = texto.index('"', texto.index("compileController(", at))
    j = i + 1
    while True:
        if texto[j] == "\\":
            j += 2
            continue
        if texto[j] == '"':
            break
        j += 1
    return i, j + 1, json.loads(texto[i:j + 1])


def roda(teste):
    r = subprocess.run(["node", teste], cwd=AQUI, capture_output=True, text=True)
    s = r.stdout + r.stderr
    fs = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA ")]
    if "todos os casos passaram" not in s and not fs:
        fs.append("<excecao no teste>")
    return fs


def main():
    bases = {p: io.open(p, encoding="utf-8").read() for p in (GER, COMUM, TELA)}
    for teste in (SERVIDOR, NA_TELA, DESVIO):
        if roda(teste):
            sys.exit(f"! base já reprova em {teste}")
    print("base limpa\n")
    vivos, pulados = [], []

    for nome, arq, teste, de, para, esperada in EM_TEXTO:
        texto = bases[arq]
        mutado = aplicar(texto, de, para)
        if mutado is None:
            pulados.append((nome, "âncora não casou 1x")); continue
        io.open(arq, "w", encoding="utf-8").write(mutado)
        try:
            fs = roda(teste)
        finally:
            io.open(arq, "w", encoding="utf-8").write(texto)
        casou = [f for f in fs if esperada in f]
        print(("MORTO  " if casou else "VIVO   ") + nome +
              ("  -> " + casou[0] if casou else f"  (esperava {esperada!r}; falhou: {fs[:3]})"))
        if not casou:
            vivos.append(nome)

    # No literal: só a 292 muda, de propósito. Um handler só com a porta velha é
    # o apply parcial, e é o teste dos 21 que tem de pegá-lo.
    for nome, marca, teste, de, para, esperada in NO_LITERAL:
        base = bases[GER]
        i, j, cod = literal(base, marca)
        mutado = aplicar(cod, de, para)
        if mutado is None:
            pulados.append((nome, "âncora não casou 1x no literal")); continue
        io.open(GER, "w", encoding="utf-8").write(
            base[:i] + json.dumps(mutado) + base[j:])
        try:
            fs = roda(teste)
        finally:
            io.open(GER, "w", encoding="utf-8").write(base)
        casou = [f for f in fs if esperada in f]
        print(("MORTO  " if casou else "VIVO   ") + nome +
              ("  -> " + casou[0] if casou else f"  (esperava {esperada!r}; falhou: {fs[:3]})"))
        if not casou:
            vivos.append(nome)

    total = len(EM_TEXTO) + len(NO_LITERAL)
    print(f"\n{total - len(vivos) - len(pulados)}/{total} mortos")
    for n, p in pulados:
        print(f"  NÃO APLICOU {n}: {p}")
    for p, texto in bases.items():
        if io.open(p, encoding="utf-8").read() != texto:
            sys.exit("! não restaurei " + p)
    print("arquivos restaurados byte a byte")
    if vivos or pulados:
        sys.exit(1)


main()
