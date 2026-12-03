#!/usr/bin/env python3
# =============================================================================
# Kanban Dev: arquivo semanal dos cards em "Aplicado no Cliente".
#
# Toda segunda à meia-noite (America/Sao_Paulo) o agendador carimba
# `dev_arquivado_em` em todos os cards Dev que estão na coluna. O quadro some
# com eles; `?arquivados=1` devolve de novo (botão "Arquivados").
#
# Até a segunda gravar o carimbo, o GET /tickets/kanban?quadro=dev já esconde
# aplicados cuja data (`resolved_at` / `updated_at`) é anterior à segunda 00:00
# da semana corrente — assim o lixo histórico some sem esperar o job.
#
#   python3 scripts/kanban-dev-arquivar-aplicados.py            # simula
#   python3 scripts/kanban-dev-arquivar-aplicados.py --gravar   # grava
# =============================================================================

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARQ = os.path.join(RAIZ, "..", "..", "packages", "api", "src", "apps", "portal-suporte", "routes.generated.ts")
FONTE = os.path.join(RAIZ, "scripts", "dev-arquivar", "arquivar-aplicados.js")
ROTA_NOVA = ("POST", "/dev/manutencao/arquivar-aplicados")
CABECALHO_NOVO = "  // 518 tickets POST /dev/manutencao/arquivar-aplicados (03/12/2026)\n"

_spec = importlib.util.spec_from_file_location("_ds", os.path.join(RAIZ, "scripts", "desativado-sem-acesso.py"))
_ds = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ds)

MARCA_ANTIGA = "// ── Aplicados arquivados (25/11/2026) ──"
MARCA_NOVA = "// ── Aplicados arquivados (03/12/2026 — segunda 00:00 BRT) ──"
ANCORA_DEPOIS = "\n\n  // ── Pessoas ────"

BLOCO_NOVO = (
    "  " + MARCA_NOVA + "\n"
    "  // No quadro Dev, card em aplicado_no_cliente some do quadro quando:\n"
    "  //   1) tem `dev_arquivado_em` (job de segunda 00:00 BRT), ou\n"
    "  //   2) a data da aplicação (`resolved_at`; senão `updated_at`) é anterior\n"
    "  //      à segunda 00:00 da semana corrente em America/Sao_Paulo.\n"
    "  // `?arquivados=1` devolve todos (botão \"Arquivados\"). Nada é apagado.\n"
    "  var _aplicadosOcultos = 0;\n"
    "  function _inicioSegundaSpMs(ms) {\n"
    "    // Brasil sem horário de verão: SP = UTC-3 o ano inteiro.\n"
    "    var sp = new Date(ms - 3 * 60 * 60 * 1000);\n"
    "    var y = sp.getUTCFullYear(), m = sp.getUTCMonth(), d = sp.getUTCDate();\n"
    "    var dow = sp.getUTCDay(); // 0=dom … 1=seg\n"
    "    var diasDesdeSegunda = (dow + 6) % 7;\n"
    "    // Segunda 00:00 SP = segunda 03:00 UTC.\n"
    "    return Date.UTC(y, m, d - diasDesdeSegunda, 3, 0, 0, 0);\n"
    "  }\n"
    "  if (_quadro === \"dev\" && String((ctx.query && ctx.query.arquivados) || \"\") !== \"1\") {\n"
    "    var _corteSemana = _inicioSegundaSpMs(Date.now());\n"
    "    rows = rows.filter(function (t) {\n"
    "      if (String(t.status) !== \"aplicado_no_cliente\") return true;\n"
    "      if (t.dev_arquivado_em || t.devArquivadoEm) { _aplicadosOcultos++; return false; }\n"
    "      var _quando = new Date(t.resolved_at || t.resolvedAt || t.updated_at || t.updatedAt || \"\").getTime();\n"
    "      if (isFinite(_quando) && _quando < _corteSemana) { _aplicadosOcultos++; return false; }\n"
    "      return true;\n"
    "    });\n"
    "  }"
)


def entrada_nova():
    codigo = open(FONTE, encoding="utf-8").read()
    return (
        CABECALHO_NOVO
        + "  {\n"
        + '    module: "tickets",\n'
        + f'    method: "{ROTA_NOVA[0]}",\n'
        + f'    path: "{ROTA_NOVA[1]}",\n'
        + '    authMode: "actor",\n'
        + "    webhookSecretName: null,\n"
        + "    requiredPermissions: [],\n"
        + '    source: "manual-agendador-arquivar-aplicados-dev",\n'
        + "    handler: compileController(" + json.dumps(codigo, ensure_ascii=False) + "),\n"
        + "  }\n"
    )


def trocar_filtro(codigo: str) -> str:
    if MARCA_NOVA in codigo:
        return codigo
    if MARCA_ANTIGA in codigo:
        i0 = codigo.index("  " + MARCA_ANTIGA)
        i1 = codigo.index(ANCORA_DEPOIS, i0)
        return codigo[:i0] + BLOCO_NOVO + codigo[i1:]
    if codigo.count(ANCORA_DEPOIS) != 1:
        raise SystemExit("❌ âncora Pessoas fora do formato — nada foi gravado")
    if "_aplicadosOcultos" in codigo:
        raise SystemExit("❌ _aplicadosOcultos já existe sem a marca esperada")
    return codigo.replace(ANCORA_DEPOIS, "\n\n  " + BLOCO_NOVO + ANCORA_DEPOIS, 1)


def reencode(enc: str, codigo_novo: str) -> str:
    asc = "\\u00" in enc or "\\u2" in enc
    return json.dumps(codigo_novo, ensure_ascii=asc)[1:-1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gravar", action="store_true")
    a = ap.parse_args()
    texto = open(ARQ, encoding="utf-8").read()

    alvos = []
    for m in _ds.RE_ENTRADA.finditer(texto):
        met = re.search(r'method:\s*"([^"]+)"', m.group(1))
        cam = re.search(r'path:\s*"([^"]+)"', m.group(1))
        if met and cam and (met.group(1), cam.group(1)) == ("GET", "/tickets/kanban"):
            alvos.append(m)
    if len(alvos) != 1:
        sys.exit(f"❌ GET /tickets/kanban aparece {len(alvos)} vez(es)")
    m = alvos[0]
    enc = m.group(2)
    codigo = json.loads('"' + enc + '"')
    novo_codigo = trocar_filtro(codigo)
    if novo_codigo == codigo:
        print("   GET /tickets/kanban: filtro já na regra de segunda")
        saida = texto
    else:
        saida = texto[: m.start(2)] + reencode(enc, novo_codigo) + texto[m.end(2) :]
        print("   GET /tickets/kanban: filtro → carimbo + início da semana (segunda SP)")

    if f'path: "{ROTA_NOVA[1]}"' in saida:
        print(f"   {' '.join(ROTA_NOVA)}: já existe")
    else:
        FIM = "\n  }\n]\n"
        if not saida.endswith(FIM) or CABECALHO_NOVO in saida:
            sys.exit("❌ fim do arquivo de rotas fora do formato esperado")
        saida = saida[: -len(FIM)] + "\n  },\n" + entrada_nova() + "]\n"
        print(f"   {' '.join(ROTA_NOVA)}: rota nova")

    if not a.gravar:
        print("   (simulação — use --gravar)")
        return
    open(ARQ, "w", encoding="utf-8").write(saida)
    print("   gravado")


if __name__ == "__main__":
    main()
