#!/usr/bin/env python3
# =============================================================================
# Conversas encerradas há mais de 7 dias saem da leitura da inbox (28/11/2026).
#
# Desenho: SGC-CCODE/docs/portal-suporte/2026-11-28-desenho-arquivar-conversas-whatsapp-v2.md
#
#   1. Rota nova 517 POST /whatsapp/manutencao/arquivar (fonte:
#      scripts/wa-arquivar/arquivar.js), chamada de hora em hora pelo agendador.
#   2. GET /whatsapp: lê as abertas e as resolvidas, sem a varredura inteira e
#      sem as encerradas; `?arquivadas=1` lê também todas as encerradas.
#   3. GET /whatsapp/metrics: conta só abertas, então lê só abertas.
#   4. GET /whatsapp/analytics e /metrics: a marca `parcial` vai na resposta
#      normal (estava só no ramo sem o model, onde nem existia ainda).
#
#   python3 scripts/wa-arquivar-conversas.py            # simula
#   python3 scripts/wa-arquivar-conversas.py --gravar   # grava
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
FONTE = os.path.join(RAIZ, "scripts", "wa-arquivar", "arquivar.js")

_spec = importlib.util.spec_from_file_location("_ds", os.path.join(RAIZ, "scripts", "desativado-sem-acesso.py"))
_ds = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ds)

ROTA_NOVA = ("POST", "/whatsapp/manutencao/arquivar")
CABECALHO_NOVO = "  // 517 whatsapp POST /whatsapp/manutencao/arquivar (escrita a mao, 28/11/2026)\n"
MARCA_LISTA = "// ── Arquivadas fora da leitura (28/11/2026) ──"

# ── 2. A lista ──────────────────────────────────────────────────────────────
LISTA_COMENTARIO_ANTIGO = (
    "  // Busca por status e só então completa com a varredura. Cada consulta tem\n"
    "  // o seu próprio teto de 500, então as abertas — o trabalho do dia — nunca\n"
    "  // disputam espaço com centenas de conversas encerradas.\n"
    "  //\n"
    "  // A varredura continua no fim de propósito: se a plataforma não aceitar o\n"
    "  // filtro por status (nome de coluna diferente, por exemplo), as consultas\n"
    "  // voltam vazias e a lista fica exatamente como era, em vez de esvaziar. A\n"
    "  // união é por id, então filtro ignorado não duplica linha.\n"
)
LISTA_LEITURA_ANTIGA = (
    "  // Uma consulta. Enquanto as conversas couberem no teto de 500 — eram 462 em\n"
    "  // 09/10 — é só isto, e nada fica mais lento por causa desta correção.\n"
    "  var _TETO = 500;\n"
    "  var _varredura = [];\n"
    "  try { _varredura = (await m.Conv.findMany({})) || []; } catch (e) {}\n"
    "  _juntar(_varredura);\n"
    "  var _porFiltro = 0;\n"
    "  if (_varredura.length >= _TETO) {\n"
    "    // Truncou: daqui para frente a varredura esconde conversa, e quem fica de\n"
    "    // fora é escolhido pela ordem do banco. Buscar por status dá a cada\n"
    "    // situação o seu próprio teto, e as abertas — o trabalho do dia — param de\n"
    "    // disputar espaço com centenas de encerradas. Os status vistos na\n"
    "    // varredura entram na conta, então um status novo não precisa ser previsto\n"
    "    // aqui. Se a plataforma não aceitar o filtro, as consultas voltam vazias e\n"
    "    // a lista fica como estava, em vez de esvaziar.\n"
    "    var _aConsultar = [\"open\", \"closed\"];\n"
    "    var _jaNaLista = { open: 1, closed: 1 };\n"
    "    for (var _v = 0; _v < _varredura.length; _v++) {\n"
    "      var _st = String((_varredura[_v] || {}).status || \"\");\n"
    "      if (!_st || _jaNaLista[_st]) continue;\n"
    "      _jaNaLista[_st] = 1;\n"
    "      _aConsultar.push(_st);\n"
    "    }\n"
    "    for (var _s = 0; _s < _aConsultar.length; _s++) {\n"
    "      try { _juntar(await m.Conv.findMany({ status: _aConsultar[_s] })); } catch (e) {}\n"
    "    }\n"
    "    _porFiltro = rows.length - _varredura.length;\n"
    "  }\n"
)
LISTA_LEITURA_NOVA = (
    "  " + MARCA_LISTA + "\n"
    "  // A lista lê as ABERTAS e as RESOLVIDAS. A conversa encerrada há mais de 7\n"
    "  // dias passa da fase `resolvido` para `arquivada` (rota 517, chamada pelo\n"
    "  // agendador) e deixa de ser lida aqui. Antes eram três leituras de até 500\n"
    "  // a cada 10 s por aba aberta: a varredura inteira, as abertas e as\n"
    "  // encerradas. A união é por id, então conversa nas duas leituras não\n"
    "  // duplica.\n"
    "  //\n"
    "  // `?arquivadas=1` lê também todas as encerradas, por páginas: é o botão\n"
    "  // \"Ver arquivadas\" da inbox e quem precisa do histórico (o detalhe do\n"
    "  // chamado e as métricas do WhatsApp). Só quando alguém pede.\n"
    "  var _TETO = 500;\n"
    "  var _comArquivadas = String((ctx.query && ctx.query.arquivadas) || \"\") === \"1\";\n"
    "  try { _juntar(await m.Conv.findMany({ status: \"open\" })); } catch (e) {}\n"
    "  if (_comArquivadas) {\n"
    "    for (var _pa = 0; _pa < 10; _pa++) {\n"
    "      var _loteF = [];\n"
    "      try { _loteF = (await m.Conv.findMany({ status: \"closed\", limit: _TETO, offset: _pa * _TETO })) || []; } catch (e) { break; }\n"
    "      _juntar(_loteF);\n"
    "      if (_loteF.length < _TETO) break;\n"
    "    }\n"
    "  } else {\n"
    "    try { _juntar(await m.Conv.findMany({ phase: \"resolvido\" })); } catch (e) {}\n"
    "  }\n"
)

