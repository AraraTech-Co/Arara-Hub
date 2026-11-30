#!/usr/bin/env python3
# =============================================================================
# Mutação de wa-previa-gravar.test.js e agendador-interno.test.js (30/11/2026):
# prévia guardada na conversa, fatia 1.
#
# Cada mutante morre NA ASSERÇÃO QUE O NOMEIA; morrer em outra ou por exceção
# não conta, e âncora que não casa uma vez só é NÃO APLICOU e reprova. Os do
# servidor mexem no literal de UMA rota, achada por método+caminho, no texto
# decodificado.
#
# Roda com: python3 mutar-wa-previa-gravar.py
# =============================================================================

import io, json, os, re, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
API = os.path.abspath(os.path.join(PS, "..", "..", "packages", "api", "src", "apps", "portal-suporte"))
ROTAS = os.path.join(API, "routes.generated.ts")
AGENDADOR = os.path.join(API, "agendador.ts")
T = os.path.join(AQUI, "wa-previa-gravar.test.js")
TA = os.path.join(AQUI, "agendador-interno.test.js")
RE_ENTRADA = re.compile(
    r'\{\s*\n((?:(?!handler:)[\s\S]){0,900}?)handler: compileController\("((?:[^"\\]|\\.)*)"\)')
ENT = "POST /whatsapp/inbound"
ENV = "POST /whatsapp"
NOVA = "POST /whatsapp/conversa/nova"
ACAO = "POST /whatsapp/mensagem/:id/acao"
UNIR = "POST /whatsapp/manutencao/unir-duplicatas"
PRE = "POST /whatsapp/manutencao/previas"


def no_literal(chave, de, para):
    def aplicar(texto):
        metodo, caminho = chave.split(" ", 1)
        for m in RE_ENTRADA.finditer(texto):
            met = re.search(r'method:\s*"([^"]+)"', m.group(1))
            cam = re.search(r'path:\s*"([^"]+)"', m.group(1))
            if not (met and cam and met.group(1) == metodo and cam.group(1) == caminho):
                continue
            codigo = json.loads('"' + m.group(2) + '"')
            if codigo.count(de) != 1:
                return None
            return texto[:m.start(2)] + json.dumps(codigo.replace(de, para))[1:-1] + texto[m.end(2):]
        return None
    return aplicar


def no_texto(de, para):
    return lambda texto: texto.replace(de, para) if texto.count(de) == 1 else None


