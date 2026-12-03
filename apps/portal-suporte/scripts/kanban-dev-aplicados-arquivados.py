#!/usr/bin/env python3
# =============================================================================
# DEPRECATED (03/12/2026) — substituído por kanban-dev-arquivar-aplicados.py
#
# A regra deixou de ser "7 dias rolando" e passou a ser arquivo semanal
# (segunda 00:00 BRT + carimbo `dev_arquivado_em`). Use:
#
#   python3 scripts/kanban-dev-arquivar-aplicados.py --gravar
# =============================================================================

import sys

print("Este script foi substituído por kanban-dev-arquivar-aplicados.py", file=sys.stderr)
sys.exit(2)