# ── 3 e 4. Métricas e análise ───────────────────────────────────────────────
RAMO_SEM_MODEL_ANTIGO = "parcial: _metrica.parcial,"
RAMO_SEM_MODEL_NOVO = "parcial: false,"

METRICS_STATUS_ANTIGO = "  var STATUS = [\"open\", \"closed\"];\n"
METRICS_STATUS_NOVO = (
    "  // Só abertas (28/11/2026): a rota descarta toda encerrada logo no laço, e\n"
    "  // ler as 500 encerradas a cada 30 s não mudava número nenhum.\n"
    "  var STATUS = [\"open\"];\n"
    "  var _leituraFalhou = false;\n"
)
METRICS_CATCH_ANTIGO = "    try { lote = (await Conv.findMany({ status: STATUS[s] })) || []; } catch (e) { lote = []; }\n"
METRICS_CATCH_NOVO = "    try { lote = (await Conv.findMany({ status: STATUS[s] })) || []; } catch (e) { lote = []; _leituraFalhou = true; }\n"
# Sem nenhuma aberta, `rows` vazio é a resposta certa, não sinal de filtro
# recusado: a varredura de reserva só entra quando a leitura falhou.
METRICS_RESERVA_ANTIGA = "  if (!rows.length) {\n"
METRICS_RESERVA_NOVA = "  if (!rows.length && _leituraFalhou) {\n"
METRICS_RESPOSTA_ANTIGA = "    naoLidas: naoLidas, ultimoEventoEm: ultimoEventoEm,\n  });\n"
METRICS_RESPOSTA_NOVA = "    naoLidas: naoLidas, ultimoEventoEm: ultimoEventoEm, parcial: _metrica.parcial,\n  });\n"

ANALYTICS_RESPOSTA_ANTIGA = "    closeReasons: closeReasons,\n    agents: [],\n  });\n"
ANALYTICS_RESPOSTA_NOVA = "    closeReasons: closeReasons,\n    agents: [],\n    parcial: _metrica.parcial,\n  });\n"

TROCAS = {
    "GET /whatsapp": [
        (LISTA_COMENTARIO_ANTIGO, ""),
        (LISTA_LEITURA_ANTIGA, LISTA_LEITURA_NOVA),
    ],
    "GET /whatsapp/metrics": [
        (RAMO_SEM_MODEL_ANTIGO, RAMO_SEM_MODEL_NOVO),
        (METRICS_STATUS_ANTIGO, METRICS_STATUS_NOVO),
        (METRICS_CATCH_ANTIGO, METRICS_CATCH_NOVO),
        (METRICS_RESERVA_ANTIGA, METRICS_RESERVA_NOVA),
        (METRICS_RESPOSTA_ANTIGA, METRICS_RESPOSTA_NOVA),
    ],
    "GET /whatsapp/analytics": [
        (RAMO_SEM_MODEL_ANTIGO, RAMO_SEM_MODEL_NOVO),
        (ANALYTICS_RESPOSTA_ANTIGA, ANALYTICS_RESPOSTA_NOVA),
    ],
}
JA_APLICADO = {
    "GET /whatsapp": MARCA_LISTA,
    "GET /whatsapp/metrics": "var _leituraFalhou = false;",
    "GET /whatsapp/analytics": "    agents: [],\n    parcial: _metrica.parcial,\n",
}