MUTANTES = [
    # ── os auxiliares (lidos do contexto da 485) ───────────────────────────
    ("previa-com-anexo", ROTAS, no_literal(ENT,
        "    timestamp: m.timestamp || m.created_at || m.createdAt || null,\n  };",
        "    timestamp: m.timestamp || m.created_at || m.createdAt || null,\n    media_data: m.media_data || null,\n  };"), T,
     "a prévia leva os campos de last_message, sem o anexo"),
    ("previa-sem-corte", ROTAS, no_literal(ENT,
        'body: String(m.body || "").slice(0, _PREVIA_MAX_TEXTO),', 'body: String(m.body || ""),'), T,
     "com o texto cortado em 300"),
    ("volta-para-antiga", ROTAS, no_literal(ENT,
        "    if (atual && atual.previa && _tsPrevia(previa) < _tsPrevia(atual.previa)) return false;\n", ""), T,
     "não volta para uma mensagem mais antiga"),
    ("mesma-hora-nao-grava", ROTAS, no_literal(ENT,
        "_tsPrevia(previa) < _tsPrevia(atual.previa)", "_tsPrevia(previa) <= _tsPrevia(atual.previa)"), T,
     "e a da mesma hora também"),
    ("releitura-falha-desiste", ROTAS, no_literal(ENT,
        "try { atual = await Cv.findById(String(convId)); } catch (e) { atual = null; }",
        "try { atual = await Cv.findById(String(convId)); } catch (e) { return false; }"), T,
     "releitura que falha: grava assim mesmo"),
    ("gravar-lanca", ROTAS, no_literal(ENT,
        "    await Cv.update(String(convId), { previa: previa, previa_conferida_em: new Date().toISOString() });\n    return true;\n  } catch (e) { return false; }",
        "    await Cv.update(String(convId), { previa: previa, previa_conferida_em: new Date().toISOString() });\n    return true;\n  } catch (e) { throw e; }"), T,
     "gravação que falha devolve false e não lança"),
    ("ajuste-em-qualquer-mensagem", ROTAS, no_literal(ENT,
        " || String(atual.previa.id) !== String(msgId)", ""), T,
     "ajuste de outra mensagem não mexe"),
    ("ajuste-sem-corte", ROTAS, no_literal(ENT,
        '    nova.body = String(nova.body || "").slice(0, _PREVIA_MAX_TEXTO);\n', ""), T,
     "o texto ajustado também é cortado em 300"),
    # ── os pontos de gravação ──────────────────────────────────────────────
    ("entrada-sem-previa", ROTAS, no_literal(ENT,
        "    await _gravarPrevia(ctx, conv.id, _previaDe(_criada));\n", ""), T,
     "entrada: a mensagem do cliente vira a prévia"),
    ("entrada-previa-antes-de-gravar", ROTAS, no_literal(ENT,
        "  if (!_casou && Msg && message) {\n    var _criada = await Msg.create({\n",
        "  if (!_casou && Msg && message) {\n    await _gravarPrevia(ctx, conv.id, { id: 'adiantada', body: message, timestamp: ts });\n    var _criada = await Msg.create({\n"), T,
     "entrada: mensagem que falhou ao gravar não vira prévia"),
    ("eco-sem-ajuste", ROTAS, no_literal(ENT,
        "      await _ajustarPrevia(ctx, conv.id, _jaGravada.linha.id, { message_id: body.message_id || _jaGravada.linha.message_id });\n", ""), T,
     "eco: a prévia ganha o id do WhatsApp"),
    ("robo-texto-sem-previa", ROTAS, no_literal(ENT,
        "          body: texto,\n          timestamp: new Date().toISOString(),\n          created_at: new Date().toISOString(),\n        });\n        await _gravarPrevia(ctx, conv.id, _previaDe(_botMsg));\n",
        "          body: texto,\n          timestamp: new Date().toISOString(),\n          created_at: new Date().toISOString(),\n        });\n"), T,
     "robô em texto: a resposta automática vira a prévia"),
    ("robo-lista-sem-previa", ROTAS, no_literal(ENT,
        '          body: resumo.join("\\n"),\n          timestamp: new Date().toISOString(),\n          created_at: new Date().toISOString(),\n        });\n        await _gravarPrevia(ctx, conv.id, _previaDe(_botMsg));\n',
        '          body: resumo.join("\\n"),\n          timestamp: new Date().toISOString(),\n          created_at: new Date().toISOString(),\n        });\n'), T,
     "robô em lista: a resposta automática vira a prévia"),
    ("uniao-na-entrada-sem-previa", ROTAS, no_literal(ENT,
        "      if (_previaDaUniao) await _gravarPrevia(ctx, open.id, _previaDaUniao);\n", ""), T,
     "união na entrada: a conversa que fica recebe a prévia mais nova"),
    ("envio-sem-previa", ROTAS, no_literal(ENV,
        "  await _gravarPrevia(ctx, conversationId, _previaDe(saved));\n", ""), T,
     "envio: a mensagem enviada vira a prévia"),
    ("nova-sem-previa", ROTAS, no_literal(NOVA,
        "    await _gravarPrevia(ctx, novaId, _previaDe(_primeira));\n", ""), T,
     "conversa nova: nasce com a primeira mensagem como prévia"),
    ("editar-sem-ajuste", ROTAS, no_literal(ACAO,
        "    await _ajustarPrevia(ctx, conv.id, msg.id, { body: corpoNovo, editada: true });\n", ""), T,
     "editar a mensagem da prévia: a prévia mostra o texto novo"),
    ("apagar-sem-ajuste", ROTAS, no_literal(ACAO,
        "    await _ajustarPrevia(ctx, conv.id, msg.id, { apagada: true });\n", ""), T,
     "apagar a mensagem da prévia: a prévia fica marcada como apagada"),
    ("uniao-manual-qualquer-previa", ROTAS, no_literal(UNIR,
        "      if (_ps && (!_previaUniao || _tsPrevia(_ps) > _tsPrevia(_previaUniao))) _previaUniao = _ps;\n",
        "      if (_ps) _previaUniao = _ps;\n"), T,
     "e mantém a própria quando ela é a mais nova"),
    ("uniao-manual-sem-previa", ROTAS, no_literal(UNIR,
        "      patch.previa = _previaUniao;\n", ""), T,
     "união manual: a conversa que fica recebe a prévia mais nova"),
    # ── a rota 518 ─────────────────────────────────────────────────────────
    ("preencher-sem-prova", ROTAS, no_literal(PRE,
        "if (!_souOAgendador(ctx)) return ctx.reply.status(401).send();", "if (false) return ctx.reply.status(401).send();"), T,
     "preencher: sem a prova de origem, 401"),
    ("preencher-fora-de-ordem", ROTAS, no_literal(PRE,
        '[{ status: "open" }, { phase: "resolvido" }, { phase: "arquivada" }, { status: "closed" }]',
        '[{ status: "closed" }, { status: "open" }, { phase: "resolvido" }, { phase: "arquivada" }]'), T,
     "preencher: abertas, depois resolvidas"),
    ("preencher-com-anexo", ROTAS, no_literal(PRE,
        'limit: 1, mascararCampos: ["media_data"] }', "limit: 1 }"), T,
     "cada busca pede uma mensagem, sem o anexo"),
    ("preencher-sem-limite", ROTAS, no_literal(PRE,
        "{ conversation_id: alvo.id, limit: 1, ", "{ conversation_id: alvo.id, "), T,
     "cada busca pede uma mensagem, sem o anexo"),
    ("preencher-sem-mensagem-nao-marca", ROTAS, no_literal(PRE,
        "      if (agora && agora.previa_conferida_em) continue;\n",
        "      if (agora && agora.previa_conferida_em) continue;\n      if (!ultima) continue;\n"), T,
     "conversa sem mensagem fica com previa null e a marca"),
    ("preencher-refaz", ROTAS, no_literal(PRE,
        "      if (c.previa_conferida_em) continue;\n", ""), T,
     "rodar de novo não refaz nada"),
    ("preencher-sem-teto", ROTAS, no_literal(PRE,
        "candidatas.slice(0, _PRE_TETO_POR_VEZ)", "candidatas.slice(0)"), T,
     "preencher: no máximo 30 por chamada"),
    ("preencher-falha-marca", ROTAS, no_literal(PRE,
        "    } catch (e) { falhas++; continue; }\n", "    } catch (e) { falhas++; }\n"), T,
     "preencher: leitura que falha não marca a conversa"),
    ("preencher-atropela", ROTAS, no_literal(PRE,
        "      if (agora && agora.previa_conferida_em) continue;\n", ""), T,
     "não é sobrescrita"),
    ("preencher-mexe-no-updated_at", ROTAS, no_literal(PRE,
        "        previa_conferida_em: new Date().toISOString(),\n      });",
        "        previa_conferida_em: new Date().toISOString(),\n        updated_at: new Date().toISOString(),\n      });"), T,
     "o updated_at não muda"),
    # ── o agendador ────────────────────────────────────────────────────────
    ("agendador-nao-preenche", AGENDADOR, no_texto(
        "            const r = await chamar(ROTA_PREVIAS, {})\n", "            const r = null as unknown\n"), TA,
     "passada uma hora, o tick chama o preenchimento das prévias"),
    ("agendador-previas-sem-carimbo", AGENDADOR, no_texto(
        "          ultimaPrevia = Date.now()\n", ""), TA,
     "nem preenche de novo"),
    ("agendador-previas-sem-log", AGENDADOR, no_texto(
        "              app.log.info(d, '[agendador] prévias das conversas preenchidas')\n", ""), TA,
     "e deixa no log quantas preencheu"),
    ("agendador-previas-falha-muda", AGENDADOR, no_texto(
        "            app.log.error({ err }, '[agendador] preenchimento das prévias falhou')\n", ""), TA,
     "e a falha do preenchimento também vai para o log"),
    ("agendador-previas-dentro-do-arquivar", AGENDADOR, no_texto(
        "            app.log.error({ err }, '[agendador] arquivamento das conversas falhou')\n          }\n        }\n        // Mesmo jeito do arquivamento",
        "            app.log.error({ err }, '[agendador] arquivamento das conversas falhou')\n            throw err\n          }\n        }\n        // Mesmo jeito do arquivamento"), TA,
     "a falha do arquivamento não impede o preenchimento"),
]


