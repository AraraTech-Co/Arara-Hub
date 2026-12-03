#!/usr/bin/env python3
# Mutação das regras devolvidas ao Kanban Dev (03/12/2026).
# Cada mutante quebra uma regra (no routes.generated.ts ou no template) e tem de
# fazer pelo menos um dos testes abaixo falhar. A base precisa passar limpa.
# Roda com: python3 mutar-kanban-dev-regras-devolvidas.py
import os
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.normpath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TPL = os.path.normpath(os.path.join(AQUI, "../kanban-dev-regras.py"))
TESTES = ["kanban-dev-regras-devolvidas.test.js", "historico-da-atribuicao-2b.test.js", "perimetro-desativado.test.js"]

ESCALAR = "// 404 tickets POST /tickets/:id/escalar-dev ("
CRIAR = "// 392 tickets POST /dev/tickets ("
MOVER = "// 393 tickets POST /dev/tickets/:id/mover ("

# (nome, arquivo, marca da rota ou None, trecho, troca)
MUTANTES = [
    ("escalar não conta a mensagem", ROTAS, ESCALAR,
     "await _contarMensagem(ctx, id, 1);", ""),
    ("mover não conta a mensagem", ROTAS, MOVER,
     "await _contarMensagem(ctx, origem.id, 1);", ""),
    ("mover conta no card Dev", ROTAS, MOVER,
     "await _contarMensagem(ctx, origem.id, 1);", "await _contarMensagem(ctx, id, 1);"),
    ("mover volta a usar isento", ROTAS, MOVER,
     "migrado_isento: card.migrado === true || null,", "migrado_isento: isento || null,"),
    ("mover não marca o migrado", ROTAS, MOVER,
     "migrado_isento: card.migrado === true || null,", "migrado_isento: null,"),
    ("mover marca false no comum", ROTAS, MOVER,
     "migrado_isento: card.migrado === true || null,", "migrado_isento: card.migrado === true,"),
    ("mover sem recusa de desativado", ROTAS, MOVER,
     "if (eu.desativado) {", "if (false) {"),
    ("mover sem desativado no perfil", ROTAS, MOVER,
     "desativado: !!(p && p.active === false),", "desativado: false,"),
    ("criar sem histórico", ROTAS, CRIAR,
     "await ctx.models.OwnerHistory.create({", "await (async function () {})({"),
    ("mover sem histórico", ROTAS, MOVER,
     "await ctx.models.OwnerHistory.create({", "await (async function () {})({"),
    ("mover grava sem troca", ROTAS, MOVER,
     "if (patch.assigned_to && _deResp !== String(patch.assigned_to)) {", "if (patch.assigned_to) {"),
    ("mover não avisa falha do histórico", ROTAS, MOVER,
     "} catch (e) { _historicoFalhou = true; }", "} catch (e) {}"),
    ("criar não avisa falha do histórico", ROTAS, CRIAR,
     "} catch (e) { _historicoFalhou = true; }", "} catch (e) {}"),
    ("sync sem a trava", TPL, None,
     '    conferir_regressao(fundidas, "--forcar" in sys.argv)\n', ""),
    ("sync trava antes de fundir a guarda", TPL, None,
     '    conferir_regressao(fundidas, "--forcar" in sys.argv)\n', '    conferir_regressao(ROTAS, "--forcar" in sys.argv)\n'),
    ("sync ignora --forcar", TPL, None,
     '    conferir_regressao(fundidas, "--forcar" in sys.argv)\n', "    conferir_regressao(fundidas, False)\n"),
    ("trava não vê gravação em model", TPL, None,
     '        marcas.add("grava em " + m.group(1))\n', "        pass\n"),
]


def regiao(texto, marca):
    ini = texto.index(marca)
    fim = texto.find("\n  // ", ini + len(marca))
    return ini, (fim if fim > 0 else len(texto))


def aplicar(texto, marca, velho, novo):
    ini, fim = (0, len(texto)) if marca is None else regiao(texto, marca)
    trecho = texto[ini:fim]
    if trecho.count(velho) != 1:
        return None, trecho.count(velho)
    return texto[:ini] + trecho.replace(velho, novo) + texto[fim:], 1


def roda():
    falhou = []
    for t in TESTES:
        p = subprocess.run(["node", t], cwd=AQUI, capture_output=True, text=True)
        if p.returncode != 0:
            falhou.append(t)
    return falhou


def main():
    base = roda()
    if base:
        print("FALHA a base não passa limpa:", base)
        sys.exit(1)
    print("ok    base passa limpa (%d arquivos)" % len(TESTES))
    originais = {ROTAS: open(ROTAS, encoding="utf-8").read(), TPL: open(TPL, encoding="utf-8").read()}
    vivos = 0
    try:
        for nome, arq, marca, velho, novo in MUTANTES:
            mutado, n = aplicar(originais[arq], marca, velho, novo)
            if mutado is None:
                print("FALHA mutação \"%s\" aplica exatamente uma vez -> %d" % (nome, n))
                vivos += 1
                continue
            open(arq, "w", encoding="utf-8").write(mutado)
            mortos = roda()
            open(arq, "w", encoding="utf-8").write(originais[arq])
            if mortos:
                print("ok    morto: %s  (%s)" % (nome, ", ".join(mortos)))
            else:
                vivos += 1
                print("FALHA vivo: %s" % nome)
    finally:
        for arq, txt in originais.items():
            open(arq, "w", encoding="utf-8").write(txt)
    print("\n%d de %d mortos" % (len(MUTANTES) - vivos, len(MUTANTES)))
    sys.exit(1 if vivos else 0)


if __name__ == "__main__":
    main()
