#!/usr/bin/env python3
# =============================================================================
# Mutação do campo "Faturamento" em Editar membro (acesso-faturamento.test.js).
#
# Cada mutante troca um trecho que aparece uma vez só, roda o teste e exige que
# ele falhe NO CASO esperado. Os arquivos são restaurados mesmo se algo quebrar.
#
#   python3 apps/portal-suporte/scripts/testes-handlers/mutar-acesso-faturamento.py
# =============================================================================

import os
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
LIB = os.path.join(PS, "app", "lib", "acesso-faturamento.ts")
CLIENT = os.path.join(PS, "app", "lib", "arara", "client.ts")
TELA = os.path.join(PS, "app", "_components", "admin", "users-manager.tsx")
CAMPO = os.path.join(PS, "app", "_components", "admin", "acesso-faturamento-campo.tsx")
TESTE = os.path.join(AQUI, "acesso-faturamento.test.js")

MUTANTES = [
    # Leitura
    ("403 mostra o campo", LIB, "return s === 403 || s === 404", "return s === 404", "GET 403 → oculto"),
    ("404 mostra o campo", LIB, "return s === 403 || s === 404", "return s === 403", "GET 404 → oculto"),
    ("qualquer erro esconde", LIB, "return campoSome(e) ? { estado: 'oculto' } : { estado: 'erro' }", "return { estado: 'oculto' }", "GET 500 → erro"),
    ("lista ausente vira sem acesso", LIB, "if (!Array.isArray(membros)) return { estado: 'erro' }", "if (!Array.isArray(membros)) return { estado: 'pronto', papel: null }", "GET sem lista"),
    # Gravação
    ("dá com papel admin", LIB, "export const PAPEL_FATURAMENTO = 'user'", "export const PAPEL_FATURAMENTO = 'admin'", "papel user"),
    ("slug errado", LIB, "export const SLUG_FATURAMENTO = 'faturamento'", "export const SLUG_FATURAMENTO = 'portal-faturamento'", "A1: POST"),
    ("regrava quem já é membro", LIB, "if (querAcesso && !temAcesso) {", "if (querAcesso) {", "quem já é membro não é regravado"),
    ("grava sem ter lido", LIB, "if (atual.estado !== 'pronto') throw new Error('Acesso ao Faturamento ainda não foi lido')\n", "", "trocar não grava"),
    ("404 do DELETE vira erro", LIB, "if (statusDe(e) !== 404) throw e", "throw e", "DELETE 404 não é erro"),
    ("engole toda falha do DELETE", LIB, "if (statusDe(e) !== 404) throw e", "void e", "DELETE 403 lança"),
    ("não relê depois de gravar", LIB, "  return lerAcesso(api, userId)\n}", "  return { estado: 'pronto', papel: querAcesso ? PAPEL_FATURAMENTO : null }\n}", "releitura"),
    # Confirmação e A2
    ("não confirma tirar admin", LIB, "acesso.papel !== null && acesso.papel !== PAPEL_FATURAMENTO", "false", "tirar admin do app pede confirmação"),
    ("confirma tirar qualquer um", LIB, "&& acesso.papel !== PAPEL_FATURAMENTO\n", "\n", "tirar user não pede"),
    ("A2 não avisa", LIB, "? AVISO_DESATIVADO_COM_ACESSO : null", "? null : null", "A2: desativado com acesso avisa"),
    ("A2 avisa ativo", LIB, "if (ativo !== false) return null", "if (ativo === true) return null", "A2: ativo ou sem o campo"),
    ("rótulo sem o papel", LIB, "return `Com acesso (${papel})`", "return 'Com acesso'", "rótulos"),
    # Cliente
    ("cliente aceita a chave do app", CLIENT, "      `/v1/apps/${encodeURIComponent(slug)}/members`,\n      { auth: 'jwt' },", "      `/v1/apps/${encodeURIComponent(slug)}/members`,\n      { auth: 'auto' },", "GET 403 → oculto"),
    ("cliente manda outro campo", CLIENT, "body: JSON.stringify({ userId, role }),", "body: JSON.stringify({ user_id: userId, role }),", "A1: POST"),
    ("DELETE com o id errado", CLIENT, "/members/${encodeURIComponent(userId)}`", "/members/${encodeURIComponent(slug)}`", "A1: DELETE"),
    # Tela
    ("tela manda outro id", TELA, "<AcessoFaturamentoCampo membroId={editUser.id} ativo={editUser.active} />", "<AcessoFaturamentoCampo membroId={editUser.email} ativo={editUser.active} />", "tela: o campo recebe editUser.id"),
    ("tela mostra também a clientes", TELA, "{isTeam && editUser && (\n                  <AcessoFaturamentoCampo", "{editUser && (\n                  <AcessoFaturamentoCampo", "só aparece para membros da equipe"),
    ("Salvar leva o Faturamento", TELA, "        feature_grants: editGrants,\n", "        feature_grants: editGrants,\n        faturamento: true,\n", "o Salvar não leva o Faturamento"),
    ("Salvar põe o Faturamento em editGrants", TELA, "feature_grants: editGrants,", "feature_grants: [...editGrants, 'faturamento'],", "o Salvar não leva o Faturamento"),
    ("campo fora da lista", TELA,
     "                {isTeam && editUser && (\n                  <AcessoFaturamentoCampo membroId={editUser.id} ativo={editUser.active} />\n                )}\n              </div>\n            </div>\n            )}\n",
     "              </div>\n            </div>\n            )}\n                {isTeam && editUser && (\n                  <AcessoFaturamentoCampo membroId={editUser.id} ativo={editUser.active} />\n                )}\n",
     "dentro da lista"),
    ("campo monta oculto", CAMPO, "if (acesso.estado === 'oculto') return null", "if (acesso.estado === 'erro') return null", "com leitura oculta não monta"),
    ("campo tira admin sem confirmar", CAMPO, "if (pedeConfirmacao(acesso, querAcesso)) {", "if (false) {", "confirma antes de tirar admin"),
    ("caixa habilitada conferindo", CAMPO, "disabled={!pronto || salvando}", "disabled={salvando}", "desabilitado sem leitura"),
    ("marcada só por ter lido", CAMPO, "const marcado = pronto && papel !== null", "const marcado = pronto", "marcada só com acesso lido"),
    ("descrição sem o grava na hora", CAMPO, " Grava na hora, fora do Salvar.'", "'", "descrição do desenho"),
]


