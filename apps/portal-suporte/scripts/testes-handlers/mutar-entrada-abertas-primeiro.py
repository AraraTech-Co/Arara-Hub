#!/usr/bin/env python3
# =============================================================================
# Mutação de entrada-abertas-primeiro.test.js (28/11/2026): a entrada do
# WhatsApp lê primeiro só as conversas abertas.
#
# Cada mutante morre NA ASSERÇÃO QUE O NOMEIA; morrer em outra ou por exceção
# não conta, e âncora que não casa uma vez só é NÃO APLICOU e reprova. Mexem
# no literal da rota POST /whatsapp/inbound, achada por método+caminho, no
# texto decodificado.
#
# Roda com: python3 mutar-entrada-abertas-primeiro.py
# =============================================================================

import io, json, os, re, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
API = os.path.abspath(os.path.join(PS, "..", "..", "packages", "api", "src", "apps", "portal-suporte"))
ROTAS = os.path.join(API, "routes.generated.ts")
T = os.path.join(AQUI, "entrada-abertas-primeiro.test.js")

RE_ENTRADA = re.compile(
    r'\{\s*\n((?:(?!handler:)[\s\S]){0,900}?)handler: compileController\("((?:[^"\\]|\\.)*)"\)')
ENTRADA = "POST /whatsapp/inbound"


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
    ("sem-caminho-das-abertas", ROTAS, no_literal(ENTRADA,
        "var _temAberta = _abertasLidas.some(", "var _temAberta = false && _abertasLidas.some("), T,
     "e sem ler as encerradas"),
    ("abertas-sem-conferir-o-cliente", ROTAS, no_literal(ENTRADA,
        "var all = _temAberta ? _abertasLidas : await", "var all = _abertasLidas.length ? _abertasLidas : await"), T,
     "sem aberta: reabre a encerrada de ontem"),
    ("leitura-sem-filtro", ROTAS, no_literal(ENTRADA,
        'findMany({ status: "open", limit: _PAG_AB,', "findMany({ limit: _PAG_AB,"), T,
     "e sem ler as encerradas"),
    ("uma-pagina-de-abertas", ROTAS, no_literal(ENTRADA,
        "    if (_pgAb.length < _PAG_AB) break;\n", "    break;\n"), T,
     "lida pela segunda página das abertas"),
    ("offset-sem-multiplicar", ROTAS, no_literal(ENTRADA,
        "offset: _pa * _PAG_AB }", "offset: _pa }"), T,
     "lida pela segunda página das abertas"),
    ("sem-lid-nas-abertas", ROTAS, no_literal(ENTRADA,
        "    return _abertaPorTelefone(c) || _abertaPorLid(c);\n  });\n", "    return _abertaPorTelefone(c);\n  });\n"), T,
     "aberta só pelo LID"),
    ("falha-das-abertas-derruba", ROTAS, no_literal(ENTRADA,
        "    } catch (_e) {\n      return [];\n", "    } catch (_e) {\n      throw _e;\n"), T,
     "leitura das abertas falha"),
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
for t in (T,):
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
