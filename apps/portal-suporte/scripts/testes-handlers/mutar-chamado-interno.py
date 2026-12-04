#!/usr/bin/env python3
# Mutação de chamado-interno.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-chamado-interno.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TELA = os.path.abspath(os.path.join(AQUI, "../../app/lib/tickets/interno.ts"))
TESTE = os.path.join(AQUI, "chamado-interno.test.js")
ROTA = [
    ("quadro", "378 tickets GET /tickets/kanban (", [
        ("sem-o-campo", '"interno",', '', "o quadro devolve interno"),
        ("campo-com-outro-nome", '"interno",', '"internos",', "o quadro devolve interno"),
    ]),
    # Item 7 (03/12): no interno, o servidor só envia com "whatsapp" explícito.
    ("criar", "398 tickets POST /tickets (", [
        ("interno-sem-garantia", ' ||\n    (body.interno === true && _canalProtocolo !== "whatsapp")', '', "interno com telefone sem o campo"),
        ("interno-qualquer-verdadeiro", '(body.interno === true && _canal', '(!!body.interno && _canal', "só true é interno"),
        ("garantia-no-comum", '(body.interno === true && _canalProtocolo !== "whatsapp")', '(_canalProtocolo !== "whatsapp")', "chamado comum: sem o campo"),
        ("whatsapp-sem-normalizar", 'var _canalProtocolo = String(body.protocolo_canal || "").trim().toLowerCase();', 'var _canalProtocolo = String(body.protocolo_canal || "");', "qualquer caixa"),
    ]),
]
TELA_MUT = [
    ("acha-por-parecenca", "chaveEmpresa(String(n)) === alvo", "chaveEmpresa(String(n)).includes(alvo)", "não por parecença"),
    ("ignora-fantasia", "[e.name, e.tradeName ?? '', ...(e.name_aliases ?? [])]", "[e.name, ...(e.name_aliases ?? [])]", "pelo nome fantasia"),
    ("ignora-apelido", "[e.name, e.tradeName ?? '', ...(e.name_aliases ?? [])]", "[e.name, e.tradeName ?? '']", "pelo apelido"),
    ("qualquer-verdadeiro", "t.interno === true", "!!t.interno", "só true é interno"),
    ("so-inverte", "if (filtro === 'so') return ehInterno(t);", "if (filtro === 'so') return !ehInterno(t);", "Só internos"),
    ("sem-nao-filtra", "if (filtro === 'sem') return !ehInterno(t);", "", "Sem internos"),
    ("url-aceita-tudo", "return v === 'so' || v === 'sem' ? v : 'todos';", "return (v || 'todos') as FiltroInterno;", "URL desconhecida"),
    ("exige-sempre", "return !interno;", "return true;", "WhatsApp só é exigido"),
    ("interno-nao-manda-whatsapp", "  if (interno && canal === 'whatsapp') return 'whatsapp';\n", "", "protocolo no envio"),
    ("comum-manda-whatsapp", "if (interno && canal === 'whatsapp')", "if (canal === 'whatsapp')", "protocolo no envio"),
    ("nenhum-nao-vai", "  if (canal === 'nenhum') return 'nenhum';\n", "", "protocolo no envio"),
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
