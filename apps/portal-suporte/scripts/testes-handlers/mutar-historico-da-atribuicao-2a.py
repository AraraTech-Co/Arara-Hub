#!/usr/bin/env python3
# Mutação de historico-da-atribuicao-2a.test.js: cada mutante morre NA ASSERÇÃO QUE
# O NOMEIA; os de status, em CADA uma das duas rotas, uma de cada vez.
# Roda com: python3 mutar-historico-da-atribuicao-2a.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, "..", "..", "app"))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TESTE = os.path.join(AQUI, "historico-da-atribuicao-2a.test.js")
SESSAO = "actor || (await _sessaoDoPortal(ctx))"
LOTE = [
    ("grava-sempre", "if (_de !== _para) {", "if (true) {", "repetir não grava"),
    ("nunca-grava", "if (_de !== _para) {", "if (false) {", "troca grava"),
    ("toda-acao", "    if (action === \"assign\") {\n      var _atual", "    if (true) {\n      var _atual", "archive não grava"),
    ("so-uma-grafia", "_atual = ticket.assigned_to || ticket.assignedTo", "_atual = ticket.assigned_to", "outra grafia"),
    ("vazio-nao-e-ninguem", "var _para = patch.assigned_to ? String(patch.assigned_to) : null", "var _para = patch.assigned_to", "retirar de vazio não grava undefined"),
    ("anterior-perdido", "from_user_id: _de", "from_user_id: null", "troca grava"),
    ("novo-perdido", "to_user_id: _para", "to_user_id: null", "troca grava"),
    ("chamado-errado", "ticket_id: String(id)", "ticket_id: ids[0]", "100 chamados"),
    ("autor-so-login", SESSAO, "actor", "autor pela sessão"),
    ("autor-destinatario", SESSAO, "actor || _para", "autor pela sessão"),
    ("autor-sessao-na-frente", SESSAO, "(await _sessaoDoPortal(ctx)) || actor", "com login vale"),
    ("autor-relido", "if (_autor === undefined) _autor", "_autor", "100 chamados leem"),
    ("autor-muda-evento", "const actor = (ctx.user && (ctx.user.id || ctx.user.userId)) || null;", "const actor = (ctx.user && (ctx.user.id || ctx.user.userId)) || (await _sessaoDoPortal(ctx));", "autor pela sessão, e o evento"),
    ("sem-motivo", "reason: \"Atribuição em lote\"", "reason: null", "motivo e hora"),
    ("hora-errada", "changed_at: now", "changed_at: new Date(0).toISOString()", "motivo e hora"),
    ("campo-faltando", "            changed_at: now,\n", "", "sete campos"),
    ("tipo-recusado", "from_user_id: _de", "from_user_id: 7", "troca grava"),
    ("falha-calada", "historicoFalhas += 1", "historicoFalhas += 0", "falha do histórico conta"),
    ("falha-nao-acumula", "historicoFalhas += 1", "historicoFalhas = 1", "falha do histórico conta"),
    ("falha-derruba", "catch (e) { historicoFalhas += 1; }", "catch (e) { throw e; }", "falha do histórico conta"),
    ("avisa-sempre", "ctx.reply.send(historicoFalhas\n", "ctx.reply.send(true\n", "a resposta não muda"),
    ("antes-de-salvar", "    await Ticket.update(id, patch);\n", "    await ctx.models.OwnerHistory.create({ ticket_id: String(id) });\n    await Ticket.update(id, patch);\n", "só o que foi salvo"),
    ("regrava", "    updated += 1;\n", "    updated += 1;\n    await Ticket.update(id, {});\n", "uma gravação do chamado"),
]
STATUS = [
    ("grava-sempre", "if (patch.assigned_to !== undefined && _de !== _para)", "if (true)", "resolver mantendo não grava"),
    ("sem-checar-patch", "if (patch.assigned_to !== undefined && _de !== _para)", "if (_de !== _para)", "resolver mantendo não grava"),
    ("nunca-grava", "if (patch.assigned_to !== undefined && _de !== _para)", "if (false)", "resolver tirando grava"),
    ("anterior-perdido", "from_user_id: _de", "from_user_id: null", "resolver tirando grava"),
    ("novo-perdido", "to_user_id: _para", "to_user_id: null", "reabrir devolvendo"),
    ("so-uma-grafia", "var prevAssignee = ticket.assigned_to || ticket.assignedTo || null", "var prevAssignee = ticket.assigned_to || null", "outra grafia"),
    ("chamado-errado", "ticket_id: String(id),\n        from", "ticket_id: String(ticket.ticket_number),\n        from", "resolver tirando grava"),
    ("autor-so-login", SESSAO, "actor", "autor pela sessão"),
    ("autor-sessao-na-frente", SESSAO, "(await _sessaoDoPortal(ctx)) || actor", "com login vale"),
    ("autor-muda-evento", "var actor = (ctx.user && (ctx.user.id || ctx.user.userId)) || null;", "var actor = (ctx.user && (ctx.user.id || ctx.user.userId)) || (await _sessaoDoPortal(ctx));", "autor pela sessão, e o evento"),
    ("motivo-trocado", "reason: _para ?", "reason: !_para ?", "reabrir tem o motivo"),
    ("motivo-fixo", "reason: _para ?", "reason: true ?", "motivo e hora"),
    ("hora-errada", "        changed_at: now,\n", "        changed_at: new Date(0).toISOString(),\n", "motivo e hora"),
    ("campo-faltando", "        changed_at: now,\n", "", "sete campos"),
    ("tipo-recusado", "from_user_id: _de", "from_user_id: 7", "resolver tirando grava"),
    ("falha-calada", "catch (e) { _historicoFalhou = true; }", "catch (e) {}", "falha do histórico (recusa)"),
    ("falha-nao-sai", "historicoFalhou: _historicoFalhou", "historicoFalhou: false", "falha do histórico (sem o model)"),
    ("falha-sem-linha", "{ success: true, data: result.data, historico_gravado: false }", "{ success: true, data: {}, historico_gravado: false }", "falha do histórico (recusa)"),
    ("avisa-sempre", "ctx.reply.send(result.historicoFalhou\n", "ctx.reply.send(true\n", "a resposta não muda"),
    ("antes-de-salvar", "  var row = await Ticket.update(id, patch);\n", "  await ctx.models.OwnerHistory.create({ ticket_id: String(id) });\n  var row = await Ticket.update(id, patch);\n", "chamado que não salvou"),
    ("regrava", "  var _historicoFalhou = false;\n", "  var _historicoFalhou = false; await Ticket.update(id, {});\n", "uma gravação do chamado"),
    ("devolve-sempre", "!isResolved && wasResolved && !prevAssignee && Log", "!isResolved && wasResolved && Log", "reabrir com responsável"),
    ("sem-trava-dev", "String(ticket.quadro || \"suporte\") === \"dev\") {", "false) {", "card do quadro Dev"),
]
ESCALAR = [
    ("grava-repetida", "if (String(fromUserId || \"\") !== String(toUserId)) {", "if (true) {", "repetir a pessoa"),
    ("nunca-grava", "if (String(fromUserId || \"\") !== String(toUserId)) {", "if (false) {", "grava como antes"),
    ("autor-destinatario", "changed_by_id: (ctx.user && (ctx.user.id || ctx.user.userId)) || (await _sessaoDoPortal(ctx))", "changed_by_id: actor", "autor pela sessão"),
    ("autor-sessao-na-frente", "changed_by_id: (ctx.user && (ctx.user.id || ctx.user.userId)) || (await _sessaoDoPortal(ctx))", "changed_by_id: (await _sessaoDoPortal(ctx)) || ctx.user.id", "com login vale"),
    ("autor-muda-aviso", "ctx.user.userId)) || toUserId;", "ctx.user.userId)) || (await _sessaoDoPortal(ctx));", "evento e sino não mudam"),
    ("anterior-perdido", "from_user_id: fromUserId", "from_user_id: null", "grava como antes"),
    ("sem-motivo", "        reason: reason,\n        changed_at", "        reason: null,\n        changed_at", "motivo e hora"),
    ("falha-calada", "catch (e) { _historicoFalhou = true; }", "catch (e) {}", "falha do histórico mantém a escalação e avisa quebra"),
    ("model-opcional", "      await OH.create({", "      if (OH) await OH.create({", "avisa semModel"),
    ("falha-derruba", "catch (e) { _historicoFalhou = true; }", "catch (e) { throw e; }", "falha do histórico mantém"),
    ("avisa-sempre", "ctx.reply.send(_historicoFalhou\n", "ctx.reply.send(true\n", "resposta de sempre"),
]
A, K, C = "lib/tickets/atribuicao.ts", "_components/kanban/kanban-board.tsx", "_components/tickets/ticket-actions-card.tsx"
TELAS = [
    ("lote-mudo", A, "if (n <= 0) return null", "return null", "lote: o aviso conta"),
    ("lote-zero-avisa", A, "if (n <= 0) return null", "", "lote: o aviso conta"),
    ("lote-sem-plural", A, "return n === 1", "return true", "lote: o aviso conta"),
    ("avisa-tudo", A, "if (!historicoFalhou(resposta)) return false", "", "avisa só na falha"),
    ("avisa-sem-dizer", A, "  toast({ title: AVISO_SEM_HISTORICO, variant: 'destructive' })\n", "", "com o mesmo texto"),
    ("quadro-lote", K, "description: avisoLote, ", "description: '', ", "quadro: lote avisa"),
    ("quadro-status", K, "avisarSemHistorico(await ticketsApi.patchStatus(id, { status: value }), toast)", "await ticketsApi.patchStatus(id, { status: value })", "três caminhos"),
    ("quadro-arrasto", K, "avisarSemHistorico(await ticketsApi.patchStatus(draggedId, { status: stage.id }), toast)", "await ticketsApi.patchStatus(draggedId, { status: stage.id })", "três caminhos"),
    ("quadro-resolver", K, "if (!avisarSemHistorico(resposta, toast)) toast({", "toast({", "quadro: resolver"),
    ("ficha-status", C, "avisarSemHistorico(await ticketsApi.patchStatus(ticket.id, { status: coluna.statusPadrao }), toast)", "await ticketsApi.patchStatus(ticket.id, { status: coluna.statusPadrao })", "ficha: os dois"),
    ("ficha-escalar", C, "if (!avisarSemHistorico(resposta, toast)) toast(", "toast(", "ficha: escalar"),
    ("tabela", "_components/admin/all-tickets-table.tsx", "avisarSemHistorico(await", "void (await", "tabela all"),
    ("tabela-publica", "_components/admin/public-tickets-table.tsx", "avisarSemHistorico(await", "void (await", "tabela public"),
    ("id-cru", "_components/tickets/ticket-timeline.tsx", "if (evt.action === 'ticket_assigned') return null", "if (evt.action === 'ticket_assigned') return String(d.assigned_to)", "evento do lote"),
]


