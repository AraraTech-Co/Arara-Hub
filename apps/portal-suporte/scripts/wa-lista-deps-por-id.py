#!/usr/bin/env python3
# =============================================================================
# Lista do WhatsApp: chamados e contatos buscados por id (28/11/2026).
#
# Desenho: SGC-CCODE/docs/portal-suporte/2026-11-28-desenho-arquivar-conversas-whatsapp-v2.md,
# seção "próximas fatias".
#
# Com as encerradas antigas arquivadas (#216), a lista do ciclo tem perto de
# 100 conversas. `loadDeps` passa a buscar por id só os chamados e os contatos
# que essas conversas citam, em vez de ler as duas tabelas inteiras a cada
# 10 s. Lista grande (`?arquivadas=1`, mais de 150 ids distintos) segue a
# leitura inteira de antes, com o remendo dos chamados fora da janela.
#
#   python3 scripts/wa-lista-deps-por-id.py            # simula
#   python3 scripts/wa-lista-deps-por-id.py --gravar   # grava
#
# Aborta sem gravar nada se qualquer âncora não estiver no formato esperado.
# =============================================================================

import argparse
import importlib.util
import json
import os
import re
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARQ = os.path.join(RAIZ, "..", "..", "packages", "api", "src", "apps", "portal-suporte", "routes.generated.ts")

_spec = importlib.util.spec_from_file_location("_ds", os.path.join(RAIZ, "scripts", "desativado-sem-acesso.py"))
_ds = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ds)

CHAVE = "GET /whatsapp"
MARCA = "// ── Chamados e contatos por id (28/11/2026) ──"

AUXILIARES = (
    MARCA + "\n"
    "// Com as encerradas antigas arquivadas, a lista do ciclo tem perto de 100\n"
    "// conversas. Em vez de ler as tabelas inteiras de chamados e de contatos a\n"
    "// cada 10 s, `loadDeps` busca por id só os que essas conversas citam. A\n"
    "// busca por id usa o índice de `data.id` (17/11): de 3 a 5 ms cada, 1 ms\n"
    "// para id que não existe.\n"
    "//\n"
    "// Acima de `_TETO_BUSCAS_POR_ID` ids distintos (`?arquivadas=1`, centenas de\n"
    "// conversas), uma leitura inteira custa menos que centenas de buscas, e a\n"
    "// rota volta ao caminho de antes.\n"
    "var _TETO_BUSCAS_POR_ID = 150;\n"
    "// Buscas em voo ao mesmo tempo: um ciclo não ocupa o pool inteiro do banco.\n"
    "var _BUSCAS_AO_MESMO_TEMPO = 10;\n"
    "function _idsCitados(rows, campo, campoCamel) {\n"
    "  var vistos = {};\n"
    "  var ids = [];\n"
    "  for (var i = 0; i < (rows || []).length; i++) {\n"
    "    var r = rows[i] || {};\n"
    "    var id = r[campo] || r[campoCamel] || null;\n"
    "    if (!id || vistos[id]) continue;\n"
    "    vistos[id] = 1;\n"
    "    ids.push(String(id));\n"
    "  }\n"
    "  return ids;\n"
    "}\n"
    "// Busca que falha ou não acha não derruba a lista: aquela conversa aparece\n"
    "// sem o vínculo, como já acontecia com o chamado fora da janela.\n"
    "async function _buscarPorId(modelo, ids) {\n"
    "  var indice = {};\n"
    "  for (var i = 0; i < ids.length; i += _BUSCAS_AO_MESMO_TEMPO) {\n"
    "    var lote = ids.slice(i, i + _BUSCAS_AO_MESMO_TEMPO);\n"
    "    var achados = await Promise.allSettled(lote.map(function (id) {\n"
    "      return Promise.resolve().then(function () { return modelo.findById(id); });\n"
    "    }));\n"
    "    for (var a = 0; a < achados.length; a++) {\n"
    "      var res = achados[a];\n"
    "      if (res.status !== \"fulfilled\" || !res.value || !res.value.id) continue;\n"
    "      indice[res.value.id] = res.value;\n"
    "    }\n"
    "  }\n"
    "  return indice;\n"
    "}\n"
)

