#!/usr/bin/env python3
# Mutação de fechar-resolvidos.test.js e da parte nova de agendador-interno.test.js:
# cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-fechar-resolvidos.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
AGENDADOR = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/agendador.ts"))
LEITURA = [
    ("sem-completed", '.concat((await Log.findMany({ action: "ticket_completed" })) || [])', '', None),
    ("filtro-sem-completed", '_acao === "status_changed" || _acao === "ticket_completed"', '_acao === "status_changed"', None),
]
ROTA = [
    ("POST", "55 admin_backfill_ticket_numbers POST /jobs/auto-close-tickets (", [
        ("sem-agendador", "if (_fecharSouOAgendador(ctx)) return handler(ctx);", "", "agendador fecha"),
        ("qualquer-token", "return _fecharIgualEmTempoConstante(globalThis.__araraAgendadorToken, ctx && ctx.agendadorInterno);", "return true;", "prova de origem errada"),
        ("sem-tamanho", "if (a.length !== b.length) return false;", "", "mais longa"),
        ("sem-ordem", "candidates.sort(function (a, b) { return b.age_hours - a.age_hours; });", "", "dois mais antigos"),
        ("sem-limite", "_ate = Math.min(candidates.length, LIMITE);", "_ate = candidates.length;", "limite 2"),
        ("sem-restantes", "if (LIMITE > 0) _resposta.restantes", "if (false) _resposta.restantes", "não toca no resolvido"),
        ("restantes-sempre", "if (LIMITE > 0) _resposta.restantes", "if (true) _resposta.restantes", "como antes"),
    ] + [(n, d, p, "atendido e resolvido") for n, d, p, _ in LEITURA]),
    ("GET", "50 admin_backfill_ticket_numbers GET /jobs/auto-close-tickets (",
     [(n, d, p, "simulação (GET)") for n, d, p, _ in LEITURA]),
]
AGEND = [
    ("agendador-72h", "const FECHAR_APOS_HORAS = 7 * 24", "const FECHAR_APOS_HORAS = 72", "7 dias", "agendador-interno.test.js"),
    ("agendador-sem-limite", "{ hours: FECHAR_APOS_HORAS, limite: FECHAR_POR_VEZ }", "{ hours: FECHAR_APOS_HORAS }", "7 dias", "agendador-interno.test.js"),
    ("agendador-nao-chama", "const r = await chamar(ROTA_FECHAR,", "const r = null && await chamar(ROTA_FECHAR,", "fechamento dos resolvidos também", "agendador-interno.test.js"),
    ("agendador-sem-log", "if (d?.closed || d?.restantes) {", "if (false) {", "quantos fechou", "agendador-interno.test.js"),
]


def roda(teste="fechar-resolvidos.test.js"):
    try:
        r = subprocess.run(["node", os.path.join(AQUI, teste)], cwd=AQUI, capture_output=True, text=True, timeout=60)
        s = r.stdout + r.stderr
    except subprocess.TimeoutExpired:
        return ["<tempo esgotado>"]
    f = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    return f if f or "todos os casos passaram" in s else ["<exceção>"]


def prova(nome, arq, base, mutado, esperada, teste="fechar-resolvidos.test.js"):
    if mutado is None or mutado == base:
        print("NAO APLICOU " + nome); return 1
    try:
        io.open(arq, "w", encoding="utf-8").write(mutado)
        fs = roda(teste)
    finally:
        io.open(arq, "w", encoding="utf-8").write(base)
    morto = any(e in f for e in esperada.split("|") for f in fs)
    print(("MORTO  " if morto else "VIVO   ") + nome + ("" if morto else f"  {fs[:3]}"))
    return 0 if morto else 1


if roda() or roda("agendador-interno.test.js"):
    sys.exit("! base já reprova")
ruins = total = 0
base = io.open(ROTAS, encoding="utf-8").read()
for prefixo, marca, lista in ROTA:
    i = base.index("compileController(", base.index(marca))
    f = base.index("\n", i)
    lit = base[i:f]
    for nome, de, para, esperada in lista:
        mut = None
        for d, p in ((json.dumps(de, ensure_ascii=False)[1:-1], json.dumps(para, ensure_ascii=False)[1:-1]),
                     (json.dumps(de)[1:-1], json.dumps(para)[1:-1])):
            if lit.count(d) == 1:
                mut = base[:i] + lit.replace(d, p) + base[f:]
                break
        ruins += prova(prefixo + " " + nome, ROTAS, base, mut, esperada)
        total += 1
b = io.open(AGENDADOR, encoding="utf-8").read()
for nome, de, para, esperada, teste in AGEND:
    ruins += prova(nome, AGENDADOR, b, b.replace(de, para) if b.count(de) == 1 else None, esperada, teste)
    total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
