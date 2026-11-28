#!/usr/bin/env python3
# =============================================================================
# Mutação de lista-deps-por-id.test.js e lista-chamado-fora-da-janela.test.js
# (28/11/2026): chamados e contatos da lista buscados por id.
#
# Cada mutante morre NA ASSERÇÃO QUE O NOMEIA; morrer em outra ou por exceção
# não conta, e âncora que não casa uma vez só é NÃO APLICOU e reprova. Mexem
# no literal da rota GET /whatsapp, achada por método+caminho, no texto
# decodificado.
#
# Roda com: python3 mutar-lista-deps-por-id.py
# =============================================================================

import io, json, os, re, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
API = os.path.abspath(os.path.join(PS, "..", "..", "packages", "api", "src", "apps", "portal-suporte"))
ROTAS = os.path.join(API, "routes.generated.ts")
T = os.path.join(AQUI, "lista-deps-por-id.test.js")
TV = os.path.join(AQUI, "lista-chamado-fora-da-janela.test.js")

RE_ENTRADA = re.compile(
    r'\{\s*\n((?:(?!handler:)[\s\S]){0,900}?)handler: compileController\("((?:[^"\\]|\\.)*)"\)')
LISTA = "GET /whatsapp"


def no_literal(chave, de, para):
    def aplicar(texto):
        metodo, caminho = chave.split(" ", 1)
        for m in RE_ENTRADA.finditer(texto):
            met = re.search(r'method:\s*"([^"]+)"', m.group(1))
            cam = re.search(r'path:\s*"([^"]+)"', m.group(1))
            if not (met and cam and met.group(1) == metodo and cam.group(1) == caminho):
                continue
            codigo = json.loads('"' + m.group(2) + '"')
            if codigo.count(de) != 1:
                return None
            return texto[:m.start(2)] + json.dumps(codigo.replace(de, para))[1:-1] + texto[m.end(2):]
        return None
    return aplicar


def no_texto(de, para):
    return lambda texto: texto.replace(de, para) if texto.count(de) == 1 else None


MUTANTES = [
    ("chamados-pela-tabela", ROTAS, no_literal(LISTA,
        "if (m.Ticket && _idsT.length <= _TETO_BUSCAS_POR_ID) {", "if (false) {"), T,
     "lista do ciclo: nenhuma leitura inteira de chamados"),
    ("contatos-pela-tabela", ROTAS, no_literal(LISTA,
        "contacts = _idsC.length <= _TETO_BUSCAS_POR_ID", "contacts = false"), T,
     "nem de contatos"),
    ("busca-repetida", ROTAS, no_literal(LISTA,
        "    if (!id || vistos[id]) continue;\n", "    if (!id) continue;\n"), T,
     "busca só os chamados citados, cada um uma vez"),
    ("sem-camelcase", ROTAS, no_literal(LISTA,
        "var id = r[campo] || r[campoCamel] || null;", "var id = r[campo] || null;"), T,
     "ticketId e companyContactId"),
    ("falha-derruba", ROTAS, no_literal(LISTA,
        'if (res.status !== "fulfilled" || !res.value || !res.value.id) continue;',
        'if (res.status !== "fulfilled") throw res.reason; if (!res.value || !res.value.id) continue;'), T,
     "busca que falha: a lista responde 200"),
    ("lancar-na-hora-derruba", ROTAS, no_literal(LISTA,
        "return Promise.resolve().then(function () { return modelo.findById(id); });",
        "return modelo.findById(id);"), T,
     "findById que lança sem promessa: a lista responde 200"),
    ("sem-limite-em-voo", ROTAS, no_literal(LISTA,
        "var _BUSCAS_AO_MESMO_TEMPO = 10;", "var _BUSCAS_AO_MESMO_TEMPO = 1000;"), T,
     "no máximo 10 buscas ao mesmo tempo"),
    ("limiar-menor", ROTAS, no_literal(LISTA,
        "var _TETO_BUSCAS_POR_ID = 150;", "var _TETO_BUSCAS_POR_ID = 149;"), T,
     "150 ids distintos: por id"),
    ("limiar-sem-fim", ROTAS, no_literal(LISTA,
        "var _TETO_BUSCAS_POR_ID = 150;", "var _TETO_BUSCAS_POR_ID = 100000;"), T,
     "151 ids distintos: uma leitura da tabela de chamados"),
    ("contatos-grandes-somem", ROTAS, no_literal(LISTA,
        "      : await indexById(await m.Contact.findMany({}));\n", "      : {};\n"), T,
     "e uma da de contatos"),
    ("lista-grande-por-id", ROTAS, no_literal(LISTA,
        "var _TETO_BUSCAS_POR_ID = 150;", "var _TETO_BUSCAS_POR_ID = 100000;"), TV,
     "uma leitura inteira, como hoje"),
    ("lista-grande-sem-remendo", ROTAS, no_literal(LISTA,
        "    if (_lidos.length === _TETO_LEITURA) {", "    if (false) {"), TV,
     "vínculo FORA da janela de 500: volta a aparecer"),
]


def roda(teste):
    try:
        r = subprocess.run(["node", teste], cwd=AQUI, capture_output=True, text=True, timeout=120)
        s = r.stdout + r.stderr
    except subprocess.TimeoutExpired:
        return ["<tempo esgotado>"]
    out = [l[5:].split("  -> ")[0].strip() for l in s.splitlines() if l.startswith("FALHA")]
    if "todos os casos passaram" not in s and not out:
        out.append("<excecao no teste>")
    return out


arquivos = sorted({m[1] for m in MUTANTES})
bases = {p: io.open(p, encoding="utf-8").read() for p in arquivos}
for t in (T, TV):
    if roda(t):
        sys.exit("! base ja reprova: " + os.path.basename(t))
print("base limpa\n")
vivos, pulados = [], []
for nome, arq, aplicar, teste, esperada in MUTANTES:
    texto = bases[arq]
    novo = aplicar(texto)
    if novo is None or novo == texto:
        pulados.append(nome); continue
    io.open(arq, "w", encoding="utf-8").write(novo)
    try:
        fs = roda(teste)
    finally:
        io.open(arq, "w", encoding="utf-8").write(texto)
    casou = [f for f in fs if esperada in f]
    print(("MORTO  " if casou else "VIVO   ") + nome +
          ("  -> " + casou[0] if casou else f"  (esperava {esperada!r}; falhou: {fs[:3]})"))
    if not casou:
        vivos.append(nome)

print(f"\n{len(MUTANTES) - len(vivos) - len(pulados)}/{len(MUTANTES)} mortos")
for n in pulados:
    print(f"  NAO APLICOU {n}")
for p, texto in bases.items():
    if io.open(p, encoding="utf-8").read() != texto:
        sys.exit("! nao restaurei " + p)
print("arquivos restaurados byte a byte")
if vivos or pulados:
    sys.exit(1)
