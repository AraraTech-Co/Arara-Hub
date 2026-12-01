#!/usr/bin/env python3
# Mutação de membro-ativacao-todos.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-membro-ativacao-todos.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, "..", "..", "app"))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TESTE = os.path.join(AQUI, "membro-ativacao-todos.test.js")
SERVIDOR = [
    ("sem-filtro", "filtro[CAMPOS[ci]] = alvo;", "", "toda leitura pede"),
    ("uma-pagina", "if (!novos) break;", "break;", "501 chamados"),
    ("sem-fim", "if (!novos) break;", "", "leitura que falha no meio|0 chamados|reativar|laço|todos liberados"),
    ("offset-por-pagina", "offset: ficaram }", "offset: 500 * Math.floor(Object.keys(vistos).length / 500) }", "1000 chamados"),
    ("offset-zero", "offset: ficaram }", "offset: 0 }", "recusados não seguram"),
    ("so-o-campo-novo", "[\"assigned_to\", \"assignedTo\"]", "[\"assigned_to\"]", "grafia antiga"),
    ("so-o-campo-antigo", "[\"assigned_to\", \"assignedTo\"]", "[\"assignedTo\"]", "1 chamados"),
    ("antigo-nao-solta", "if (t.assignedTo) solto.assignedTo = null;", "", "grafia antiga"),
    ("antigo-sempre", "if (t.assignedTo) solto", "solto", "grava só o responsável"),
    ("nao-confere-dono", "if (String(t.assigned_to || t.assignedTo || \"\") !== alvo) { ficaram++; continue; }", "", "quem manda é o campo atual"),
    ("nao-conta", "              liberados++;\n", "", "1 chamados"),
    ("recusado-derruba", "catch (e) { naoLiberados++; ficaram++; continue; }", "catch (e) { throw e; }", "recusados não seguram"),
    ("recusado-sem-conta", "naoLiberados++; ficaram++;", "ficaram++;", "tudo recusado"),
    ("falha-calada", "catch (e) { incompleta = true; }", "catch (e) {}", "leitura que falha no meio"),
    ("falha-derruba", "catch (e) { incompleta = true; }", "catch (e) { throw e; }", "exceção"),
    ("pendente-sempre", "if (naoLiberados) pendente", "pendente", "sem pendência"),
    ("incompleta-sempre", "if (incompleta) pendente", "pendente", "sem pendência"),
    ("nao-devolve", "    }, pendente),", "    }, {}),", "tudo recusado"),
    ("pagina-pequena", "limit: 500, offset: ficaram", "limit: 200, offset: ficaram", "até 6 leituras"),
    ("grava-mais", "var solto = { assigned_to: null };", "var solto = { assigned_to: null, status: \"x\" };", "encerrado e do quadro Dev"),
]
L, U = "lib/membro-desativado.ts", "_components/admin/users-manager.tsx"
TELAS = [
    ("um-como-varios", L, "n === 1 ? um : varios", "varios", "tela: um"),
    ("varios-como-um", L, "n === 1 ? um : varios", "um", "tela: vários"),
    ("diz-zero", L, "  if (n) partes", "  partes", "tela: nenhum"),
    ("esconde-presos", L, "  if (presos) partes", "  if (false) partes", "tela: parte não liberada"),
    ("presos-sem-alerta", L, "presos > 0 || ", "", "tela: parte não liberada"),
    ("incompleta-sem-alerta", L, " || r?.liberacao_incompleta === true", "", "tela: incompleta"),
    ("incompleta-calada", L, "  if (r?.liberacao_incompleta) partes", "  if (false) partes", "tela: incompleta"),
    ("sempre-nao-havia", L, "if (!partes.length) partes", "partes", "tela: um"),
    ("membros-sem-texto", U, "description: aviso.texto,", "description: '',", "Membros usa"),
    ("membros-sem-alerta", U, "aviso.alerta ? {", "false ? {", "Membros usa"),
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