def roda():
    r = subprocess.run(["node", TESTE], cwd=AQUI, capture_output=True, text=True, timeout=60)
    s = r.stdout + r.stderr
    f = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    return f if f or "todos os casos passaram" in s else ["<exceção>"]


def prova(nome, arq, base, mutado, esperada, prefixo=""):
    if mutado is None or mutado == base:
        print("NAO APLICOU " + nome); return 1
    try:
        io.open(arq, "w", encoding="utf-8").write(mutado)
        fs = roda()
    finally:
        io.open(arq, "w", encoding="utf-8").write(base)
    morto = any(esperada in f and f.startswith(prefixo) for f in fs)
    print(("MORTO  " if morto else "VIVO   ") + nome + ("" if morto else f"  {fs[:3]}"))
    return 0 if morto else 1


if roda():
    sys.exit("! base já reprova")
ruins = total = 0
base = io.open(ROTAS, encoding="utf-8").read()
for prefixo, marca, lista in (("lote", "413 tickets POST /tickets/bulk-action (", LOTE),
                              ("PATCH", "390 tickets PATCH /tickets/:id/status (", STATUS),
                              ("POST", "410 tickets POST /tickets/:id/status (", STATUS),
                              ("escalar", "405 tickets POST /tickets/:id/escalate (", ESCALAR)):
    i = base.index("compileController(", base.index(marca))
    f = base.index("\n", i)
    for nome, de, para, esperada in lista:
        d, p = json.dumps(de)[1:-1], json.dumps(para)[1:-1]
        lit = base[i:f]
        mutado = base[:i] + lit.replace(d, p) + base[f:] if lit.count(d) == 1 else None
        ruins += prova(prefixo + " " + nome, ROTAS, base, mutado, esperada, prefixo)
        total += 1
for nome, rel, de, para, esperada in TELAS:
    arq = os.path.join(APP, rel)
    b = io.open(arq, encoding="utf-8").read()
    ruins += prova(nome, arq, b, b.replace(de, para) if b.count(de) == 1 else None, esperada)
    total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
