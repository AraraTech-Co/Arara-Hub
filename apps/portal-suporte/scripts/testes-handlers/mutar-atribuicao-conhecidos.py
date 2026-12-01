#!/usr/bin/env python3
# Mutação de atribuicao-conhecidos.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-atribuicao-conhecidos.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TELA = os.path.abspath(os.path.join(AQUI, "../../app/_components/tickets/ticket-timeline.tsx"))
TESTE = os.path.join(AQUI, "atribuicao-conhecidos.test.js")
REABRIR = [
    ("devolve-desativado", "if (!(_quemVolta && _quemVolta.active === false)) patch", "patch", "não devolve a quem"),
    ("nunca-devolve", "if (!(_quemVolta && _quemVolta.active === false)) patch", "if (false) patch", "devolve a quem está ativo"),
    ("exige-ativo-true", "_quemVolta && _quemVolta.active === false", "_quemVolta && _quemVolta.active !== true", "sem o campo ativo"),
    ("exige-cadastro", "!(_quemVolta && _quemVolta.active === false)", "_quemVolta && _quemVolta.active !== false", "sem cadastro"),
    ("falha-impede", "findById(String(_restored.id)) : null; } catch (e) {}", "findById(String(_restored.id)) : null; } catch (e) { _quemVolta = { active: false }; }", "não impede"),
    ("outro-perfil", "Profile.findById(String(_restored.id))", "Profile.findById(String(actor))", "não devolve a quem"),
]
ROTA = [
    ("escalar", "405 tickets POST /tickets/:id/escalate (", [
        ("ator-destinatario", "ctx.user.userId)) || (await _sessaoDoPortal(ctx));", "ctx.user.userId)) || toUserId;", "avisa quem recebe"),
        ("sem-sessao", "ctx.user.userId)) || (await _sessaoDoPortal(ctx));", "ctx.user.userId)) || null;", "dizem quem escalou"),
        ("avisa-a-si", "String(toUserId) !== String(actor || \"\")", "true", "para si mesmo"),
    ]),
    ("PATCH", "390 tickets PATCH /tickets/:id/status (", REABRIR),
    ("POST", "410 tickets POST /tickets/:id/status (", REABRIR),
    ("eventos", "GET /tickets/:id/events (", [
        ("sem-nome", "pessoa: alvo ?", "pessoa: false ?", "traz o nome"),
        ("sem-email", "alvo.name || alvo.email || null", "alvo.name || null", "o e-mail"),
        ("qualquer-evento", "det.link_type === \"co_assignee\" && det.person_id", "det.person_id", "não ganham pessoa"),
        ("so-adicionado", "det.link_type === \"co_assignee\" &&", "action === \"participant_added\" && det.link_type === \"co_assignee\" &&", "traz o nome"),
        ("id-vira-nome", ": null;\n    return {", ": { name: String(det.person_id) };\n    return {", "não vira nome|não ganham pessoa"),
        ("mexe-nos-detalhes", "details: logEntry.details || null", "details: Object.assign({ pessoa: 1 }, logEntry.details)", "continuam como estavam"),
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
    morto = any(e in f for e in esperada.split("|") for f in fs)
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
        ruins += prova(prefixo + " " + nome, ROTAS, base, base[:i] + lit.replace(d, p) + base[f:] if lit.count(d) == 1 else None, esperada)
        total += 1
b = io.open(TELA, encoding="utf-8").read()
ruins += prova("tela", TELA, b, b.replace("if (evt.pessoa) return", "if (false) return"), "tela: mostra")
total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
