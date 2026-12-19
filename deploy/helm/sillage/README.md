# Sillage Helm chart

Deploys Sillage on Kubernetes from the `ghcr.io/marlburrow/sillage` image. It is
the same deployment as `deploy/docker-compose.example.yml`: same volumes, same
constraints.

## Install

```bash
helm install sillage ./deploy/helm/sillage \
  --namespace sillage --create-namespace \
  --set storage.data.storageClass=<a-block-storage-class> \
  --set storage.home.storageClass=<a-block-storage-class> \
  --set ingress.enabled=true \
  --set ingress.host=sillage.example.com
```

Then create the first account, which is admin. The command reads stdin, hence
the `-it`:

```bash
kubectl -n sillage exec -it deploy/sillage -- node /app/server/cli/user-create.js
```

## What it deploys

| Object | Role |
|---|---|
| `Deployment` | one replica, `Recreate` strategy |
| `Service` | ClusterIP on 7317 |
| `PersistentVolumeClaim` ×1–3 | `data` (required), `home`, `workspace` |
| `ConfigMap` | `config.toml`, only when `config` is set |
| `Ingress` | optional |

## Things to know

**One replica, never two.** The state lives in a SQLite database in WAL mode on a
`ReadWriteOnce` volume. Two pods writing to it means corruption. That is why
`replicas` is not exposed in the values, and why the strategy is `Recreate`: a
rolling update would start the new pod before stopping the old one, and it would
wait forever on a volume the old pod still holds. A short downtime is the trade.

**No NFS for the `data` volume.** SQLite relies on file locks that NFS does not
implement reliably. And leaving `storageClass` empty is not a neutral choice:
when several StorageClasses are marked as default, Kubernetes reports nothing and
silently picks the most recently created one. Name a block storage class
explicitly.

**The agent CLIs are not in the image.** They weigh several hundred MB each (OpenCode alone, 353 MB). Sillage
installs the ones you use from the UI, into the `data` volume, so they survive
pod replacement. You then authenticate them from inside the pod
(`kubectl exec -it ... -- bash`); the `home` volume keeps their credentials
(`~/.claude`, `~/.codex`, `~/.local/share/opencode`, where OpenCode also keeps its
sessions, `~/.grok` for Grok Build, `~/.copilot` for GitHub Copilot and `~/.gemini`
for Antigravity) across restarts.

**The agents' browsers need user namespaces.** They are off by default (**Settings ›
Agent tools**), and install like the CLIs. Chromium opens pages in a sandbox made of
user namespaces, which the `RuntimeDefault` seccomp profile forbids. Kubernetes applies
no seccomp profile unless the pod or the kubelet (`--seccomp-default`) asks for one, so
most clusters have nothing to change. Where yours does, set
`containerSecurityContext.seccompProfile.type` to `Unconfined`, or to `Localhost` with
[`sillage-seccomp.json`](../../sillage-seccomp.json) copied to the nodes and named in
`localhostProfile`. Nothing else is needed: no capability, no privileged pod. Count about
300 MB of the pod's memory per open browser, six at most.

**The pod needs egress** to the npm registry (installing the CLIs), the GitHub
API (update check), the agent APIs and the browsers' Web Push endpoints, plus
`cdn.playwright.dev` to download the agents' browser. A strict NetworkPolicy will break
CLI installation.

**Sillage does not do TLS.** Terminate it at the ingress. The server runs with
`trustProxy`, so it trusts `X-Forwarded-*` headers: do not expose the Service
directly.

**Back up `<data>/secret.key` along with the database.** That AES-256-GCM key
encrypts stored secrets and git credentials; losing it makes them unreadable even
with an intact database. The PVCs the chart creates carry
`helm.sh/resource-policy: keep`, so they survive `helm uninstall`.

## Main values

| Key | Default | Notes |
|---|---|---|
| `image.tag` | `""` (= `appVersion`) | prefer a pinned tag over `latest` |
| `storage.data.storageClass` | `""` | **set this**, block storage |
| `storage.data.size` | `20Gi` | the database grows with history |
| `storage.home.enabled` | `true` | agent CLI credentials |
| `storage.workspace.enabled` | `false` | your git repositories |
| `config` | `""` | contents of `config.toml` |
| `resources.limits.memory` | `3Gi` | ~110 MB daemon + 400–500 MB per session, more with agents' browsers |
| `containerSecurityContext.seccompProfile` | unset | `type: Unconfined` for the agents' browsers, only where `RuntimeDefault` applies |
| `ingress.className` | `nginx` | set it to match your controller |

Behind an ingress, set `[server] public_url = "https://sillage.example.com"` in
`config` (or the Public URL in onboarding). It pins the public Host and browser
Origin for WebSockets and writes, and fixes the root of generated links. Health
probes can still use the listener's address. Without a public URL, browser origins
must match the request Host and protocol, but hosts are not restricted: configure
the public URL to reject unrecognised domains, including DNS rebinding. Reverse
proxies must preserve Host and set X-Forwarded-Proto to the browser-facing protocol.

Every other value is commented in `values.yaml`.

## Upgrade

```bash
helm upgrade sillage ./deploy/helm/sillage --reuse-values --set image.tag=<version>
```

Schema migrations run at server startup, before the port opens, so no init Job is
needed. On a large database they take a while, which the `startupProbe` tolerates
(up to 5 minutes by default).

## Probes

All three probes target `/api/health`, not `/health`: any unknown route falls
back to the SPA, which answers `200` with HTML, so a probe on `/health` would
stay green with a broken server. `/api/health` returns JSON and needs no
authentication.