def entrada_nova():
    codigo = open(FONTE, encoding="utf-8").read()
    return (
        CABECALHO_NOVO
        + "  {\n"
        + '    module: "whatsapp",\n'
        + f'    method: "{ROTA_NOVA[0]}",\n'
        + f'    path: "{ROTA_NOVA[1]}",\n'
        + '    authMode: "actor",\n'
        + "    webhookSecretName: null,\n"
        + "    requiredPermissions: [],\n"
        + '    source: "manual-agendador-arquivar-conversas",\n'
        + "    handler: compileController(" + json.dumps(codigo, ensure_ascii=False) + "),\n"
        + "  }\n"
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gravar", action="store_true")
    a = ap.parse_args()
    texto = open(ARQ, encoding="utf-8").read()
    erros, pedacos, fim, vistas = [], [], 0, set()

    for m in _ds.RE_ENTRADA.finditer(texto):
        met = re.search(r'method:\s*"([^"]+)"', m.group(1))
        cam = re.search(r'path:\s*"([^"]+)"', m.group(1))
        chave = f"{met.group(1)} {cam.group(1)}" if met and cam else None
        if chave == " ".join(ROTA_NOVA):
            vistas.add(chave)
            continue
        if chave not in TROCAS:
            continue
        if chave in vistas:
            erros.append(f"{chave}: aparece mais de uma vez")
            continue
        vistas.add(chave)
        enc = m.group(2)
        codigo = json.loads('"' + enc + '"')
        if JA_APLICADO[chave] in codigo:
            print(f"   {chave}: já aplicado")
            continue
        asc = "\\u00" in enc or "\\u2" in enc
        novo, esperado = enc, codigo
        for de, para in TROCAS[chave]:
            if esperado.count(de) != 1:
                erros.append(f"{chave}: âncora não é única ({esperado.count(de)}x): {de[:70]!r}")
                break
            novo = _ds.troca_codificada(novo, de, para, asc)
            esperado = esperado.replace(de, para)
            if novo is None:
                erros.append(f"{chave}: âncora codificada não casou: {de[:70]!r}")
                break
        else:
            if json.loads('"' + novo + '"') != esperado:
                erros.append(f"{chave}: a edição codificada não bate com a pretendida")
                continue
            if chave == "GET /whatsapp":
                sobra = [k for k in ("_varredura", "_porFiltro", "_aConsultar", "findMany({})) || []; } catch (e) {}\n  _juntar")
                         if k in esperado]
                if sobra:
                    erros.append(f"{chave}: sobrou {sobra}")
                    continue
            print(f"   {chave}: {len(TROCAS[chave])} trecho(s)")
            pedacos.append(texto[fim:m.start(2)])
            pedacos.append(novo)
            fim = m.end(2)

    faltam = set(TROCAS) - vistas
    if faltam:
        erros.append(f"rotas não achadas: {sorted(faltam)}")
    if erros:
        print("\n❌ nada foi gravado:")
        for e in erros:
            print("   " + e)
        sys.exit(1)
    pedacos.append(texto[fim:])
    saida = "".join(pedacos)

    if " ".join(ROTA_NOVA) in vistas:
        print(f"   {' '.join(ROTA_NOVA)}: já existe")
    else:
        # A rota entra no fim do array: o arquivo termina em "  }\n]\n".
        FIM = "\n  }\n]\n"
        if not saida.endswith(FIM) or saida.count(CABECALHO_NOVO) != 0:
            print("\n❌ nada foi gravado: o fim do arquivo de rotas não está no formato esperado")
            sys.exit(1)
        saida = saida[: -len(FIM)] + "\n  },\n" + entrada_nova() + "]\n"
        print(f"   {' '.join(ROTA_NOVA)}: rota nova")

    if not a.gravar:
        print("   (simulação — use --gravar)")
        return
    open(ARQ, "w", encoding="utf-8").write(saida)
    print("   gravado")


if __name__ == "__main__":
    main()
