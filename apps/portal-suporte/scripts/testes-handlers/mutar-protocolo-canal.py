#!/usr/bin/env python3
# Mutação de protocolo-canal.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-protocolo-canal.py
import io, json, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
ROTAS = os.path.abspath(os.path.join(AQUI, "../../../../packages/api/src/apps/portal-suporte/routes.generated.ts"))
TELA = os.path.abspath(os.path.join(AQUI, "../../app/lib/tickets/protocolo.ts"))
TESTE = os.path.join(AQUI, "protocolo-canal.test.js")
ROTA = [
    ("criar", "398 tickets POST /tickets (", [
        ("ignora-nenhum", 'toLowerCase() === "nenhum"', 'toLowerCase() === "__x"', "Nenhum: cria sem enviar"),
        ("sem-trim", '.trim().toLowerCase() === "nenhum"', '.toLowerCase() === "nenhum"', "maiúsculas e espaços"),
        ("sem-minusculas", '.trim().toLowerCase() === "nenhum"', '.trim() === "nenhum"', "maiúsculas e espaços"),
        ("qualquer-valor-silencia", 'toLowerCase() === "nenhum"', 'toLowerCase() !== "whatsapp"', "valor"),
        ("grava-a-escolha", "delete body.protocolo_canal;", ";", "não é gravada|não grava o campo"),
        ("nao-gera-codigo", "if (_fone && !body.acomp_codigo) {", "if (_fone && !body.acomp_codigo && !_semProtocolo) {", "código é gerado"),
        ("nunca-envia", "row.acomp_codigo && !_semProtocolo) {", "row.acomp_codigo && false) {", "sem escolha: envia"),
        ("texto-muda", "Guarde esta mensagem", "Guarde a mensagem", "abertura igual"),
    ]),
    ("reenviar", "415b tickets POST /tickets/:id/reenviar-acompanhamento (", [
        ("texto-muda", "Guarde esta mensagem", "Guarde a mensagem", "reenvio igual"),
    ]),
]
TELA_MUT = [
    ("texto-muda", "Guarde esta mensagem", "Guarde a mensagem", "abertura igual|reenvio igual"),
    ("sem-codificar", "encodeURIComponent(numero)", "numero", "reenvio igual ao texto da tela (A B/1?&)"),
    ("marca-trocada", "trechos.push({ texto: ROTULO_NUMERO", "trechos.push({ texto: ROTULO_CODIGO", "prévia marca"),
    ("sem-marca", "texto: ROTULO_CODIGO, marcado: true", "texto: ROTULO_CODIGO, marcado: false", "prévia marca|prévia preenchida"),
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
