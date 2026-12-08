#!/usr/bin/env python3
# =============================================================================
# Anexa projeto_cor / projeto_codigo / projeto_nome na resposta do quadro Dev.
#
# A tela já deriva pastel do `projeto_id` se esses campos faltarem; o enriquecimento
# evita depender do grant de Projetos para mostrar o código no card.
#
#   python3 scripts/projetos-cor-kanban.py            # simula
#   python3 scripts/projetos-cor-kanban.py --aplicar
# =============================================================================

import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARCA = "scripts/projetos-cor-kanban.py"


def env():
    vals = {}
    for linha in open(os.path.join(RAIZ, ".env.local")):
        linha = linha.strip()
        if linha and not linha.startswith("#") and "=" in linha:
            k, v = linha.split("=", 1)
            vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals["NEXT_PUBLIC_ARARA_API_URL"], vals["ARARA_API_KEY"]


API, KEY = env()
MOD = f"{API}/v1/apps/portal-suporte/modules/tickets"

BLOCO = """
// ── Cor do projeto no quadro (%s) ──
async function _anexarCorProjeto(ctx, lista) {
  try {
    var P = ctx.models.Projeto;
    if (!P || !lista || !lista.length) return lista;
    var precisa = false;
    for (var i = 0; i < lista.length; i++) {
      if (lista[i] && lista[i].projeto_id) { precisa = true; break; }
    }
    if (!precisa) return lista;
    var ps = (await P.findMany({})) || [];
    var mapa = {};
    for (var j = 0; j < ps.length; j++) {
      var p = ps[j];
      mapa[String(p.id)] = {
        cor: String(p.cor || ""),
        codigo: String(p.codigo || ""),
        nome: String(p.nome || ""),
      };
    }
    for (var k = 0; k < lista.length; k++) {
      var t = lista[k];
      if (!t || !t.projeto_id) continue;
      var info = mapa[String(t.projeto_id)];
      if (!info) continue;
      t.projeto_cor = info.cor;
      t.projeto_codigo = info.codigo;
      t.projeto_nome = info.nome;
    }
  } catch (e) {}
  return lista;
}
""" % MARCA

# Âncoras possíveis da resposta final do GET /tickets/kanban
ALVOS = [
    (
        "return ctx.reply.send({ data: columns, tickets: lista, columns: columns, count: lista.length, fechados_ocultos: _fechadosOcultos });",
        "lista = await _anexarCorProjeto(ctx, lista);\n"
        "  return ctx.reply.send({ data: columns, tickets: lista, columns: columns, count: lista.length, fechados_ocultos: _fechadosOcultos });",
    ),
    (
        "return ctx.reply.send({ data: columns, tickets: lista, columns: columns, count: lista.length });",
        "lista = await _anexarCorProjeto(ctx, lista);\n"
        "  return ctx.reply.send({ data: columns, tickets: lista, columns: columns, count: lista.length });",
    ),
]


def req(url, metodo="GET", dados=None):
    corpo = json.dumps(dados).encode() if dados is not None else None
    cab = {"x-api-key": KEY}
    if corpo:
        cab["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=corpo, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=240) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:400]


def main():
    aplicar = "--aplicar" in sys.argv
    _, d = req(f"{MOD}/routes")
    rota = [r for r in d["routes"] if r["path"] == "/tickets/kanban" and r["method"] == "GET"][0]
    cod = rota["controllerCode"]
    if MARCA in cod:
        print("= já aplicado")
        return

    novo = None
    for velho, subst in ALVOS:
        if cod.count(velho) == 1:
            # Injeta o helper antes do handler usar: logo após function enxuto... return o; }
            ancora_fn = "function enxuto(t) {"
            if ancora_fn not in cod:
                print("! enxuto não encontrado")
                sys.exit(1)
            # Coloca o helper imediatamente antes de enxuto
            com_fn = cod.replace(ancora_fn, BLOCO + "\n" + ancora_fn, 1)
            novo = com_fn.replace(velho, subst, 1)
            break
    if not novo:
        print("! âncora da resposta não achada")
        sys.exit(1)

    open("/tmp/kanban_cor_projeto.js", "w").write(novo)
    if subprocess.run(["node", "--check", "/tmp/kanban_cor_projeto.js"]).returncode != 0:
        sys.exit(1)
    print(f"→ /tickets/kanban: +projeto_cor/codigo/nome ({len(cod)} → {len(novo)} chars)")
    if not aplicar:
        print("   (simulação — use --aplicar)")
        return
    corpo = {"method": "GET", "path": "/tickets/kanban", "controllerCode": novo}
    for extra in ("authMode", "webhookSecretName"):
        if rota.get(extra):
            corpo[extra] = rota[extra]
    c, r = req(f"{MOD}/routes", "PUT", corpo)
    print(f"→ gravar: HTTP {c} {'' if c < 300 else r}")
    if c >= 300:
        sys.exit(1)
    c, r = req(MOD, "PATCH", {"status": "published"})
    print(f"→ publicar tickets: HTTP {c} {'' if c < 300 else r}")


if __name__ == "__main__":
    main()