def roda():
    r = subprocess.run(["node", TESTE], capture_output=True, text=True, cwd=AQUI)
    return r.returncode, [l for l in (r.stdout + r.stderr).splitlines() if l.startswith("FALHA")]


def main():
    arquivos = (LIB, CLIENT, TELA, CAMPO)
    originais = {a: open(a, encoding="utf8").read() for a in arquivos}
    cod, falhas = roda()
    if cod != 0:
        print("base ruim:", falhas)
        sys.exit(1)
    mortos, vivos = 0, []
    try:
        for nome, arq, de, para, esperada in MUTANTES:
            texto = originais[arq]
            if texto.count(de) != 1:
                vivos.append(f"{nome}: âncora aparece {texto.count(de)}× (precisa ser 1)")
                continue
            open(arq, "w", encoding="utf8").write(texto.replace(de, para, 1))
            try:
                cod, falhas = roda()
            finally:
                open(arq, "w", encoding="utf8").write(texto)
            if cod == 0:
                vivos.append(f"{nome}: VIVO (o teste passou com a mudança)")
            elif not any(esperada in l for l in falhas):
                vivos.append(f"{nome}: morreu, mas não no caso esperado ({esperada}): {falhas[:2]}")
            else:
                mortos += 1
                print(f"morto | {nome} | {len(falhas)} falha(s)")
    finally:
        for a, s in originais.items():
            open(a, "w", encoding="utf8").write(s)
    cod, _ = roda()
    print(f"mutantes {len(MUTANTES)} · mortos {mortos} · base no fim: {'verde' if cod == 0 else 'RUIM'}")
    for v in vivos:
        print(v)
    sys.exit(1 if vivos or cod else 0)


if __name__ == "__main__":
    main()
