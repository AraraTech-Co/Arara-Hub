#!/usr/bin/env python3
# Mutação de tags-do-chamado.test.js: cada mutante morre NA ASSERÇÃO QUE O NOMEIA.
# Roda com: python3 mutar-tags-do-chamado.py
import io, os, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(AQUI, "..", "..", "app"))
TESTE = os.path.join(AQUI, "tags-do-chamado.test.js")
L, K = "lib/tickets/tags.ts", "_components/kanban/"
W, B = K + "create-ticket-wizard.tsx", K + "kanban-board.tsx"
F, H = "_components/tickets/ticket-summary-card.tsx", "_hooks/use-ticket-edit-form.ts"
MUTANTES = [
    ("sem-minusculas", L, "p.trim().toLowerCase()", "p.trim()", "lê a lista"),
    ("sem-aparar", L, "p.trim().toLowerCase()", "p.toLowerCase()", "lê a lista"),
    ("aceita-vazia", L, "if (t) vistas", "vistas", "tag vazia não entra"),
    ("aceita-nao-texto", L, "if (typeof p !== 'string') continue\n    const t = p.trim()", "const t = String(p).trim()", "item que não é texto"),
    ("texto-vira-vazio", L, "valor.split(',') : []", "[] : []", "texto com vírgula"),
    ("ignora-digitado", L, "[...atuais, ...String(digitado ?? '').split(',')]", "[...atuais]", "o texto ainda no campo conta"),
    ("ignora-escolhidas", L, "[...atuais, ...String", "[...String", "soma ao que já foi escolhido"),
    ("sempre-regrava", L, "  if (digitado === textoDasTags(original)) return undefined\n", "", "campo intocado não regrava"),
    ("nunca-regrava", L, "if (digitado === textoDasTags(original)) return", "return", "campo mudado grava"),
    ("sem-ordem", L, ".sort((a, b) => a.localeCompare(b, 'pt-BR'))", "", "opções em uso"),
    ("perde-a-escolhida", L, "escolhida ? [escolhida] : []", "[]", "a escolhida continua"),
    ("filtro-passa-tudo", L, "!escolhida || tagsDoChamado", "true || tagsDoChamado", "traz quem tem a tag"),
    ("filtro-sem-escolha", L, "!escolhida || tags", "tags", "sem tag escolhida, passa tudo"),
    ("filtro-por-parte", L, "tagsDoChamado(valor).includes(escolhida)", "tagsDoChamado(valor).join().includes(escolhida)", "parte do nome"),
    ("wizard-nao-soma", W, "juntarTags(form.tags, form.tagInput)", "form.tags", "wizard soma"),
    ("wizard-envia-antigas", W, "tags: tagsFinais,", "tags: form.tags,", "wizard envia"),
    ("wizard-revisa-antigas", W, "tagsFinais.join", "form.tags.join", "wizard revisa"),
    ("ficha-sem-tags", F, "tagsDoChamado(ticket.tags)", "[] as string[]", "ficha lê"),
    ("ficha-sem-unidade", F, "str(ticket.unit_name)", '""', "ficha mostra a unidade"),
    ("edicao-manda-sempre", H, "if (tags) payload.tags = tags;", "payload.tags = tags;", "edição só manda"),
    ("edicao-nao-avisa", H, "      onSaved?.();\n", "", "edição avisa"),
    ("card-sem-tags", K + "kanban-card.tsx", "            <TagsDoCard valor={ticket.tags} />\n", "", "card mostra"),
    ("quadro-nao-filtra", B, "    if (!passaNoFiltroDeTag(t.tags, tagFilter)) return false;\n", "", "quadro aplica"),
    ("quadro-nao-recalcula", B, "slaFilter, escalatedFilter, sourceFilter, tagFilter]);", "slaFilter, escalatedFilter, sourceFilter]);", "quadro recalcula"),
    ("quadro-nao-limpa", B, "    setTagFilter('');\n", "", "quadro limpa"),
    ("preset-sem-tag", B, "sourceFilter, tagFilter,\n  });", "sourceFilter,\n  });", "guarda a tag no preset"),
    ("preset-nao-limpa", B, "config.tagFilter ?? ''", "config.tagFilter ?? tagFilter", "preset sem tag limpa"),
    ("celular-sem-filtro", B, "\n            setTagFilter={handleTagFilter}", "\n            setTagFilter={() => {}}", "computador e celular"),
]


def roda():
    r = subprocess.run(["node", TESTE], cwd=AQUI, capture_output=True, text=True, timeout=60)
    s = r.stdout + r.stderr
    f = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    return f if f or "todos os casos passaram" in s else ["<exceção fora do teste>"]


if roda():
    sys.exit("! base já reprova")
ruins = 0
for nome, rel, de, para, esperada in MUTANTES:
    arq = os.path.join(APP, rel)
    base = io.open(arq, encoding="utf-8").read()
    if base.count(de) != 1:
        print("NAO APLICOU " + nome, base.count(de)); ruins += 1; continue
    try:
        io.open(arq, "w", encoding="utf-8").write(base.replace(de, para))
        fs = roda()
    finally:
        io.open(arq, "w", encoding="utf-8").write(base)
    morto = any(esperada in f for f in fs)
    ruins += not morto
    print(("MORTO  " if morto else "VIVO   ") + nome + ("" if morto else f"  {fs[:3]}"))
print(f"\n{len(MUTANTES) - ruins}/{len(MUTANTES)} mortos")
sys.exit(1 if ruins else 0)
