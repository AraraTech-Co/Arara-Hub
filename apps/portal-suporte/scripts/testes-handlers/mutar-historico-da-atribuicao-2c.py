#!/usr/bin/env python3
# Mutação de historico-da-atribuicao-2c.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-historico-da-atribuicao-2c.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, "..", "..", "app"))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TESTE = os.path.join(AQUI, "historico-da-atribuicao-2c.test.js")
FALHA = "catch (e) { historicoFalhas++; }"
SERVIDOR = [
    ("nunca-grava", "await ctx.models.OwnerHistory.create(", "await (async function () {})(", "grava a retirada"),
    ("anterior-perdido", "from_user_id: alvo", "from_user_id: null", "grava a retirada"),
    ("novo-inventado", "to_user_id: null", "to_user_id: String(g.quem)", "grava a retirada"),
    ("autor-alvo", "changed_by_id: String(g.quem)", "changed_by_id: alvo", "grava a retirada"),
    ("autor-so-login", "changed_by_id: String(g.quem)", "changed_by_id: (ctx.user && ctx.user.id) || null", "autor pela sessão"),
    ("autor-sessao", "changed_by_id: String(g.quem)", "changed_by_id: (await _sessaoDoPortal(ctx)) || String(g.quem)", "com login vale"),
    ("chamado-errado", "ticket_id: String(t.id)", "ticket_id: String(pagina[0].id)", "1200 chamados"),
    ("sem-motivo", "reason: \"Membro desativado\"", "reason: null", "motivo e hora"),
    ("hora-errada", "changed_at: new Date().toISOString()", "changed_at: new Date(0).toISOString()", "motivo e hora"),
    ("campo-faltando", "                to_user_id: null,\n", "", "sete campos"),
    ("tipo-recusado", "from_user_id: alvo", "from_user_id: 7", "grava a retirada"),
    ("falha-calada", FALHA, "catch (e) {}", "é contado"),
    ("falha-interrompe", FALHA, "catch (e) { throw e; }", "é contado"),
    ("falha-prende", FALHA, "catch (e) { historicoFalhas++; naoLiberados++; }", "é contado"),
    ("model-opcional", "await ctx.models.OwnerHistory.create(", "if (ctx.models.OwnerHistory) await ctx.models.OwnerHistory.create(", "sem o model"),
    ("recusado-grava", "naoLiberados++; ficaram++; continue;", "naoLiberados++; ficaram++;", "não foi solto"),
    ("avisa-sempre", "if (historicoFalhas) pendente", "pendente", "sem falha a resposta"),
    ("nao-devolve", "pendente.historico_falhas = historicoFalhas", "pendente.x = historicoFalhas", "é contado"),
    ("antes-de-soltar", "              await T.update(t.id, solto);\n", "              await ctx.models.OwnerHistory.create({ ticket_id: String(t.id) });\n              await T.update(t.id, solto);\n", "depois de soltar"),
    ("grava-log", "    if (T) {\n", "    if (T) {\n      await ctx.models.ActivityLog.create({});\n", "não cria outro evento"),
]
L = "lib/membro-desativado.ts"
TELAS = [
    ("tela-calada", L, "  if (semHistorico) partes", "  if (false) partes", "tela: histórico"),
    ("tela-sem-alerta", L, "semHistorico !== null || ", "", "tela: histórico"),
    ("tela-alerta-sempre", L, "semHistorico !== null", "semHistorico !== undefined", "tela: sem falha"),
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
    morto = any(e in f for e in esperada.split("|") for f in fs)
    print(("MORTO  " if morto else "VIVO   ") + nome + ("" if morto else f"  {fs[:3]}"))
    return 0 if morto else 1


if roda():
    sys.exit("! base já reprova")
ruins = total = 0
base = io.open(ROTAS, encoding="utf-8").read()
i = base.index("compileController(", base.index("490j profiles POST /admin/membros/:id/ativacao"))
f = base.index("\n", i)
for nome, de, para, esperada in SERVIDOR:
    d, p = json.dumps(de)[1:-1], json.dumps(para)[1:-1]
    lit = base[i:f]
    ruins += prova(nome, ROTAS, base, base[:i] + lit.replace(d, p) + base[f:] if lit.count(d) == 1 else None, esperada)
    total += 1
for nome, rel, de, para, esperada in TELAS:
    arq = os.path.join(APP, rel)
    b = io.open(arq, encoding="utf-8").read()
    ruins += prova(nome, arq, b, b.replace(de, para) if b.count(de) == 1 else None, esperada)
    total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