def roda(teste):
    try:
        r = subprocess.run(["node", teste], cwd=AQUI, capture_output=True, text=True, timeout=120)
        s = r.stdout + r.stderr
    except subprocess.TimeoutExpired:
        return ["<tempo esgotado>"]
    out = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    if "todos os casos passaram" not in s and not out:
        out.append("<excecao no teste>")
    return out


arquivos = sorted({m[1] for m in MUTANTES})
bases = {p: io.open(p, encoding="utf-8").read() for p in arquivos}
for t in (T, TA):
    if roda(t):
        sys.exit("! base ja reprova: " + os.path.basename(t))
print("base limpa\n")
vivos, pulados = [], []
for nome, arq, aplicar, teste, esperada in MUTANTES:
    texto = bases[arq]
    novo = aplicar(texto)
    if novo is None or novo == texto:
        pulados.append(nome); continue
    io.open(arq, "w", encoding="utf-8").write(novo)
    try:
        fs = roda(teste)
    finally:
        io.open(arq, "w", encoding="utf-8").write(texto)
    casou = [f for f in fs if esperada in f]
    print(("MORTO  " if casou else "VIVO   ") + nome +
          ("  -> " + casou[0] if casou else f"  (esperava {esperada!r}; falhou: {fs[:3]})"))
    if not casou:
        vivos.append(nome)

print(f"\n{len(MUTANTES) - len(vivos) - len(pulados)}/{len(MUTANTES)} mortos")
for n in pulados:
    print(f"  NAO APLICOU {n}")
for p, texto in bases.items():
    if io.open(p, encoding="utf-8").read() != texto:
        sys.exit("! nao restaurei " + p)
print("arquivos restaurados byte a byte")
if vivos or pulados:
    sys.exit(1)
