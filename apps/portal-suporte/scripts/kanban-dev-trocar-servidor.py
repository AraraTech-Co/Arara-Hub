#!/usr/bin/env python3
# =============================================================================
# Kanban Dev — trocar o servidor de teste de um card já em teste.
#
# O PRELÚDIO VEM DA 393 (mover), LITERALMENTE: mesma identidade, permissão e
# lista de servidores. Escrever de novo criaria cópia da lista.
#
#   python3 scripts/kanban-dev-trocar-servidor.py            # simula
#   python3 scripts/kanban-dev-trocar-servidor.py --sync-routes
# =============================================================================

import json
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(
    AQUI, "..", "..", "..", "packages", "api", "src", "apps", "portal-suporte",
    "routes.generated.ts"))
MARCA_393 = "// 393 tickets POST /dev/tickets/:id/mover"
MARCA = "scripts/kanban-dev-trocar-servidor.py"
CAMINHO = "/dev/tickets/:id/servidor-teste"

CORPO = r'''
async function handler(ctx) {
  var Ticket = ctx.models.Ticket;
  var Log = ctx.models.ActivityLog;
  if (!Ticket) return ctx.reply.status(500).send({ error: "Model Ticket missing" });

  var eu = await _perfilDe(ctx);
  if (!eu.servico && eu.nivel < _RANK.developer) {
    return ctx.reply.status(403).send({ error: "Mover card do quadro Dev exige nível developer" });
  }

  var id = ctx.params.id;
  var body = ctx.body || {};
  var card = await Ticket.findById(id);
  if (!card) return ctx.reply.status(404).send({ error: "Ticket not found" });
  if (String(card.quadro || "suporte") !== "dev") {
    return ctx.reply.status(400).send({ error: "Este card não é do quadro Dev" });
  }

  if (!STATUS_TRAVAM_TESTE[String(card.status || "")]) {
    return ctx.reply.status(400).send({
      error: "O servidor de teste só pode ser trocado com o card em Pronto p/ Teste ou Em Testes",
    });
  }

  var novo = String(body.environment || "").trim();
  if (!novo || SERVIDORES_TESTE.indexOf(novo) < 0) {
    return ctx.reply.status(400).send({
      error: "Informe o servidor de teste",
    });
  }

  var atual = String(card.environment || "");
  if (novo === atual) {
    return ctx.reply.send({ success: true, data: card, mudou: false });
  }

  var outros = (await Ticket.findMany({ environment: novo, limit: 500 })) || [];
  for (var i = 0; i < outros.length; i++) {
    var o = outros[i];
    if (String(o.id) === String(id)) continue;
    if (String(o.quadro || "suporte") !== "dev") continue;
    if (!STATUS_TRAVAM_TESTE[String(o.status || "")]) continue;
    if (String(o.environment || "") !== novo) continue;
    return ctx.reply.status(400).send({
      error: "O servidor de teste '" + novo + "' já está em uso pelo card "
        + (o.ticket_number || o.id) + " (" + String(o.status) + ")",
    });
  }

  var agora = new Date().toISOString();
  var row = await Ticket.update(id, { environment: novo, updated_at: agora });

  try {
    if (Log) {
      await Log.create({
        ticket_id: id, user_id: eu.id,
        action: "status_changed",
        details: { campo: "environment", from: atual || null, to: novo, origem: "kanban_dev_servidor_teste" },
        created_at: agora, visible_to_client: false,
      });
    }
  } catch (e) {}

  return ctx.reply.send({ success: true, data: row || Object.assign({}, card, { environment: novo }), mudou: true });
}
'''


def literal_393(texto):
    at = texto.index(MARCA_393)
    abre = texto.index("compileController(", at)
    i = texto.index('"', abre)
    j = i + 1
    while True:
        if texto[j] == "\\":
            j += 2
            continue
        if texto[j] == '"':
            break
        j += 1
    return json.loads(texto[i:j + 1])


def pedacos(cod393):
    """Prelúdio e guarda de sessão, recortados do literal da 393."""
    corte = cod393.index("async function handler(ctx) {")
    prel = cod393[:corte]
    marca_guarda = "// ── Guarda de sessão"
    if cod393.count(marca_guarda) != 1:
        raise SystemExit(f"! a marca da guarda aparece {cod393.count(marca_guarda)}x na 393")
    guarda = cod393[cod393.index(marca_guarda):]
    for exigido in ("var SERVIDORES_TESTE", "var STATUS_TRAVAM_TESTE",
                    "async function _perfilDe", "var _RANK"):
        if exigido not in prel:
            raise SystemExit(f"! o prelúdio da 393 não tem {exigido!r}")
    if "_gsComSessao" not in guarda or "module.exports" not in guarda:
        raise SystemExit("! a guarda recortada não exporta o handler embrulhado")
    if "async function handler" in guarda:
        raise SystemExit("! o recorte da guarda levou o handler da 393")
    return prel, guarda