TROCAS = [
    ("async function loadDeps(m, slug, rows) {\n",
     AUXILIARES + "async function loadDeps(m, slug, rows) {\n"),
    ("  // Voláteis: lidas a cada chamada, como sempre foram.\n"
     "  var contacts = m.Contact ? await indexById(await m.Contact.findMany({})) : {};\n",
     "  // Voláteis: lidas a cada chamada. Contatos e chamados vêm por id quando a\n"
     "  // lista é a do ciclo (ver `_buscarPorId`).\n"
     "  var contacts = {};\n"
     "  if (m.Contact) {\n"
     "    var _idsC = _idsCitados(rows, \"company_contact_id\", \"companyContactId\");\n"
     "    contacts = _idsC.length <= _TETO_BUSCAS_POR_ID\n"
     "      ? await _buscarPorId(m.Contact, _idsC)\n"
     "      : await indexById(await m.Contact.findMany({}));\n"
     "  }\n"),
    ("  var tickets = {};\n"
     "  if (m.Ticket) {\n"
     "    var _lidos = (await m.Ticket.findMany({})) || [];\n",
     "  //\n"
     "  // Desde 28/11 isto vale só para a lista grande (`?arquivadas=1`): a do\n"
     "  // ciclo busca por id os chamados que as conversas citam.\n"
     "  var tickets = {};\n"
     "  var _idsT = _idsCitados(rows, \"ticket_id\", \"ticketId\");\n"
     "  if (m.Ticket && _idsT.length <= _TETO_BUSCAS_POR_ID) {\n"
     "    tickets = await _buscarPorId(m.Ticket, _idsT);\n"
     "  } else if (m.Ticket) {\n"
     "    var _lidos = (await m.Ticket.findMany({})) || [];\n"),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gravar", action="store_true")
    a = ap.parse_args()
    texto = open(ARQ, encoding="utf-8").read()
    achadas = []
    for m in _ds.RE_ENTRADA.finditer(texto):
        met = re.search(r'method:\s*"([^"]+)"', m.group(1))
        cam = re.search(r'path:\s*"([^"]+)"', m.group(1))
        if met and cam and f"{met.group(1)} {cam.group(1)}" == CHAVE:
            achadas.append(m)
    if len(achadas) != 1:
        sys.exit(f"❌ nada foi gravado: {CHAVE} achada {len(achadas)}x")
    m = achadas[0]
    enc = m.group(2)
    codigo = json.loads('"' + enc + '"')
    if MARCA in codigo:
        print(f"   {CHAVE}: já aplicado")
        return
    asc = "\\u00" in enc or "\\u2" in enc
    novo, esperado = enc, codigo
    for de, para in TROCAS:
        if esperado.count(de) != 1:
            sys.exit(f"❌ nada foi gravado: âncora não é única ({esperado.count(de)}x): {de[:70]!r}")
        novo = _ds.troca_codificada(novo, de, para, asc)
        esperado = esperado.replace(de, para)
        if novo is None:
            sys.exit(f"❌ nada foi gravado: âncora codificada não casou: {de[:70]!r}")
    if json.loads('"' + novo + '"') != esperado:
        sys.exit("❌ nada foi gravado: a edição codificada não bate com a pretendida")
    saida = texto[:m.start(2)] + novo + texto[m.end(2):]
    print(f"   {CHAVE}: {len(TROCAS)} trecho(s)")
    if not a.gravar:
        print("   (simulação — use --gravar)")
        return
    open(ARQ, "w", encoding="utf-8").write(saida)
    print("   gravado")


if __name__ == "__main__":
    main()
