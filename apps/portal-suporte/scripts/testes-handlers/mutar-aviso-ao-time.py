#!/usr/bin/env python3
# Mutação de aviso-ao-time.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-aviso-ao-time.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TELA = os.path.abspath(os.path.join(AQUI, "../../app/lib/tickets/aviso-time.ts"))
TESTE = os.path.join(AQUI, "aviso-ao-time.test.js")
ROTA = [
    ("criar", "398 tickets POST /tickets (", [
        ("avisa-quem-abriu", 'pid === String(quemAbriu || "") || ', '', "sem quem abriu"),
        ("avisa-desativado", 'if (!p || p.active === false) continue;', 'if (!p) continue;', "sem a desativada"),
        ("exige-active-true", 'if (!p || p.active === false) continue;', 'if (!p || p.active !== true) continue;', "sem quem abriu"),
        ("repete-membro", ' || ids.indexOf(pid) !== -1', '', "avisa os 2 ativos"),
        ("le-sem-filtro", 'TM.findMany({ team_id: teamId, limit: 200 })', 'TM.findMany({})', "filtrada pelo time"),
        ("le-sem-limite", 'TM.findMany({ team_id: teamId, limit: 200 })', 'TM.findMany({ team_id: teamId })', "filtrada pelo time"),
        ("aceita-qualquer-pedido", 'body.avisar_time === true', '!!body.avisar_time', "diferente de true"),
        ("ignora-responsavel", ' && !body.assigned_to', '', "com responsável no corpo"),
        ("grava-o-pedido", '  delete body.avisar_time;', '', "não é gravado"),
        ("sempre-avisa", 'if (_avisarTime && row) {', 'if (row && row.team_id) {', "sem avisar_time"),
        ("falha-derruba", '} catch (e) { res.falhas++; }', '} catch (e) { throw e; }', "sino falha para uma pessoa"),
        ("evento-visivel", 'visible_to_client: false,\n      });\n    }\n  } catch (e) {}\n  return res;', 'visible_to_client: true,\n      });\n    }\n  } catch (e) {}\n  return res;', "um evento interno"),
        ("sem-evento-se-ninguem", '    if (L) {\n      var det', '    if (L && res.enviados) {\n      var det', "Vazio"),
        ("sem-resposta", 'send({ data: row, aviso_time: _aviso })', 'send({ data: row })', "a resposta diz quantos"),
        ("titulo-sem-time", '"Novo chamado para o time" + (nomeTime ? " " + nomeTime : "")', '"Novo chamado para o time"', "formato do aviso"),
        # Ninguém no time: avisa quem abriu (03/12).
        ("nao-avisa-quem-abriu", 'if (!res.leitura_falhou && res.enviados === 0 && res.falhas === 0 && quemAbriu) {', 'if (false) {', "avisa só quem abriu"),
        ("avisa-com-leitura-falha", 'if (!res.leitura_falhou && res.enviados', 'if (res.enviados', "nem quem abriu"),
        ("avisa-com-falha-de-membro", ' && res.falhas === 0 && quemAbriu', ' && quemAbriu', "não avisa quem abriu"),
        ("avisa-com-enviados", 'res.enviados === 0 && res.falhas === 0 && quemAbriu', 'res.falhas === 0 && quemAbriu', "avisa os 2 ativos"),
        ("falha-de-quem-abriu-derruba", '} catch (e) { res.quem_abriu = "falhou"; }', '} catch (e) { throw e; }', "sino de quem abriu falha"),
        ("falha-vira-avisado", 'res.quem_abriu = "falhou"', 'res.quem_abriu = "avisado"', "registra a falha"),
        ("evento-sem-quem-abriu", '      if (res.quem_abriu) det.quem_abriu = res.quem_abriu;', '', "avisa só quem abriu"),
        ("sino-para-outro", 'userId: String(quemAbriu),', 'userId: String(ids[0] || quemAbriu),', "avisa só quem abriu"),
        ("titulo-de-quem-abriu-errado", '"Chamado sem ninguém no time"', '"Novo chamado para o time"', "não tem ninguém"),
    ]),
    ("eventos", "366 tickets GET /tickets/:id/events (", [
        ("sem-rotulo", 'time_avisado: "Time avisado",', '', "Time avisado"),
    ]),
]
TELA_MUT = [
    ("avisa-com-responsavel", "return temTime && !temResponsavel;", "return temTime;", "wizard pede o aviso"),
    ("none-vale-time", "time !== '' && time !== 'none'", "time !== ''", "wizard pede o aviso"),
    ("none-unassigned-vale-responsavel", "resp !== '' && resp !== 'none-unassigned'", "resp !== ''", "wizard pede o aviso"),
    ("sem-trim", "String(teamId ?? '').trim()", "String(teamId ?? '')", "wizard pede o aviso"),
    ("singular-errado", "n === 1 ? '1 pessoa'", "n === 0 ? '1 pessoa'", "texto do histórico"),
    ("esconde-ninguem", "    return `${time}: ninguém para avisar`;\n  }", "  }", "texto do histórico"),
    ("esconde-quem-abriu-avisado", "if (d?.quem_abriu === 'avisado') return", "if (false) return", "texto do histórico"),
    ("esconde-quem-abriu-falhou", "if (d?.quem_abriu === 'falhou') return", "if (false) return", "texto do histórico"),
    ("esconde-falha", "if (falhas > 0) partes.push", "if (falhas > 1) partes.push", "texto do histórico"),
    ("esconde-leitura", "if (d?.leitura_falhou === true) return `${time}: não foi possível ler os membros`;", "", "texto do histórico"),
]

def roda():
    r = subprocess.run(["node", TESTE], cwd=AQUI, capture_output=True, text=True, timeout=60)
    s = r.stdout + r.stderr
    f = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    return f if f or "todos os casos passaram" in s else ["<exceção>"]


def prova(nome, arq, base, mutado, esperada):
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
    lit = base[i:f]
    for nome, de, para, esperada in lista:
        # O literal mistura os dois estilos de acento: tenta os dois.
        mut = None
        for d, p in ((json.dumps(de, ensure_ascii=False)[1:-1], json.dumps(para, ensure_ascii=False)[1:-1]),
                     (json.dumps(de)[1:-1], json.dumps(para)[1:-1])):
            if lit.count(d) == 1:
                mut = base[:i] + lit.replace(d, p) + base[f:]
                break
        ruins += prova(prefixo + " " + nome, ROTAS, base, mut, esperada)
        total += 1
b = io.open(TELA, encoding="utf-8").read()
for nome, de, para, esperada in TELA_MUT:
    ruins += prova("tela " + nome, TELA, b, b.replace(de, para) if b.count(de) == 1 else None, esperada)
    total += 1
print(f"\n{total - ruins}/{total} mortos")
sys.exit(1 if ruins else 0)
