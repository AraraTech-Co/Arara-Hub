#!/usr/bin/env python3
# =============================================================================
# Entrada do WhatsApp: primeiro só as conversas abertas (28/11/2026).
#
# Desenho: SGC-CCODE/docs/portal-suporte/2026-11-28-desenho-arquivar-conversas-whatsapp-v2.md,
# seção "próximas fatias".
#
# Cada mensagem que chega lia TODAS as conversas, por páginas, para achar a do
# cliente. Agora lê primeiro só as abertas (`{status: "open"}`, por páginas).
# Achando ali a conversa do cliente, que é o caso de quase toda mensagem,
# segue com ela. Não achando, ou se essa leitura falhar, faz a leitura
# completa de antes, e reabrir ou criar segue exatamente igual.
#
# É a mesma escolha da leitura completa: só `open` e `closed` são gravados
# como status de conversa, e a ordem é a mesma (`created_at` decrescente).
#
#   python3 scripts/wa-entrada-abertas-primeiro.py            # simula
#   python3 scripts/wa-entrada-abertas-primeiro.py --gravar   # grava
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

CHAVE = "POST /whatsapp/inbound"
MARCA = "// ── Primeiro só as abertas (28/11/2026) ──"

AUXILIAR = (
    MARCA + "\n"
    "// Quase toda mensagem é de cliente que já tem conversa aberta. Ler só as\n"
    "// abertas acha essa conversa sem trazer as encerradas e as arquivadas, que\n"
    "// são a maior parte da tabela e não mudam a escolha quando há aberta.\n"
    "//\n"
    "// Leitura que falha devolve lista vazia: a entrada não acha aberta aqui e\n"
    "// faz a leitura completa, com a regra de sempre para a primeira página.\n"
    "async function _soAsAbertas(_Cv) {\n"
    "  var _PAG_AB = 500;\n"
    "  var _MAX_PAG_AB = 20;\n"
    "  var _ab = [];\n"
    "  for (var _pa = 0; _pa < _MAX_PAG_AB; _pa++) {\n"
    "    var _pgAb = null;\n"
    "    try {\n"
    "      _pgAb = (await _Cv.findMany({ status: \"open\", limit: _PAG_AB, offset: _pa * _PAG_AB })) || [];\n"
    "    } catch (_e) {\n"
    "      return [];\n"
    "    }\n"
    "    for (var _pj = 0; _pj < _pgAb.length; _pj++) _ab.push(_pgAb[_pj]);\n"
    "    if (_pgAb.length < _PAG_AB) break;\n"
    "  }\n"
    "  return _ab;\n"
    "}\n"
)

TROCAS = [
    ("async function _todasAsConversas(ctx, _Cv, _toleraPrimeira) {\n",
     AUXILIAR + "async function _todasAsConversas(ctx, _Cv, _toleraPrimeira) {\n"),
    ("  var all = await _todasAsConversas(ctx, Conv, false);\n"
     "  var dig = semTelefone ? \"\" : phoneDigits(phone);\n",
     "  var dig = semTelefone ? \"\" : phoneDigits(phone);\n"
     "  // Primeiro só as abertas (ver `_soAsAbertas`). Sem conversa aberta do\n"
     "  // cliente ali, a leitura completa decide reabrir ou criar, como sempre.\n"
     "  var _abertasLidas = await _soAsAbertas(Conv);\n"
     "  var _temAberta = _abertasLidas.some(function (c) {\n"
     "    return _abertaPorTelefone(c) || _abertaPorLid(c);\n"
     "  });\n"
     "  var all = _temAberta ? _abertasLidas : await _todasAsConversas(ctx, Conv, false);\n"),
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
