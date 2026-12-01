#!/usr/bin/env python3
# Mutação de abertura-da-ficha.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-abertura-da-ficha.py
import io, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, "..", "..", "app"))
TESTE = os.path.join(AQUI, "abertura-da-ficha.test.js")
L, V = "lib/tickets/carregar-ficha.ts", "(admin)/admin/tickets/view/client.tsx"
MUTANTES = [
    ("em-fila", L, "  const emAndamento", "  const t0 = pedirTicket(); await t0\n  pedirTicket = () => t0\n  const emAndamento", "tudo é pedido"),
    ("chamado-por-ultimo", L, "  const t = await pedirTicket()", "  const pt = pedirTicket(); await Promise.all(emAndamento)\n  const t = await pt", "sem esperar o resto"),
    ("partes-juntas", L, "      .then((valor) => {", "      .then(async (valor) => { await Promise.all((Object.keys(partes) as P[]).map((n) => partes[n]().catch(() => 0)));", "cada parte aparece"),
    ("nao-espera", L, "  await Promise.all(emAndamento)\n", "", "só termina"),
    ("falha-derruba", L, "      .catch(() => [])\n", "", "não derruba"),
    ("falha-nao-entrega", L, ".catch(() => [])", ".catch(() => new Promise(() => {}))", "exceção|seção não ficar carregando|não derruba"),
    ("engole-o-erro", L, "await pedirTicket()", "await pedirTicket().catch(() => ({}))", "avisa na hora"),
    ("parte-atrasada", L, "if (entrega.vigente()) entrega.parte", "entrega.parte", "atrasada"),
    ("chamado-atrasado", L, "if (entrega.vigente()) entrega.ticket", "entrega.ticket", "atrasada"),
    ("tela-espera-tudo", V, "{ setTicket(t); setLoading(false) }", "{ setTicket(t) }", "assim que chega"),
    ("nao-marca", V, "          setProntas((antes) => ({ ...antes, [nome]: true }))\n", "", "marca a parte"),
    ("sempre-vigente", V, "minha === leitura.current\n", "true\n", "leitura nova"),
    ("acoes-sem-pessoas", V, "!tem('pessoas', 'coResponsaveis')", "!tem('coResponsaveis')", "responsável espera"),
    ("edicao-sem-empresas", V, "tem('pessoas', 'empresas')", "tem('pessoas')", "edição espera"),
    ("anexos-sem-espera", V, "{tem('anexos') ?", "{true ?", "anexos esperam"),
    ("internos-sem-espera", V, "{tem('mensagens') ?", "{true ?", "comentários internos"),
    ("mensagens-sem-pessoas", V, "{tem('mensagens', 'pessoas') ?", "{tem('mensagens') ?", "mensagens esperam"),
    ("nome-some", V, "!tem('pessoas') && ticket?.assigned_to", "false", "o nome do responsável"),
    ("nao-zera", V, "    setProntas({})\n", "", "começa do zero"),
    ("perde-anexos", V, "anexos: () => araraFetch.get(`/api/tickets/${id}/attachments`)", "anexos: async () => []", "busca attachments"),
    ("edicao-monta-sempre", V, "{!edicaoAberta ? null : tem", "{tem", "edição espera"),
    ("edicao-desmonta", V, "if (e.currentTarget.open) setEdicaoAberta(true)", "setEdicaoAberta(e.currentTarget.open)", "não desmonta"),
    ("rola-na-abertura", "_components/tickets/ticket-messages.tsx", "    if (messages === mensagensNaAbertura.current) return\n", "", "não rola"),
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
ruins = 0
for nome, rel, de, para, esperada in MUTANTES:
    arq = os.path.join(APP, rel)
    b = io.open(arq, encoding="utf-8").read()
    ruins += prova(nome, arq, b, b.replace(de, para) if b.count(de) == 1 else None, esperada)
print(f"\n{len(MUTANTES) - ruins}/{len(MUTANTES)} mortos")
sys.exit(1 if ruins else 0)
