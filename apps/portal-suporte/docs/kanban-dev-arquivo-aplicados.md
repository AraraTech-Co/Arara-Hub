# Arquivo semanal — Aplicado no Cliente

## Regra

- Cards em **Aplicado no Cliente** ficam no quadro durante a semana.
- **Toda segunda, à meia-noite** (`America/Sao_Paulo`), o agendador carimba `dev_arquivado_em` em todos os que ainda não têm.
- Sem `?arquivados=1`, o GET `/tickets/kanban?quadro=dev` esconde:
  1. cards com `dev_arquivado_em`, ou
  2. aplicados com data (`resolved_at` / `updated_at`) **antes** da segunda 00:00 da semana corrente  
     (limpa o histórico mesmo antes do primeiro job).
- Botão **Arquivados** na tela usa `?arquivados=1`.

## Ops

| Peça | Onde |
|------|------|
| Filtro do quadro | `GET /tickets/kanban` (literal em `routes.generated.ts`) |
| Job | `POST /dev/manutencao/arquivar-aplicados` (só agendador interno) |
| Relógio | `packages/api/src/apps/portal-suporte/agendador.ts` |
| Campo | `Ticket.dev_arquivado_em` (`scripts/kanban-dev-modelo.py --aplicar`) |
| Autor | `scripts/kanban-dev-arquivar-aplicados.py --gravar` |

```bash
python3 apps/portal-suporte/scripts/kanban-dev-modelo.py --aplicar
```
