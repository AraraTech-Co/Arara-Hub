#!/usr/bin/env python3
# =============================================================================
# Migração: cards Dev sem produto → product = "Geral".
#
# Sem categoria = quadro=dev e product/github_repo vazios ou fora de
# SGC|PDV|SGI|Geral. Não inventa github_repo (Geral não é repo GitHub).
#
#   python3 scripts/kanban-dev-produto-geral.py            # simula
#   python3 scripts/kanban-dev-produto-geral.py --aplicar
# =============================================================================

import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARCA = "scripts/kanban-dev-produto-geral.py"
PRODUTOS_OK = {"SGC", "PDV", "SGI", "GERAL"}


def env():
    vals = {}
    for linha in open(os.path.join(RAIZ, ".env.local")):
        linha = linha.strip()
        if linha and not linha.startswith("#") and "=" in linha:
            k, v = linha.split("=", 1)
            vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals["NEXT_PUBLIC_ARARA_API_URL"], vals["ARARA_API_KEY"]


API, KEY = env()
APP = f"{API}/v1/apps/portal-suporte"


def req(url, metodo="GET", dados=None):
    corpo = json.dumps(dados).encode() if dados is not None else None
    cab = {"x-api-key": KEY}
    if corpo:
        cab["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=corpo, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=180) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")[:400]


def produto_do(t):
    cru = str(t.get("product") or t.get("github_repo") or "").strip().upper()
    return cru if cru in PRODUTOS_OK else ""


def listar_tickets():
    last = None
    for path in (
        f"{APP}/models/Ticket/records?limit=5000",
        f"{APP}/data/Ticket?limit=5000",
    ):
        c, d = req(path)
        last = (c, d)
        if c >= 300:
            continue
        if isinstance(d, list):
            return d
        return d.get("data") or d.get("records") or d.get("items") or []
    print(f"❌ listar tickets HTTP {last[0] if last else '?'} {last[1] if last else ''}")
    sys.exit(1)


def patch_ticket(tid, body):
    last = (500, "sem tentativa")
    for path in (
        f"{APP}/models/Ticket/records/{tid}",
        f"{APP}/data/Ticket/{tid}",
    ):
        cc, resp = req(path, "PATCH", body)
        last = (cc, resp)
        if cc < 300:
            return cc, resp
    return last


def main():
    aplicar = "--aplicar" in sys.argv
    rows = listar_tickets()

    alvos = [
        t for t in rows
        if str(t.get("quadro") or "suporte") == "dev" and not produto_do(t)
    ]
    print(f"   {len(alvos)} card(s) Dev sem produto → Geral  ({MARCA})")
    if not alvos:
        return

    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    ok = 0
    for t in alvos:
        tid = t.get("id")
        num = t.get("dev_ticket_number") or t.get("ticket_number") or tid
        print(f"   {'→' if aplicar else ' '} {num}  product=Geral")
        if not aplicar:
            continue
        cc, resp = patch_ticket(tid, {"product": "Geral", "updated_at": now})
        if cc >= 300:
            print(f"      ❌ {num}: HTTP {cc} {resp}")
            sys.exit(1)
        ok += 1

    if not aplicar:
        print("\n   (simulação — use --aplicar)")
    else:
        print(f"\n   ✓ {ok} card(s) atualizados")


if __name__ == "__main__":
    main()
