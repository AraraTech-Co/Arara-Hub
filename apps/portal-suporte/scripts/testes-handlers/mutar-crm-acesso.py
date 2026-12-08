#!/usr/bin/env python3
# =============================================================================
# Mutação de "Usuários do CRM dá a entrada sem rebaixar" (crm-acesso.test.js).
#
# Cada mutante troca um trecho que aparece uma vez só, roda o teste e exige que
# ele falhe NO CASO esperado. O arquivo é restaurado mesmo se algo quebrar.
#
#   python3 apps/portal-suporte/scripts/testes-handlers/mutar-crm-acesso.py
# =============================================================================

import os
import subprocess
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
PS = os.path.dirname(os.path.dirname(AQUI))
CRM = os.path.join(PS, "app", "lib", "api", "crm.ts")
TESTE = os.path.join(AQUI, "crm-acesso.test.js")

MUTANTES = [
    ("não relê antes do POST", "    const atual = await crmApi.papelNoCrm(userId)\n    if (atual !== null && rankDoPapel(atual) >= rankDoPapel(papel)) return\n", "", "2 admin + Liberar como vendedor"),
    ("> no lugar de >=", "rankDoPapel(atual) >= rankDoPapel(papel)) return", "rankDoPapel(atual) > rankDoPapel(papel)) return", "2 admin + pedido admin"),
    ("nunca sobe", "if (atual !== null && rankDoPapel(atual) >= rankDoPapel(papel)) return", "if (atual !== null) return", "3 user + Novo usuário admin"),
    ("desconhecido conta como o menor", "return canonico ? RANK[canonico] : Number.POSITIVE_INFINITY", "return canonico ? RANK[canonico] : 0", "5 papel desconhecido"),
    ("compara sem normalizar", "Object.prototype.hasOwnProperty.call(APELIDOS_DE_PAPEL, chave) ? APELIDOS_DE_PAPEL[chave] : undefined", "Object.prototype.hasOwnProperty.call(RANK, papel) ? (papel as PapelPlataforma) : undefined", "5 apelido vendedor + pedido admin"),
    ("sem trim/minúscula", "const chave = String(papel).trim().toLowerCase()", "const chave = String(papel)", "5 apelido com espaço"),
    ("aceita propriedade herdada", "Object.prototype.hasOwnProperty.call(APELIDOS_DE_PAPEL, chave) ? APELIDOS_DE_PAPEL[chave] : undefined", "APELIDOS_DE_PAPEL[chave]", "5 papel \"constructor\""),
    ("releitura com erro segue", "    if (!r.ok) throw new Error(`Não foi possível conferir o acesso ao CRM (HTTP ${r.status})`)\n", "    if (!r.ok) return null\n", "6 releitura 500"),
    ("403 da releitura vira erro genérico", "    if (r.status === 403) throw new SemAcessoAoCrm()\n    if (!r.ok) throw new Error(`Não foi possível conferir", "    if (!r.ok) throw new Error(`Não foi possível conferir", "6 releitura 403"),
    ("lista ausente vira não membro", "if (!Array.isArray(linhas)) throw new Error('Não foi possível conferir o acesso ao CRM (lista inválida)')", "if (!Array.isArray(linhas)) return null", "6 releitura sem lista"),
    ("acha qualquer membro", ".find((x) => x && x.userId === userId)\n    return m ? String(m.role ?? '') : null", ".find((x) => !!x)\n    return m ? String(m.role ?? '') : null", "7 outro membro na lista"),
    ("cópia da tabela diverge", "  owner: 'admin',\n  gerente: 'admin',\n  manager: 'admin',\n}", "  owner: 'admin',\n  gerente: 'admin',\n}", "7b cópia = API"),
    ("409 volta a mandar ao botão que não existe", "'Equipe → Membros → Editar Membro → Permissões extras → Aplicativos → CRM. '", "'Vincular conta existente. '", "8 409: aponta o caminho"),
    ("409 cai na mensagem do sem id", "        reg.status === 409\n", "        reg.status === 0\n", "8 409: aponta o caminho"),
    ("sem id usa a mensagem do 409", "          : 'A resposta do cadastro não trouxe o id da conta. Nada foi gravado no CRM.',", "          : 'Aplicativos',", "8 201 sem id"),
    ("vincular não dá a entrada", "    await crmApi.darAcesso(dados.id, papelDePlataforma(dados.role))\n", "", "1 não membro + Novo usuário admin"),
]


def roda():
    r = subprocess.run(["node", TESTE], capture_output=True, text=True, cwd=AQUI)
    return r.returncode, [l for l in (r.stdout + r.stderr).splitlines() if l.startswith("FALHA")]


def main():
    original = open(CRM, encoding="utf8").read()
    cod, falhas = roda()
    if cod != 0:
        print("base ruim:", falhas)
        sys.exit(1)
    mortos, vivos = 0, []
    try:
        for nome, de, para, esperada in MUTANTES:
            if original.count(de) != 1:
                vivos.append(f"{nome}: âncora aparece {original.count(de)}× (precisa ser 1)")
                continue
            open(CRM, "w", encoding="utf8").write(original.replace(de, para, 1))
            try:
                cod, falhas = roda()
            finally:
                open(CRM, "w", encoding="utf8").write(original)
            if cod == 0:
                vivos.append(f"{nome}: VIVO (o teste passou com a mudança)")
            elif not any(esperada in l for l in falhas):
                vivos.append(f"{nome}: morreu, mas não no caso esperado ({esperada}): {falhas[:2]}")
            else:
                mortos += 1
                print(f"morto | {nome} | {len(falhas)} falha(s)")
    finally:
        open(CRM, "w", encoding="utf8").write(original)
    cod, _ = roda()
    print(f"mutantes {len(MUTANTES)} · mortos {mortos} · base no fim: {'verde' if cod == 0 else 'RUIM'}")
    for v in vivos:
        print(v)
    sys.exit(1 if vivos or cod else 0)


if __name__ == "__main__":
    main()
