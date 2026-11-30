#!/usr/bin/env python3
# Mutação de agendador-interno.test.js (30/11/2026): o gancho antes do listen e
# a primeira rodada cedo. Cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-agendador-subida.py
import io, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
API = os.path.abspath(os.path.join(AQUI, "..", "..", "..", "..", "packages", "api", "src"))
AG = os.path.join(API, "apps", "portal-suporte", "agendador.ts")
SV = os.path.join(API, "server.ts")
TESTE = os.path.join(AQUI, "agendador-interno.test.js")
ANTES = "  prepararAgendadorPortalSuporte(app)\n\n  await app.listen({ port, host })\n"
MUTANTES = [
    ("gancho-no-ligar", AG, "  jobLigado = job\n", "  jobLigado = job\n  app.addHook('onClose', async () => { job.stop() })\n",
     "ligar o relógio depois do listen não lança"),
    ("sem-log-de-ligado", AG, "  app.log.info('[agendador] relógio do portal de suporte ligado (a cada minuto)')\n", "",
     "e registra no log que ligou"),
    ("nao-guarda-o-relogio", AG, "  jobLigado = job\n", "  void job\n", "fechar a API para o relógio"),
    ("gancho-nao-para", AG, "{ jobLigado?.stop() }", "{}", "fechar a API para o relógio"),
    ("arquivar-na-subida", AG, "INTERVALO_ARQUIVAR_MS + PRIMEIRO_ARQUIVAR_MS", "INTERVALO_ARQUIVAR_MS", "no primeiro tick da subida, o arquivamento não roda"),
    ("arquivar-em-uma-hora", AG, "Date.now() - INTERVALO_ARQUIVAR_MS + PRIMEIRO_ARQUIVAR_MS", "Date.now()", "aos 6 min, só o arquivamento rodou"),
    ("previas-na-subida", AG, "INTERVALO_PREVIAS_MS + PRIMEIRA_PREVIA_MS", "INTERVALO_PREVIAS_MS", "no primeiro tick da subida, as prévias não rodam"),
    ("previas-em-uma-hora", AG, "Date.now() - INTERVALO_PREVIAS_MS + PRIMEIRA_PREVIA_MS", "Date.now()", "aos 11 min, as prévias rodaram"),
    ("as-duas-juntas", AG, "PRIMEIRA_PREVIA_MS = 10 *", "PRIMEIRA_PREVIA_MS = 5 *", "aos 6 min, só o arquivamento rodou"),
    ("hora-encurtada", AG, "INTERVALO_PREVIAS_MS = 60 *", "INTERVALO_PREVIAS_MS = 20 *", "e depois da primeira, só de hora em hora"),
    ("gancho-depois-do-listen", SV, ANTES, "  await app.listen({ port, host })\n  prepararAgendadorPortalSuporte(app)\n", "registra o gancho antes do listen"),
    ("servidor-sem-gancho", SV, "  prepararAgendadorPortalSuporte(app)\n", "", "registra o gancho antes do listen"),
]


def roda():
    r = subprocess.run(["node", TESTE], cwd=AQUI, capture_output=True, text=True, timeout=60)
    s = r.stdout + r.stderr
    f = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    return f if f or "todos os casos passaram" in s else ["<exceção no teste>"]


if roda():
    sys.exit("! base já reprova")
ruins = 0
for nome, arq, de, para, esperada in MUTANTES:
    base = io.open(arq, encoding="utf-8").read()
    if base.count(de) != 1:
        print("NAO APLICOU " + nome); ruins += 1; continue
    try:
        io.open(arq, "w", encoding="utf-8").write(base.replace(de, para))
        try:
            fs = roda()
        except subprocess.TimeoutExpired:
            fs = ["<tempo esgotado>"]
    finally:
        io.open(arq, "w", encoding="utf-8").write(base)
    morto = any(esperada in f for f in fs)
    ruins += not morto
    print(("MORTO  " if morto else "VIVO   ") + nome + ("" if morto else f"  {fs[:3]}"))
print(f"\n{len(MUTANTES) - ruins}/{len(MUTANTES)} mortos")
sys.exit(1 if ruins else 0)
