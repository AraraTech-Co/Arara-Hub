#!/usr/bin/env python3
# =============================================================================
# Ops do espelho GitHub Kanban Dev — NÃO usa o gh pessoal.
#
# Lê KEY_GITHUB (token da org) do ambiente e:
#   1. Confere se o token autentica
#   2. Lista Projects V2 da org AraraTech-Co e acha "Kanban Dev"
#   3. Imprime o node id (PVT_…) para AppSecret github_project_id (opcional)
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
PROJECT_TITLE = "Kanban Dev"
REPOS = ("SGC", "PDV", "SGI")


def gql(token: str, query: str, variables: dict | None = None):
    body = json.dumps({"query": query, "variables": variables or {}}).encode()
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=body,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/vnd.github+json",
            "User-Agent": "arara-portal-suporte-ops",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8", "replace") or "{}")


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
    for repo in REPOS:
        st, meta = rest_get(token, f"/repos/{ORG}/{repo}")
        print(f"  {ORG}/{repo}: HTTP {st}" + ("" if st < 300 else f" {meta.get('message')}"))

    print(f"== projectsV2 em {ORG} ==")
    st, data = gql(
        token,
        """
        query($login: String!) {
          organization(login: $login) {
            projectsV2(first: 40) {
              nodes { id title number url }
            }
          }
        }
        """,
        {"login": ORG},
    )
    if st >= 300 or data.get("errors"):
        print(f"HTTP {st}: {json.dumps(data, ensure_ascii=False)[:800]}")
        print("Se INSUFFICIENT_SCOPES: o token precisa de scope `read:project` / `project`.")
        sys.exit(1)

    nodes = (
        ((data.get("data") or {}).get("organization") or {})
        .get("projectsV2", {})
        .get("nodes")
        or []
    )
    alvo = None
    for n in nodes:
        print(f"  #{n.get('number')} {n.get('title')} → {n.get('id')}")
        if str(n.get("title") or "").strip().lower() == PROJECT_TITLE.lower():
            alvo = n
    if not alvo:
        print(f"\n! Project \"{PROJECT_TITLE}\" não encontrado.")
        sys.exit(1)

    print("\n== AppSecrets sugeridos (portal-suporte) ==")
    print("  github_pat         = <mesmo valor de KEY_GITHUB>")
    print(f"  github_project_id  = {alvo['id']}   # opcional; handler resolve pelo título se ausente")
    print(f"\nProject URL: {alvo.get('url')}")


if __name__ == "__main__":
    main()