def entrada(cod):
    return (
        '  // 511 tickets PATCH %s (%s)\n'
        '  {\n'
        '    module: "tickets",\n'
        '    method: "PATCH",\n'
        '    path: "%s",\n'
        '    authMode: "actor",\n'
        '    webhookSecretName: null,\n'
        '    requiredPermissions: [],\n'
        '    source: "%s",\n'
        '    handler: compileController(%s),\n'
        '  }'
    ) % (CAMINHO, MARCA, CAMINHO, MARCA, json.dumps(cod))


def main():
    sync = "--sync-routes" in sys.argv
    texto = open(ROTAS, encoding="utf-8").read()
    total = texto.count('\n    method: "')

    # Remove rota antiga servidor-hml ou regrava servidor-teste
    for marca_antiga in (MARCA, "servidor-hml"):
        if marca_antiga not in texto:
            continue
        # Acha o comentário da entrada PATCH
        candidatos = []
        for prefixo in (
            "  // 511 tickets PATCH /dev/tickets/:id/servidor-teste",
            "  // 511 tickets PATCH /dev/tickets/:id/servidor-hml",
        ):
            if prefixo in texto:
                candidatos.append(texto.index(prefixo))
        if not candidatos and MARCA in texto:
            # fallback: qualquer // 511 com a marca
            i0 = texto.find("  // 511 tickets PATCH")
            while i0 >= 0:
                bloco_fim = texto.find("\n  }", i0)
                if bloco_fim < 0:
                    break
                pedaco = texto[i0:bloco_fim]
                if marca_antiga in pedaco or "servidor-hml" in pedaco or "servidor-teste" in pedaco:
                    candidatos.append(i0)
                    break
                i0 = texto.find("  // 511 tickets PATCH", i0 + 1)
        for i in sorted(set(candidatos), reverse=True):
            print("   = rota já registrada — regravando")
            com_virgula = texto.find("\n  },\n", i)
            ultima = texto.find("\n  }\n]", i)
            if ultima >= 0 and (com_virgula < 0 or ultima < com_virgula):
                bloco = texto[i:ultima + len("\n  }\n")]
                if bloco.count('\n    method: "') != 1:
                    raise SystemExit("! o recorte da rota antiga pegaria mais de uma entrada")
                antes = texto[:i]
                if not antes.endswith("  },\n"):
                    raise SystemExit(f"! o elemento anterior não termina em vírgula: {antes[-20:]!r}")
                texto = antes[: -len("  },\n")] + "  }\n" + texto[ultima + len("\n  }\n"):]
            else:
                j = com_virgula + len("\n  },\n")
                if texto[i:j].count('\n    method: "') != 1:
                    raise SystemExit("! o recorte da rota antiga pegaria mais de uma entrada")
                texto = texto[:i] + texto[j:]
            total = texto.count('\n    method: "')
            break

    prel, guarda = pedacos(literal_393(texto))
    cod = prel + CORPO.lstrip("\n") + "\n" + guarda
    if cod.count("var SERVIDORES_TESTE") != 1:
        raise SystemExit("! a lista de servidores apareceria mais de uma vez")
    if "STATUS_TRAVAM_TESTE[String(card.status" not in cod:
        raise SystemExit("! a conferência de coluna não entrou")
    if cod.index("_perfilDe(ctx)") > cod.index("Ticket.update(id,"):
        raise SystemExit("! a permissão ficaria depois da gravação")

    fim = "\n  }\n]"
    if texto.count(fim) != 1:
        raise SystemExit(f"! o fecho do array aparece {texto.count(fim)}x")
    fecha = texto.rindex(fim)
    novo = texto[:fecha] + "\n  },\n" + entrada(cod) + "\n]" + texto[fecha + len(fim):]
    if novo.count('\n    method: "') != total + 1:
        raise SystemExit(f"! o total ficou {novo.count(chr(10) + '    method: ')}, esperado {total + 1}")

    if not sync:
        print(f"   → registraria PATCH {CAMINHO} ({len(cod)} chars)")
        print(f"   → {total} → {total + 1} rotas")
        print("\n   (simulação — use --sync-routes)")
        return
    open(ROTAS, "w", encoding="utf-8").write(novo)
    print(f"→ PATCH {CAMINHO} registrada ({total} → {total + 1} rotas)")


if __name__ == "__main__":
    main()
