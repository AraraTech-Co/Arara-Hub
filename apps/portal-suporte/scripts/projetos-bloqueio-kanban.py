#!/usr/bin/env python3
# =============================================================================
# GET /tickets/kanban passa a marcar `bloqueado_projeto` no card Dev.
#
# A trava de verdade mora em POST /dev/tickets/:id/mover. O quadro lê esta
# marca para não oferecer o movimento que a API vai recusar.
#
#   python3 scripts/projetos-bloqueio-kanban.py --sync-routes
# =============================================================================

import json
import os
import re
import subprocess
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARCA = "scripts/projetos-bloqueio-kanban.py"
GERADO = os.path.join(
    os.path.dirname(os.path.dirname(RAIZ)),
    "packages", "api", "src", "apps", "portal-suporte", "routes.generated.ts",
)

BLOCO = r"""
// ── Bloqueio de card do projeto no quadro (%s) ──
async function _anexarBloqueioProjeto(ctx, lista) {
  try {
    var D = ctx.models.CardDependencia;
    var T = ctx.models.Ticket;
    if (!D || !T || !lista || !lista.length) return lista;
    var projetos = {};
    for (var i = 0; i < lista.length; i++) {
      var pid = String((lista[i] && lista[i].projeto_id) || "");
      if (pid) projetos[pid] = 1;
    }
    var ids = Object.keys(projetos);
    if (!ids.length) return lista;
    var bloqueia = {};
    for (var p = 0; p < ids.length; p++) {
      var deps = (await D.findMany({ projeto_id: ids[p] })) || [];
      var statusOrigem = {};
      for (var d = 0; d < deps.length; d++) {
        var oid = String(deps[d].origem_ticket_id || "");
        if (!oid || statusOrigem[oid] !== undefined) continue;
        var ot = await T.findById(oid).catch(function () { return null; });
        statusOrigem[oid] = ot ? String(ot.status || "") : "";
      }
      for (var d2 = 0; d2 < deps.length; d2++) {
        var st = statusOrigem[String(deps[d2].origem_ticket_id || "")];
        if (st !== "aplicado_no_cliente" && st !== "descartado") {
          bloqueia[String(deps[d2].destino_ticket_id || "")] = true;
        }
      }
    }
    for (var k = 0; k < lista.length; k++) {
      if (lista[k] && bloqueia[String(lista[k].id)]) lista[k].bloqueado_projeto = true;
    }
  } catch (e) {}
  return lista;
}
""" % MARCA

ANCORA_FN = "function enxuto(t) {"
ANCORA_LISTA = "  var lista = rows.map(function (t) {"
CHAMADA = "  lista = await _anexarBloqueioProjeto(ctx, lista);\n\n  for (var n = 0; n < lista.length; n++) {"
ANCORA_FOR = "  for (var n = 0; n < lista.length; n++) {"


def _handler(texto):
    m = re.search(r'method:\s*"GET",\s*\n\s*path:\s*"/tickets/kanban"', texto)
    if not m:
        raise RuntimeError("GET /tickets/kanban não encontrado")
    corte = texto.index("compileController(", m.end())
    fim = texto.index('")', corte)
    while texto[fim - 1] == "\\":
        fim = texto.index('")', fim + 1)
    codigo = json.loads(texto[corte + len("compileController("): fim + 1])
    return codigo, corte, fim


def aplicar(codigo):
    if MARCA in codigo and "_anexarBloqueioProjeto" in codigo:
        return codigo, False
    if codigo.count(ANCORA_FN) != 1:
        raise RuntimeError("âncora enxuto ausente ou repetida")
    if codigo.count(ANCORA_FOR) != 1:
        raise RuntimeError("âncora do laço de colunas ausente ou repetida")
    novo = codigo.replace(ANCORA_FN, BLOCO + "\n" + ANCORA_FN, 1)
    novo = novo.replace(ANCORA_FOR, CHAMADA, 1)
    return novo, True


def sync_routes_local():
    if not os.path.isfile(GERADO):
        print("❌ %s não encontrado" % GERADO)
        sys.exit(1)
    texto = open(GERADO, encoding="utf-8").read()
    codigo, corte, fim = _handler(texto)
    novo, mudou = aplicar(codigo)
    if not mudou:
        print("= bloqueio do projeto já está no GET /tickets/kanban")
        return
    arq = "/tmp/kanban_bloqueio_projeto.js"
    open(arq, "w").write(novo)
    if subprocess.run(["node", "--check", arq]).returncode != 0:
        print("❌ sintaxe: %s" % arq)
        sys.exit(1)
    esc = json.dumps(novo)
    texto = texto[: corte + len("compileController(")] + esc + texto[fim + 1 :]
    open(GERADO, "w", encoding="utf-8").write(texto)
    print("✓ GET /tickets/kanban marca bloqueado_projeto")


if __name__ == "__main__":
    if "--sync-routes" in sys.argv:
        sync_routes_local()
    else:
        print("simulação — use --sync-routes para gravar em routes.generated.ts")
