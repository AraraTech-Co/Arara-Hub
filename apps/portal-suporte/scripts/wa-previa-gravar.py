#!/usr/bin/env python3
# =============================================================================
# Prévia guardada na conversa, fatia 1: gravar (30/11/2026).
#
# Desenho: SGC-CCODE/docs/portal-suporte/2026-11-30-desenho-previa-na-conversa.md
#
#   1. O bloco de scripts/wa-previa/previa.js entra no começo de cada rota que
#      grava mensagem, e cada ponto de gravação passa a gravar `previa`:
#        - POST /whatsapp/inbound: mensagem nova, robô (2), eco e união de
#          duplicatas;
#        - POST /whatsapp (envio) e POST /whatsapp/conversa/nova;
#        - POST /whatsapp/mensagem/:id/acao: editar e apagar ajustam a prévia
#          se ela for a mensagem mexida;
#        - POST /whatsapp/manutencao/unir-duplicatas: fica a prévia mais nova.
#   2. Rota nova 518 POST /whatsapp/manutencao/previas (fonte:
#      scripts/wa-previa/preencher.js), chamada de hora em hora pelo agendador,
#      preenche as conversas que já existem.
#
# A lista (GET /whatsapp) não muda nesta fatia.
#
#   python3 scripts/wa-previa-gravar.py            # simula
#   python3 scripts/wa-previa-gravar.py --gravar   # grava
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
BLOCO = open(os.path.join(RAIZ, "scripts", "wa-previa", "previa.js"), encoding="utf-8").read()
FONTE_NOVA = os.path.join(RAIZ, "scripts", "wa-previa", "preencher.js")

_spec = importlib.util.spec_from_file_location("_ds", os.path.join(RAIZ, "scripts", "desativado-sem-acesso.py"))
_ds = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ds)

MARCA = "// ── Prévia guardada na conversa (30/11/2026, scripts/wa-previa-gravar.py) ──"
assert BLOCO.startswith(MARCA + "\n")

ROTA_NOVA = ("POST", "/whatsapp/manutencao/previas")
CABECALHO_NOVO = "  // 518 whatsapp POST /whatsapp/manutencao/previas (escrita a mao, 30/11/2026)\n"

# (de, para, quantas vezes a âncora aparece)
BOT_CRIA = (
    '        await Msg.create({\n'
    '          id: "wam_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),\n'
    '          conversation_id: conv.id,\n'
    '          message_id: "bot_" + Date.now(),\n'
)
BOT_FIM = (
    '          created_at: new Date().toISOString(),\n'
    '        });\n'
    '      }\n'
    '    } catch (e) {}\n'
)

