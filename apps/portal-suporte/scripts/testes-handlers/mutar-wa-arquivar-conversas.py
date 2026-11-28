#!/usr/bin/env python3
# =============================================================================
# Mutação de wa-arquivar-conversas.test.js, agendador-interno.test.js e
# wa-arquivar-tela.test.js (28/11/2026).
#
# Cada mutante morre NA ASSERÇÃO QUE O NOMEIA; morrer em outra ou por exceção
# não conta, e âncora que não casa uma vez só é NÃO APLICOU e reprova. Os do
# servidor mexem no literal de UMA rota, achada por método+caminho, no texto
# decodificado.
#
# Roda com: python3 mutar-wa-arquivar-conversas.py
# =============================================================================

import io, json, os, re, subprocess, sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
API = os.path.abspath(os.path.join(PS, "..", "..", "packages", "api", "src", "apps", "portal-suporte"))
ROTAS = os.path.join(API, "routes.generated.ts")
AGENDADOR = os.path.join(API, "agendador.ts")
CLIENTE = os.path.join(PS, "app", "lib", "api", "whatsapp.ts")
CHAMADO = os.path.join(PS, "app", "_components", "tickets", "admin-ticket-details.tsx")
INBOX = os.path.join(PS, "app", "_components", "inbox", "inbox-client.tsx")
T = os.path.join(AQUI, "wa-arquivar-conversas.test.js")
TA = os.path.join(AQUI, "agendador-interno.test.js")
TT = os.path.join(AQUI, "wa-arquivar-tela.test.js")
RE_ENTRADA = re.compile(
    r'\{\s*\n((?:(?!handler:)[\s\S]){0,900}?)handler: compileController\("((?:[^"\\]|\\.)*)"\)')
