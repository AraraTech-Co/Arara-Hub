#!/usr/bin/env python3
# =============================================================================
# Mutação da subseção "Aplicativos" em Editar membro (acesso-app.test.js).
#
# Cada mutante troca um trecho que aparece uma vez só, roda o teste e exige que
# ele falhe NO CASO esperado. Os arquivos são restaurados mesmo se algo quebrar.
#
#   python3 apps/portal-suporte/scripts/testes-handlers/mutar-acesso-app.py
# =============================================================================

import os
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
LIB = os.path.join(PS, "app", "lib", "acesso-app.ts")
CLIENT = os.path.join(PS, "app", "lib", "arara", "client.ts")
TELA = os.path.join(PS, "app", "_components", "admin", "users-manager.tsx")
CAMPO = os.path.join(PS, "app", "_components", "admin", "acesso-app-campo.tsx")
SUB = os.path.join(PS, "app", "_components", "admin", "aplicativos-do-membro.tsx")
CRM = os.path.join(PS, "app", "lib", "api", "crm.ts")
TESTE = os.path.join(AQUI, "acesso-app.test.js")

TAG = "<AplicativosDoMembro key={editUser.id} membroId={editUser.id} ativo={editUser.active} />"

MUTANTES = [
    # Lista de apps
    ("CRM fora da lista", LIB, "    slug: 'portal-crm',", "    slug: 'portal-crm-x',", "lista: Faturamento, CRM, Horas, Central e Aprendizado"),
    ("app de enfeite na lista", LIB, "export const APLICATIVOS: readonly Aplicativo[] = [\n", "export const APLICATIVOS: readonly Aplicativo[] = [\n  { slug: 'portal-cursos', nome: 'Cursos', descricao: 'x Grava na hora, fora do Salvar.' },\n", "lista: Faturamento, CRM, Horas, Central e Aprendizado"),
    ("descrição do Faturamento sem a nota fiscal", LIB, "inclusive emitir nota fiscal em nome da empresa. ", "", "descrição do Faturamento"),
    ("descrição sem o grava na hora", LIB, "sem cadastro lá, entra como vendedor. Grava na hora, fora do Salvar.'", "sem cadastro lá, entra como vendedor.'", "avisa que grava fora do Salvar"),
    # Apps sem caixa (desenho dos 7 apps)
    ("app sem caixa some da lista", LIB, "  { nome: 'AraraTech', motivo: 'é o site público, sem entrada por aqui.' },\n", "", "sem caixa: os 2 apps"),
    ("CRM repetido sem caixa", LIB, "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n", "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n  { nome: 'CRM', motivo: 'repetido aqui por engano.' },\n", "nenhum app com caixa repetido"),
    ("Suporte sem motivo", LIB, "motivo: 'a entrada é este cadastro: o nível e o Desativar.'", "motivo: ''", "todo app tem motivo"),
    ("Horas fora da lista", LIB, "    slug: 'portal-horas',", "    slug: 'portal-horas-x',", "lista: Faturamento, CRM, Horas, Central e Aprendizado"),
    ("Horas sem o aviso do nível", LIB, "Sem cadastro no Horas, entra no nível mais baixo e sem tarifa até alguém completar o cadastro em Usuários do Horas. ", "", "lista: Horas com o nome do Hub"),
    ("Aprendizado fora da lista", LIB, "    slug: 'portal-cursos',", "    slug: 'portal-cursos-x',", "lista: Faturamento, CRM, Horas, Central e Aprendizado"),
    ("Aprendizado sem o aviso de edição", LIB, " Quem tem acesso pode criar, editar e apagar cursos e aulas.", "", "lista: Aprendizado avisa"),
    ("Aprendizado de volta sem caixa", LIB, "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n", "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n  { nome: 'Aprendizado', motivo: 'a entrada é o perfil de equipe na plataforma.' },\n", "sem caixa: os 2 apps"),
    ("Central fora da lista", LIB, "    slug: 'central-gestao',", "    slug: 'central-gestao-x',", "lista: Faturamento, CRM, Horas, Central e Aprendizado"),
    ("Central sem o aviso do nível", LIB, " Sem cadastro na Central, entra como membro.", "", "lista: Central com o nome do Hub"),
    ("Central de volta sem caixa", LIB, "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n", "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n  { nome: 'Central de Gestão', motivo: 'a entrada é o cadastro na própria Central.' },\n", "sem caixa: os 2 apps"),
    ("Horas de volta sem caixa", LIB, "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n", "export const APPS_SEM_CAIXA: readonly { nome: string; motivo: string }[] = [\n  { nome: 'Gestão de Horas', motivo: 'em breve por aqui.' },\n", "sem caixa: os 2 apps"),
    ("linha sem o motivo", SUB, '<span className="font-medium text-foreground">{app.nome}</span>: {app.motivo}', "{app.nome}", "cada app sem caixa mostra nome e motivo"),
    ("lista sem caixa fora da tela", SUB, "{APPS_SEM_CAIXA.map((app) => (", "{[].map((app: { nome: string; motivo: string }) => (", "os apps sem caixa aparecem"),
    # Leitura
    ("403 mostra a caixa", LIB, "return s === 403 || s === 404", "return s === 404", "GET 403 → oculto"),
    ("404 mostra a caixa", LIB, "return s === 403 || s === 404", "return s === 403", "GET 404 → oculto"),
    ("qualquer erro esconde", LIB, "return campoSome(e) ? { estado: 'oculto' } : { estado: 'erro' }", "return { estado: 'oculto' }", "GET 500 → erro"),
    ("lista ausente vira sem acesso", LIB, "if (!Array.isArray(membros)) return { estado: 'erro' }", "if (!Array.isArray(membros)) return { estado: 'pronto', papel: null }", "GET sem lista"),
    ("lê sempre o Faturamento", LIB, "const r = await api.membrosDoApp(slug)", "const r = await api.membrosDoApp('faturamento')", "portal-crm dar"),
    # Gravação
    ("dá com papel admin", LIB, "export const PAPEL_DE_ENTRADA = 'user'", "export const PAPEL_DE_ENTRADA = 'admin'", "papel user"),
    ("grava sempre no Faturamento", LIB, "await api.darAcessoAoApp(slug, userId, PAPEL_DE_ENTRADA)", "await api.darAcessoAoApp('faturamento', userId, PAPEL_DE_ENTRADA)", "portal-crm A1: POST"),
    ("tira sempre do Faturamento", LIB, "await api.tirarAcessoDoApp(slug, userId)", "await api.tirarAcessoDoApp('faturamento', userId)", "portal-crm A1: DELETE"),
    ("regrava quem já é membro", LIB, "if (querAcesso && !temAcesso) {", "if (querAcesso) {", "quem já é membro não é regravado"),
    ("não relê antes do POST", LIB, "    const agora = await lerAcesso(api, slug, userId)\n    if (agora.estado !== 'pronto') throw new Error('Não foi possível conferir o acesso ao app')\n    if (agora.papel !== null) return agora\n", "", "leitura velha: admin dado no meio-tempo"),
    ("releitura não impede o POST", LIB, "    if (agora.papel !== null) return agora\n", "", "leitura velha: admin dado no meio-tempo"),
    ("releitura com erro segue", LIB, "    if (agora.estado !== 'pronto') throw new Error('Não foi possível conferir o acesso ao app')\n", "", "releitura 403 antes do POST"),
    ("grava sem ter lido", LIB, "if (atual.estado !== 'pronto') throw new Error('O acesso ao app ainda não foi lido')\n", "", "trocar não grava"),
    ("404 do DELETE vira erro", LIB, "if (statusDe(e) !== 404) throw e", "throw e", "DELETE 404 não é erro"),
    ("engole toda falha do DELETE", LIB, "if (statusDe(e) !== 404) throw e", "void e", "DELETE 403 lança"),
    ("não relê depois de gravar", LIB, "  return lerAcesso(api, slug, userId)\n}", "  return { estado: 'pronto', papel: querAcesso ? PAPEL_DE_ENTRADA : null }\n}", "releitura"),
    # Confirmação, título e A2
    ("não confirma tirar admin", LIB, "acesso.papel !== null && acesso.papel !== PAPEL_DE_ENTRADA", "false", "tirar admin do app pede confirmação"),
    ("confirma tirar qualquer um", LIB, "&& acesso.papel !== PAPEL_DE_ENTRADA\n", "\n", "tirar user não pede"),
    ("título sem o papel", LIB, "? `${nome} (${papel})` : nome", "? nome : nome", "títulos"),
    ("A2 não avisa", LIB, "? `Ainda tem acesso ao ${nome}` : null", "? null : null", "A2: desativado com acesso avisa"),
    ("A2 avisa ativo", LIB, "if (ativo !== false) return null", "if (ativo === true) return null", "A2: ativo ou sem o campo"),
    # Cliente
    ("cliente aceita a chave do app", CLIENT, "      `/v1/apps/${encodeURIComponent(slug)}/members`,\n      { auth: 'jwt' },", "      `/v1/apps/${encodeURIComponent(slug)}/members`,\n      { auth: 'auto' },", "GET 403 → oculto"),
    ("cliente manda outro campo", CLIENT, "body: JSON.stringify({ userId, role }),", "body: JSON.stringify({ user_id: userId, role }),", "A1: POST"),
    ("DELETE com o id errado", CLIENT, "/members/${encodeURIComponent(userId)}`", "/members/${encodeURIComponent(slug)}`", "A1: DELETE"),
    # Tela
    ("tela manda outro id", TELA, TAG, TAG.replace("membroId={editUser.id}", "membroId={editUser.email}"), "a subseção recebe editUser.id"),
    ("tela mostra também a clientes", TELA, "{isTeam && editUser && (\n                <AplicativosDoMembro", "{editUser && (\n                <AplicativosDoMembro", "só aparece para membros da equipe"),
    ("Salvar leva o Faturamento", TELA, "        feature_grants: editGrants,\n", "        feature_grants: editGrants,\n        faturamento: true,\n", "o Salvar não leva os apps"),
    ("Salvar põe os apps em editGrants", TELA, "feature_grants: editGrants,", "feature_grants: [...editGrants, 'portal-crm'],", "o Salvar não leva os apps"),
    ("subseção fora de Permissões extras", TELA,
     "              {isTeam && editUser && (\n                " + TAG + "\n              )}\n            </div>\n            )}\n",
     "            </div>\n            )}\n              {isTeam && editUser && (\n                " + TAG + "\n              )}\n",
     "no bloco \"Permissões extras\""),
    # Subseção
    ("subseção começa aberta", SUB, "const [aberto, setAberto] = useState(false)", "const [aberto, setAberto] = useState(true)", "começa fechada"),
    ("caixas montam fechadas", SUB, "{aberto && (", "{true && (", "só montam aberta"),
    ("seta não fecha", SUB, "onClick={() => setAberto((v) => !v)}", "onClick={() => setAberto(true)}", "seta que abre e fecha"),
    # Campo
    ("campo monta oculto", CAMPO, "if (acesso.estado === 'oculto') return null", "if (acesso.estado === 'erro') return null", "com leitura oculta não monta"),
    ("campo tira admin sem confirmar", CAMPO, "if (pedeConfirmacao(acesso, querAcesso)) {", "if (false) {", "confirma antes de tirar admin"),
    ("caixa habilitada conferindo", CAMPO, "disabled={!pronto || salvando}", "disabled={salvando}", "desabilitado sem leitura"),
    ("marcada só por ter lido", CAMPO, "const marcado = pronto && papel !== null", "const marcado = pronto", "marcada só com acesso lido"),
    ("campo lê sempre o Faturamento", CAMPO, "lerAcesso(arara, app.slug, membroId).then", "lerAcesso(arara, 'faturamento', membroId).then", "no slug do app"),
    # Os dois caminhos do CRM gravam a mesma membership
    ("Usuários do CRM dá em outro app", CRM, "const r = await fetch(`${ARARA_URL}/v1/apps/portal-crm/members`, {\n      method: 'POST',", "const r = await fetch(`${ARARA_URL}/v1/apps/portal-crm-x/members`, {\n      method: 'POST',", "liberado em Usuários do CRM aparece liberado na caixa"),
    ("Usuários do CRM tira de outro app", CRM, "/v1/apps/portal-crm/members/${encodeURIComponent(userId)}", "/v1/apps/portal-crm-x/members/${encodeURIComponent(userId)}", "tirado em Usuários do CRM aparece sem acesso"),
    ("Usuários do CRM lê outro app", CRM, "if (!jwt) return new Set()\n    const r = await fetch(`${ARARA_URL}/v1/apps/portal-crm/members`, {\n      headers:", "if (!jwt) return new Set()\n    const r = await fetch(`${ARARA_URL}/v1/apps/portal-crm-x/members`, {\n      headers:", "liberado pela caixa aparece em Usuários do CRM"),
]


def roda():
    r = subprocess.run(["node", TESTE], capture_output=True, text=True, cwd=AQUI)
    return r.returncode, [l for l in (r.stdout + r.stderr).splitlines() if l.startswith("FALHA")]


def main():
    arquivos = (LIB, CLIENT, TELA, CAMPO, SUB, CRM)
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
