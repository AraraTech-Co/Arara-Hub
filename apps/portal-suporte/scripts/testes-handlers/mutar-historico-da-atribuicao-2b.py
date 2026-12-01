#!/usr/bin/env python3
# Mutação de historico-da-atribuicao-2b.test.js: cada mutante morre NA ASSERÇÃO QUE
# O NOMEIA, na rota em que foi aplicado.
# Roda com: python3 mutar-historico-da-atribuicao-2b.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TESTE = os.path.join(AQUI, "historico-da-atribuicao-2b.test.js")
FALHA = "catch (e) { _historicoFalhou = true; }"


def comuns(cond, para, quando, autor, grava, falha):
    """Os mutantes que valem para as três rotas."""
    return [
        ("nunca-grava", "if (" + cond + ") {", "if (false) {", grava),
        ("novo-perdido", "to_user_id: " + para, "to_user_id: null", grava),
        ("autor-errado", "changed_by_id: " + autor, "changed_by_id: " + para, grava),
        ("autor-so-login", "changed_by_id: " + autor, "changed_by_id: (ctx.user && ctx.user.id) || null", "autor pela sessão"),
        ("chamado-errado", "ticket_id: String(", "ticket_id: 'x' + String(", "é do chamado"),
        ("sem-motivo", "reason: \"Definido ao", "reason: \"\" && \"Definido ao", "é do chamado"),
        ("hora-errada", "changed_at: " + quando, "changed_at: new Date(0).toISOString()", "é do chamado"),
        ("campo-faltando", "        changed_at: " + quando + ",\n", "", "sete campos"),
        ("tipo-recusado", "to_user_id: " + para, "to_user_id: 7", grava),
        ("falha-calada", FALHA, "catch (e) {}", falha + " (recusa)"),
        ("falha-derruba", FALHA, "catch (e) { throw e; }", falha + " (sem o model)"),
        ("model-opcional", "await ctx.models.OwnerHistory.create(", "if (ctx.models.OwnerHistory) await ctx.models.OwnerHistory.create(", falha + " (sem o model)"),
        ("sem-aviso", "historico_gravado: false", "historico_gravado: undefined", falha + " (recusa)"),
    ]


H = "falha do histórico"
ROTA = [
    ("criar Dev", "392 tickets POST /dev/tickets (", comuns("patch.assigned_to", "String(patch.assigned_to)", "now", "eu.id", "com responsável grava", H) + [
        ("grava-sem-responsavel", "if (patch.assigned_to) {", "if (true) {", "sem responsável não grava null"),
        ("anterior-inventado", "from_user_id: null", "from_user_id: 'x'", "com responsável grava"),
        ("antes-de-salvar", "  var card = await Ticket.create(patch);\n", "  await ctx.models.OwnerHistory.create({});\n  var card = await Ticket.create(patch);\n", "card que não salvou"),
        ("regrava", "  var card = await Ticket.create(patch);\n", "  var card = await Ticket.create(patch);\n  await Ticket.create(patch);\n", "gravado uma vez"),
        ("avisa-sempre", "send(_historicoFalhou\n", "send(true\n", "resposta, evento"),
    ]),
    ("mover Dev", "393 tickets POST /dev/tickets/:id/mover (", comuns("patch.assigned_to && _deResp !== String(patch.assigned_to)", "String(patch.assigned_to)", "now", "eu.id", "definir grava", H) + [
        ("grava-repetida", "if (patch.assigned_to && _deResp !== String(patch.assigned_to)) {", "if (patch.assigned_to) {", "repetir a pessoa"),
        ("grava-sem-troca", "if (patch.assigned_to && _deResp", "if (_deResp", "mover sem trocar"),
        ("usa-o-corpo", "if (patch.assigned_to && _deResp !== String(patch.assigned_to)) {", "if (body.assigned_to && _deResp !== String(body.assigned_to)) {", "card migrado"),
        ("anterior-perdido", "from_user_id: _deResp", "from_user_id: null", "trocar grava"),
        ("so-uma-grafia", "var _respAntes = card.assigned_to || card.assignedTo", "var _respAntes = card.assigned_to", "outra grafia"),
        ("anterior-vazio", "_respAntes ? String(_respAntes) : null", "String(_respAntes || '')", "definir grava"),
        ("antes-de-salvar", "  var row = await Ticket.update(id, patch);\n", "  await ctx.models.OwnerHistory.create({});\n  var row = await Ticket.update(id, patch);\n", "card que não salvou"),
        ("regrava", "  var row = await Ticket.update(id, patch);\n", "  var row = await Ticket.update(id, patch);\n  await Ticket.update(id, {});\n", "gravado uma vez"),
        ("avisa-sempre", "send(_historicoFalhou\n", "send(true\n", "resposta e evento"),
    ]),
    ("WhatsApp", "471 whatsapp POST /whatsapp/:id/ticket (", comuns("_respIni", "String(_respIni)", "ts", "me || (await _sessaoDoPortal(ctx))", "nasce com quem atende", H) + [
        ("grava-sem-responsavel", "if (_respIni) {", "if (true) {", "sem responsável não grava"),
        ("so-a-conversa", "var _respIni = ticket.assigned_to", "var _respIni = conv.assigned_to_id", "sem atendente"),
        ("sempre-quem-criou", "var _respIni = ticket.assigned_to", "var _respIni = me", "nasce com quem atende"),
        ("sessao-na-frente", "me || (await _sessaoDoPortal(ctx))", "(await _sessaoDoPortal(ctx)) || me", "com login vale"),
        ("autor-muda-evento", "  var me = userId(ctx);\n  var _occ", "  var me = userId(ctx) || (await _sessaoDoPortal(ctx));\n  var _occ", "autor pela sessão, e o evento"),
        ("anterior-inventado", "from_user_id: null", "from_user_id: 'x'", "nasce com quem atende"),
        ("antes-de-salvar", "  var ticket = await m.Ticket.create(", "  await ctx.models.OwnerHistory.create({});\n  var ticket = await m.Ticket.create(", "chamado que não salvou"),
        ("avisa-sempre", "ok(ctx, _historicoFalhou\n", "ok(ctx, true\n", "resposta e eventos"),
    ]),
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
for prefixo, marca, lista in ROTA:
    i = base.index("compileController(", base.index(marca))
    f = base.index("\n", i)
    for nome, de, para, esperada in lista:
        d, p = json.dumps(de)[1:-1], json.dumps(para)[1:-1]
        lit = base[i:f]
        mutado = base[:i] + lit.replace(d, p) + base[f:] if lit.count(d) == 1 else None
        ruins += prova(prefixo + " " + nome, ROTAS, base, mutado, esperada, prefixo)
        total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