ARQ = "POST /whatsapp/manutencao/arquivar"
LISTA = "GET /whatsapp"
METRICAS = "GET /whatsapp/metrics"
ANALISE = "GET /whatsapp/analytics"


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
    # ── a rota de arquivamento ─────────────────────────────────────────────
    ("sem-prova-de-origem", ROTAS, no_literal(ARQ,
        "if (!_souOAgendador(ctx)) return ctx.reply.status(401).send();",
        "if (false) return ctx.reply.status(401).send();"), T,
     "sem a prova de origem: 401"),
    ("corte-invertido", ROTAS, no_literal(ARQ,
        "if (quando === null || quando >= corte) continue;",
        "if (quando === null || quando < corte) continue;"), T,
     "arquiva a encerrada há 8 dias"),
    ("arquiva-aberta", ROTAS, no_literal(ARQ,
        '      if (String(c.status || "open") !== "closed") continue;\n', ""), T,
     "e não a de 6 dias, a aberta"),
    ("arquiva-sem-data", ROTAS, no_literal(ARQ,
        "if (quando === null || quando >= corte) continue;",
        "if (quando !== null && quando >= corte) continue;"), T,
     "e não a de 6 dias, a aberta, a sem data"),
    ("rearquiva-a-arquivada", ROTAS, no_literal(ARQ,
        '      if (String(c.phase || "") === "arquivada") continue;\n', ""), T,
     "a sem data e a já arquivada"),
    ("relogio-pelo-updated_at", ROTAS, no_literal(ARQ,
        "c.resolved_at || c.resolvedAt || c.updated_at || c.updatedAt",
        "c.updated_at || c.updatedAt || c.resolved_at || c.resolvedAt"), T,
     "e a resolvida há 9 dias"),
    ("mexe-no-status", ROTAS, no_literal(ARQ,
        '        phase: "arquivada",\n', '        phase: "arquivada",\n        status: "arquivada",\n'), T,
     "o status continua `closed`"),
    ("grava-updated_at", ROTAS, no_literal(ARQ,
        "        arquivada_em: agora,\n", "        arquivada_em: agora,\n        updated_at: agora,\n"), T,
     "`updated_at` não é tocado"),
    ("sem-fase-de-antes", ROTAS, no_literal(ARQ,
        '        fase_antes_de_arquivar: String(alvo.phase || ""),\n', ""), T,
     "com a data e a fase de antes"),
    ("sem-teto", ROTAS, no_literal(ARQ,
        "candidatas.slice(0, _ARQ_TETO_POR_VEZ)", "candidatas.slice(0)"), T,
     "no máximo 100 por chamada"),
    ("mais-novas-primeiro", ROTAS, no_literal(ARQ,
        "return a.quando - b.quando;", "return b.quando - a.quando;"), T,
     "as mais antigas primeiro"),
    ("sem-paginas", ROTAS, no_literal(ARQ,
        "paginas: _ARQ_MAX_PAGINAS }", "paginas: 1 }"), T,
     "acha a encerrada além da primeira página"),
    ("falha-de-leitura-derruba", ROTAS, no_literal(ARQ,
        "catch (e) { falhasDeLeitura++; continue; }", "catch (e) { throw e; }"), T,
     "leitura das resolvidas falhou"),
    # ── a lista ────────────────────────────────────────────────────────────
    ("lista-le-as-encerradas", ROTAS, no_literal(LISTA,
        '    try { _juntar(await m.Conv.findMany({ phase: "resolvido" })); } catch (e) {}\n',
        '    try { _juntar(await m.Conv.findMany({ status: "closed" })); } catch (e) {}\n'), T,
     "a arquivada não"),
    ("lista-volta-a-varredura", ROTAS, no_literal(LISTA,
        '  try { _juntar(await m.Conv.findMany({ status: "open" })); } catch (e) {}\n',
        '  try { _juntar(await m.Conv.findMany({})); } catch (e) {}\n'
        '  try { _juntar(await m.Conv.findMany({ status: "open" })); } catch (e) {}\n'), T,
     "sem a varredura inteira das conversas"),
    ("lista-ignora-arquivadas", ROTAS, no_literal(LISTA,
        "  if (_comArquivadas) {\n", "  if (false) {\n"), T,
     "com ?arquivadas=1 a arquivada vem"),
    ("lista-arquivadas-sem-paginas", ROTAS, no_literal(LISTA,
        "for (var _pa = 0; _pa < 10; _pa++)", "for (var _pa = 0; _pa < 1; _pa++)"), T,
     "além de 500 encerradas, por páginas"),
    ("lista-qualquer-valor-liga", ROTAS, no_literal(LISTA,
        '(ctx.query && ctx.query.arquivadas) || "") === "1"', '(ctx.query && ctx.query.arquivadas) || "") !== ""'), T,
     'só "1" liga'),
    # ── métricas e análise ─────────────────────────────────────────────────
    ("metricas-leem-encerradas", ROTAS, no_literal(METRICAS,
        '  var STATUS = ["open"];\n', '  var STATUS = ["open", "closed"];\n'), T,
     "métricas: lê só as abertas"),
    ("metricas-reserva-sempre", ROTAS, no_literal(METRICAS,
        "  if (!rows.length && _leituraFalhou) {\n", "  if (!rows.length) {\n"), T,
     "sem nenhuma aberta, não cai na varredura inteira"),
    ("metricas-reserva-nunca", ROTAS, no_literal(METRICAS,
        "  if (!rows.length && _leituraFalhou) {\n", "  if (!rows.length && false) {\n"), T,
     "leitura que falha ainda cai na varredura de reserva"),
    ("metricas-sem-parcial", ROTAS, no_literal(METRICAS,
        "ultimoEventoEm: ultimoEventoEm, parcial: _metrica.parcial,", "ultimoEventoEm: ultimoEventoEm,"), T,
     "com a marca de parcial na resposta"),
    ("analise-sem-parcial", ROTAS, no_literal(ANALISE,
        "    agents: [],\n    parcial: _metrica.parcial,\n", "    agents: [],\n"), T,
     "500 encerradas exatas dizem parcial"),
    # ── o agendador ────────────────────────────────────────────────────────
    ("agendador-nao-arquiva", AGENDADOR, no_texto(
        "            const r = await chamar(ROTA_ARQUIVAR, {})\n", "            const r = null as unknown\n"), TA,
     "passada uma hora, o tick chama o arquivamento"),
    ("agendador-sem-carimbo", AGENDADOR, no_texto(
        "          ultimoArquivamento = Date.now()\n", ""), TA,
     "o tick seguinte, na mesma hora, não arquiva de novo"),
    ("agendador-sem-log", AGENDADOR, no_texto(
        "              app.log.info(d, '[agendador] conversas encerradas arquivadas')\n", ""), TA,
     "e deixa no log quantas arquivou"),
    ("agendador-falha-muda", AGENDADOR, no_texto(
        "            app.log.error({ err }, '[agendador] arquivamento das conversas falhou')\n", ""), TA,
     "e a falha vai para o log"),
    # ── a tela ─────────────────────────────────────────────────────────────
    ("cliente-nao-manda-arquivadas", CLIENTE, no_texto(
        "    if (opcoes?.arquivadas) q.set('arquivadas', '1')\n", ""), TT,
     "com as arquivadas: ?arquivadas=1"),
    ("chamado-sem-arquivadas", CHAMADO, no_texto(
        "whatsappApi.listConversations(null, { arquivadas: true })", "whatsappApi.listConversations()"), TT,
     "o detalhe do chamado acha a conversa"),
    ("link-nao-liga-arquivadas", INBOX, no_texto(
        "if (!conversations.some((c) => c.id === id)) setVerArquivadas(true)", "void conversations"), TT,
     "link para conversa fora da lista liga as arquivadas"),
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
for t in (T, TA, TT):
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
