#!/usr/bin/env python3
# Mutação de historico-da-atribuicao.test.js: cada mutante morre NA ASSERÇÃO QUE O
# NOMEIA, e os do servidor em CADA uma das duas rotas, uma de cada vez.
# Roda com: python3 mutar-historico-da-atribuicao.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, "..", "..", "app"))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TESTE = os.path.join(AQUI, "historico-da-atribuicao.test.js")
SERVIDOR = [
    ("grava-sempre", "assignee !== undefined && _de !== _para", "assignee !== undefined", "repetir a mesma pessoa não grava"),
    ("grava-sem-campo", "assignee !== undefined && _de", "_de", "corpo sem o campo"),
    ("nunca-grava", "assignee !== undefined && _de !== _para", "false", "definir grava"),
    ("vazio-nao-e-ninguem", "var _para = assignee ? String(assignee) : null", "var _para = assignee", 'retirar de vazio não grava ""'),
    ("anterior-perdido", "from_user_id: _de", "from_user_id: null", "trocar com confirmação grava"),
    ("novo-perdido", "to_user_id: _para", "to_user_id: null", "definir grava"),
    ("so-uma-grafia", "fromUserId = ticket.assigned_to || ticket.assignedTo || null", "fromUserId = ticket.assigned_to || null", "outra grafia"),
    ("autor-so-login", "actor || (await _sessaoDoPortal(ctx))", "actor", "autor pela sessão"),
    ("autor-destinatario", "actor || (await _sessaoDoPortal(ctx))", "actor || assignee", "nunca é o destinatário"),
    ("autor-sessao-na-frente", "actor || (await _sessaoDoPortal(ctx))", "(await _sessaoDoPortal(ctx)) || actor", "vale o login"),
    ("autor-muda-aviso", "const actor = (ctx.user && (ctx.user.id || ctx.user.userId)) || null;", "const actor = (ctx.user && (ctx.user.id || ctx.user.userId)) || (await _sessaoDoPortal(ctx));", "o aviso com sessão"),
    ("autor-so-id", "const actor = (ctx.user && (ctx.user.id || ctx.user.userId))", "const actor = (ctx.user && ctx.user.id)", "userId do login"),
    ("outro-chamado", "ticket_id: String(id)", "ticket_id: String(ticket.ticket_number)", "o registro é do chamado"),
    ("motivo-inventado", "reason: null,", "reason: 'troca',", "o registro é do chamado"),
    ("hora-do-chamado", "changed_at: new Date().toISOString()", "changed_at: new Date(0).toISOString()", "a hora é do servidor"),
    ("campo-faltando", "          reason: null,\n", "", "campos da escalação"),
    ("tipo-recusado", "from_user_id: _de", "from_user_id: 7", "definir grava"),
    ("falha-calada", "catch (e) { _historicoFalhou = true; }", "catch (e) {}", "falha do histórico (recusa) mantém"),
    ("falha-derruba", "catch (e) { _historicoFalhou = true; }", "catch (e) { throw e; }", "falha do histórico (sem o model) mantém"),
    ("falha-sem-linha", "Object.assign({}, row, { historico_gravado: false })", "{ historico_gravado: false }", "falha do histórico (recusa) mantém"),
    ("avisa-sempre", "_historicoFalhou ? Object.assign", "true ? Object.assign", "sem falha a resposta"),
    ("antes-de-salvar", "const row = await model.update(id, {", "await ctx.models.OwnerHistory.create({ ticket_id: String(id) }); const row = await model.update(id, {", "chamado que não salvou"),
    ("regrava-chamado", "var _historicoFalhou = false;", "var _historicoFalhou = false; await model.update(id, {});", "um registro por troca"),
    ("sem-409", "!force && !RESOLVED[st]", "false", "trocar sem confirmação é 409"),
    ("409-no-resolvido", "!force && !RESOLVED[st]", "!force", "chamado resolvido troca"),
    ("sem-vaga", "if (_vaga) return", "if (false) return", "vaga ocupada"),
    ("falha-segura-aviso", "if (assignee && String(assignee) !== String(actor", "if (!_historicoFalhou && assignee && String(assignee) !== String(actor", "não segura os avisos"),
    ("avisa-so-na-troca", "if (assignee && String(assignee) !== String(actor", "if (_de !== _para && assignee && String(assignee) !== String(actor", "repetir continua avisando"),
    ("avisa-a-si", "String(assignee) !== String(actor || \"\") && ", "", "quem se atribui"),
    ("sem-push", "await _enfileirarPush(\n", "await (async function () {})(\n", "sino e push de sempre"),
]
A, H = "lib/tickets/atribuicao.ts", "_hooks/use-troca-de-responsavel.tsx"
C, B = "_components/tickets/ticket-actions-card.tsx", "_components/admin/all-tickets-table.tsx"
TL, V = "_components/tickets/ticket-timeline.tsx", "(admin)/admin/tickets/view/client.tsx"
D = "(admin)/admin/kanban-dev/page.tsx"
TELAS = [
    ("falha-por-ausencia", A, "historico_gravado === false", "historico_gravado !== true", "só o aviso explícito"),
    ("nunca-falha", A, "historico_gravado === false", "historico_gravado === 0", "só o aviso explícito"),
    ("sem-confirmacao", A, ".status === 409", ".status === 0", "409 pede confirmação"),
    ("confirma-tudo", A, ".status === 409", ".status !== 0", "outro erro aparece"),
    ("pergunta-em-laco", A, "!confirmado && pede", "pede", "409 depois de confirmar"),
    ("sem-force", A, "confirmado ? { force: true } : undefined", "undefined", "confirmado reenvia"),
    ("force-sempre", A, "confirmado ? { force: true } : undefined", "{ force: true }", "troca simples"),
    ("engole-falha", A, "semHistorico: historicoFalhou(r)", "semHistorico: false", "histórico que falhou"),
    ("sem-texto", A, " : 'Tente novamente.'", " : ''", "falha sem motivo"),
    ("inventa-nome", A, "nomeAtual || 'Outra pessoa'", "nomeAtual || 'Fulano'", "a pergunta usa"),
    ("dialogo-sem-force", H, "executar(pendente, true)", "executar(pendente, false)", "o diálogo confirma"),
    ("dialogo-nao-abre", H, "setAberto(true); return }", "return }", "o diálogo confirma"),
    ("nome-some", H, "    setAberto(false)\n    if (d.tipo", "    setAberto(false); setPendente(null)\n    if (d.tipo", "o nome não some"),
    ("hook-nao-avisa", H, "if (d.semHistorico) toast", "if (false) toast", "o hook avisa histórico"),
    ("hook-engole-erro", H, "description: d.mensagem", "description: ''", "o hook avisa histórico"),
    ("hook-nao-devolve", H, "    aoTrocar(troca)\n", "", "o hook avisa a tela"),
    ("ficha-sem-dialogo", C, "      {dialogoDaTroca}\n", "", "a ficha usa"),
    ("tabela-sem-dialogo", B, "    {dialogo}\n", "", "a tabela usa"),
    ("tabela-velha", B, "setTrocas((antes) => ({ ...antes, [ticketId]:", "void ((antes: any) => ({ ...antes, [ticketId]:", "a tabela mostra"),
    ("quadro-calado", "_components/kanban/kanban-board.tsx", "toast(historicoFalhou(resposta)", "toast(false", "o quadro avisa"),
    ("wizard-calado", "_components/kanban/create-ticket-wizard.tsx", "if (historicoFalhou(resposta)) toast", "if (false) toast", "o wizard avisa"),
    ("dev-calado", D, "if (historicoFalhou(resposta)) set", "if (false) set", "o quadro Dev avisa"),
    ("nao-rele", V, "; setVersaoDoHistorico((v) => v + 1)", "", "o histórico relê"),
    ("nao-depende", TL, "[load, versao]", "[load]", "a releitura depende"),
    ("falha-vira-vazio", TL, "falhou && events.length === 0 ?", "false && events.length === 0 ?", "não vira histórico vazio"),
    ("uma-leitura-so", TL, "!ownerRes.ok || ", "", "qualquer das duas"),
    ("leitura-velha", TL, "      if (minha !== leitura.current) return\n      if (!evtRes", "      if (!evtRes", "só a leitura mais nova"),
    ("sem-de-novo", TL, "onClick={() => void load()}", "onClick={() => {}}", "há como tentar"),
]


def roda():
    r = subprocess.run(["node", TESTE], cwd=AQUI, capture_output=True, text=True, timeout=60)
    s = r.stdout + r.stderr
    f = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    return f if f or "todos os casos passaram" in s else ["<exceção fora do teste>"]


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
for metodo, marca in (("PATCH", "386 tickets PATCH /tickets/:id/assign ("), ("POST", "400 tickets POST /tickets/:id/assign (")):
    i = base.index(marca)
    i = base.index("compileController(", i)
    f = base.index("\n", i)
    for nome, de, para, esperada in SERVIDOR:
        d, p = json.dumps(de)[1:-1], json.dumps(para)[1:-1]
        lit = base[i:f]
        mutado = base[:i] + lit.replace(d, p) + base[f:] if lit.count(d) == 1 else None
        ruins += prova(metodo + " " + nome, ROTAS, base, mutado, esperada, metodo)
        total += 1
for nome, rel, de, para, esperada in TELAS:
    arq = os.path.join(APP, rel)
    b = io.open(arq, encoding="utf-8").read()
    ruins += prova(nome, arq, b, b.replace(de, para) if b.count(de) == 1 else None, esperada)
    total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
