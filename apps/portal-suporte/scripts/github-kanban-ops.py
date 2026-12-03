#!/usr/bin/env python3
# =============================================================================
# Ops do espelho GitHub (Issue apenas) — NÃO usa o gh pessoal.
#
# Lê KEY_GITHUB (token da org) do ambiente e:
#   1. Confere se o token autentica
#   2. Confere acesso aos repos SGC, PDV, SGI
#
#   KEY_GITHUB=… python3 scripts/github-kanban-ops.py
# =============================================================================

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

ORG = "AraraTech-Co"
REPOS = ("SGC", "PDV", "SGI")


def rest_get(token: str, path: str):
    req = urllib.request.Request(
        f"https://api.github.com{path}",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "arara-portal-suporte-ops",
            "X-GitHub-Api-Version": "2022-11-28",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw or "{}")
        except Exception:
            return e.code, {"message": raw[:400]}


def main():
    token = (os.environ.get("KEY_GITHUB") or "").strip()
    if not token:
        print("Defina KEY_GITHUB no ambiente (token da org, não o gh pessoal).", file=sys.stderr)
        sys.exit(2)

    print("== auth ==")
    st, user = rest_get(token, "/user")
    if st >= 300:
        print(f"HTTP {st}: {user}")
        sys.exit(1)
    print(f"ok como {user.get('login')}")

    print("== repos ==")
    falhou = False
    for repo in REPOS:
        st, meta = rest_get(token, f"/repos/{ORG}/{repo}")
        print(f"  {ORG}/{repo}: HTTP {st}" + ("" if st < 300 else f" {meta.get('message')}"))
        if st >= 300:
            falhou = True

    print("\n== AppSecret sugerido (portal-suporte) ==")
    print("  github_pat = <mesmo valor de KEY_GITHUB>")
    print("  (github_project_id não é mais usado — sem espelho de Project/Kanban)")

    if falhou:
        sys.exit(1)


if __name__ == "__main__":
    main()