TROCAS = {
    "POST /whatsapp/inbound": [
        # eco: a linha do envio ganha o message_id do WhatsApp
        ("        sender_jid: body.sender_jid || _jaGravada.linha.sender_jid || null,\n"
         "      });\n"
         "      _casou = true;\n",
         "        sender_jid: body.sender_jid || _jaGravada.linha.sender_jid || null,\n"
         "      });\n"
         "      _casou = true;\n"
         "      await _ajustarPrevia(ctx, conv.id, _jaGravada.linha.id, { message_id: body.message_id || _jaGravada.linha.message_id });\n",
         1),
        # mensagem nova
        ("  if (!_casou && Msg && message) {\n"
         "    await Msg.create({\n",
         "  if (!_casou && Msg && message) {\n"
         "    var _criada = await Msg.create({\n",
         1),
        ("      media_type: body.media_type || body.mediaType || null,\n"
         "      timestamp: ts,\n"
         "      created_at: ts,\n"
         "    });\n"
         "  }\n",
         "      media_type: body.media_type || body.mediaType || null,\n"
         "      timestamp: ts,\n"
         "      created_at: ts,\n"
         "    });\n"
         "    await _gravarPrevia(ctx, conv.id, _previaDe(_criada));\n"
         "  }\n",
         1),
        # robô: texto e lista
        (BOT_CRIA, BOT_CRIA.replace("        await Msg.create({\n", "        var _botMsg = await Msg.create({\n"), 2),
        (BOT_FIM,
         '          created_at: new Date().toISOString(),\n'
         '        });\n'
         '        await _gravarPrevia(ctx, conv.id, _previaDe(_botMsg));\n'
         '      }\n'
         '    } catch (e) {}\n',
         2),
        # união de duplicatas na entrada: fica a prévia mais nova
        ("    if (!semTelefone && lid) {\n"
         "      for (var d = 0; d < abertas.length; d++) {\n",
         "    if (!semTelefone && lid) {\n"
         "      var _previaDaUniao = null;\n"
         "      for (var d = 0; d < abertas.length; d++) {\n",
         1),
        ('          var _CAMPOS_DA_CONVERSA = ["conversation_id", "conversationId"];\n'
         "          var _provaMsg",
         "          if (dup.previa && (!_previaDaUniao || _tsPrevia(dup.previa) > _tsPrevia(_previaDaUniao))) _previaDaUniao = dup.previa;\n"
         '          var _CAMPOS_DA_CONVERSA = ["conversation_id", "conversationId"];\n'
         "          var _provaMsg",
         1),
        ('          else await Conv.update(dup.id, { status: "closed", phase: "resolvido", unida_em: open.id, updated_at: ts });\n'
         "        } catch (e) {}\n"
         "      }\n",
         '          else await Conv.update(dup.id, { status: "closed", phase: "resolvido", unida_em: open.id, updated_at: ts });\n'
         "        } catch (e) {}\n"
         "      }\n"
         "      if (_previaDaUniao) await _gravarPrevia(ctx, open.id, _previaDaUniao);\n",
         1),
    ],
    "POST /whatsapp": [
        ("  var patch = {\n"
         "    updated_at: ts,\n"
         "    last_outbound_at: ts,\n",
         "  await _gravarPrevia(ctx, conversationId, _previaDe(saved));\n"
         "  var patch = {\n"
         "    updated_at: ts,\n"
         "    last_outbound_at: ts,\n",
         1),
    ],
    "POST /whatsapp/conversa/nova": [
        ("  try {\n"
         "    await Msg.create({\n"
         '      id: uid("wam"),\n'
         "      conversation_id: novaId,\n",
         "  try {\n"
         "    var _primeira = await Msg.create({\n"
         '      id: uid("wam"),\n'
         "      conversation_id: novaId,\n",
         1),
        ('      status: "sent",\n'
         "      created_at: agora,\n"
         "    });\n"
         "  } catch (e) {}\n",
         '      status: "sent",\n'
         "      created_at: agora,\n"
         "    });\n"
         "    await _gravarPrevia(ctx, novaId, _previaDe(_primeira));\n"
         "  } catch (e) {}\n",
         1),
    ],
    "POST /whatsapp/mensagem/:id/acao": [
        ("    await Msg.update(msg.id, { body: corpoNovo, editada: true, edicoes: edicoes });\n",
         "    await Msg.update(msg.id, { body: corpoNovo, editada: true, edicoes: edicoes });\n"
         "    await _ajustarPrevia(ctx, conv.id, msg.id, { body: corpoNovo, editada: true });\n",
         1),
        ("    await Msg.update(msg.id, { apagada: true, apagada_por: String(quem), apagada_em: agora });\n",
         "    await Msg.update(msg.id, { apagada: true, apagada_por: String(quem), apagada_em: agora });\n"
         "    await _ajustarPrevia(ctx, conv.id, msg.id, { apagada: true });\n",
         1),
    ],
    "POST /whatsapp/manutencao/unir-duplicatas": [
        ("    await Conv.update(alvo.id, patch);\n"
         "    plano[plano.length - 1].movidas = movidas;\n",
         "    // A conversa que fica recebe a prévia mais nova do grupo.\n"
         "    var _previaUniao = alvo.previa || null;\n"
         "    for (var s4 = 0; s4 < sobras.length; s4++) {\n"
         "      var _ps = sobras[s4].previa;\n"
         "      if (_ps && (!_previaUniao || _tsPrevia(_ps) > _tsPrevia(_previaUniao))) _previaUniao = _ps;\n"
         "    }\n"
         "    if (_previaUniao && _previaUniao !== alvo.previa) {\n"
         "      patch.previa = _previaUniao;\n"
         "      patch.previa_conferida_em = new Date().toISOString();\n"
         "    }\n"
         "    await Conv.update(alvo.id, patch);\n"
         "    plano[plano.length - 1].movidas = movidas;\n",
         1),
    ],
}


def entrada_nova():
    codigo = BLOCO + "\n" + open(FONTE_NOVA, encoding="utf-8").read()
    return (
        CABECALHO_NOVO
        + "  {\n"
        + '    module: "whatsapp",\n'
        + f'    method: "{ROTA_NOVA[0]}",\n'
        + f'    path: "{ROTA_NOVA[1]}",\n'
        + '    authMode: "actor",\n'
        + "    webhookSecretName: null,\n"
        + "    requiredPermissions: [],\n"
        + '    source: "manual-agendador-previas",\n'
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
        codigo = json.loads('"' + m.group(2) + '"')
        if MARCA in codigo:
            print(f"   {chave}: já aplicado")
            continue
        esperado = codigo
        for de, para, vezes in TROCAS[chave]:
            if esperado.count(de) != vezes:
                erros.append(f"{chave}: âncora aparece {esperado.count(de)}x, esperado {vezes}x: {de[:70]!r}")
                break
            esperado = esperado.replace(de, para)
        else:
            # O bloco entra no começo do literal: só declarações, nada roda.
            esperado = BLOCO + "\n" + esperado
            asc = "\\u00" in m.group(2) or "\\u2" in m.group(2)
            novo = json.dumps(esperado, ensure_ascii=asc)[1:-1]
            if json.loads('"' + novo + '"') != esperado:
                erros.append(f"{chave}: a edição codificada não bate com a pretendida")
                continue
            print(f"   {chave}: {sum(v for _, _, v in TROCAS[chave])} trecho(s) + o bloco")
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
