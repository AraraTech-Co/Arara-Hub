#!/usr/bin/env bash
# Passos do workflow central-gestao-registrar.yml, fora do YAML para poderem ser testados.
set -euo pipefail
: "${SSH_CONFIG:?}" "${NOME:?}"
[[ "$NOME" =~ ^central-gestao-registrar-[0-9]+-[0-9]+$ ]] || { echo "NOME inválido"; exit 1; }
C=arara-platform-prd
AQUI="$(cd "$(dirname "$0")" && pwd)"
remoto() { ssh -F "$SSH_CONFIG" deploy-target "$@"; }

case "${1:-}" in
  executar)
    # "Só tabelas" publica os models sem a lista: nada vai pela entrada padrão.
    SO=""
    if [ "${SO_TABELAS:-}" = "true" ]; then SO="--so-tabelas"; fi
    [ -n "$SO" ] || [ -n "${PESSOAS:-}" ] || { echo "Secret CENTRAL_GESTAO_PESSOAS ausente"; exit 1; }
    FLAG=""
    if [ "${APLICAR:-}" = "true" ]; then FLAG="--aplicar"; fi
    # Só código vai para o contêiner, em /app para o Node achar o @prisma/client.
    tar -C "$AQUI" -cf - registrar.mjs models.json |
      remoto "docker exec -i -u root $C sh -c 'mkdir /app/$NOME && tar -C /app/$NOME --no-same-owner -xf - && chmod -R a+rX /app/$NOME'"
    if [ -n "$SO" ]; then
      remoto "docker exec -i -w /app $C node $NOME/registrar.mjs $SO $FLAG" < /dev/null
    else
      printf '%s' "$PESSOAS" | remoto "docker exec -i -w /app $C node $NOME/registrar.mjs --pessoas - $FLAG"
    fi
    ;;
  limpar)
    remoto "docker exec -u root $C sh -c 'rm -rf /app/$NOME && test ! -e /app/$NOME'"
    echo "limpo. Após falha ou cancelamento, rode a SIMULAÇÃO antes de repetir: a gravação pode ter terminado."
    ;;
  *) echo "uso: executar|limpar"; exit 2 ;;
esac
