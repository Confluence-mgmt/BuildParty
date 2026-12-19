# 0026g: the jail's root steps never see a run's env; game servers open no connections

- Status: accepted (T-26g, Dec 18 2026) · Depends on: 0026c (T-26c), 0026e (T-26e)
- Must hold before: T-47 (real workers inside parties)
- Source: read-only spot-check of PR 87/88 (Dec 18 06:00 UTC), findings H1, H2, M1, M2.

## Context

The worker jail held against every escape tried from inside it. The holes were
around it:

- **H1.** `unshare` and `jail.sh` run as root (the supervisor, uid mode) or
  namespace root (userns mode) on the host file system, before the jail
  exists. They were started with the run's own env, so `BASH_ENV` ran a
  script as uid 0 with full capabilities (probe P2), `LD_PRELOAD` would load
  a library into them, and `PATH` chose which `mount`, `setpriv` and `chroot`
  ran as root.
- **H2.** Game servers keep the host network, so AI-written game code could
  dial the app on loopback, the metrics listener, other compose services and
  Fly's private network.
- **M1.** Only `harness run` refused real workers without isolation; the gates
  and e2e CLIs passed `--allow-unisolated` through.
- **M2.** The sweep kept any link named `.local/share/godot/export_templates`,
  wherever it pointed (probe P3: a game server's link to `/data` survived).

## Decision

1. **Fixed env for the root steps, run env at the last step.** `jailEnv()`
   (`server/sandbox/src/core.ts`) is the only env `unshare` starts with:
   `PATH=/usr/sbin:/usr/bin:/sbin:/bin` plus each run variable renamed
   `BP_RUNENV_<name>`, a prefix no shell or loader reads. jail.sh exports the
   fixed PATH itself, collects and unsets the renamed variables, and applies
   them with `/usr/bin/env -i` as the argument of `setpriv`: after the uid
   drop, after every capability is gone, inside the new root. Values stay in
   process env (owner-readable), never in argv (world-readable `cmdline`).
2. **Refused names.** `BASH_ENV`, `ENV`, `LD_*`, `GCONV_PATH`, `SHELLOPTS`,
   `BASHOPTS`, `PS4` and `BASH_XTRACEFD` (any case), and any name that is not
   a plain shell name, are refused for every run: `runGodot` throws before
   starting anything, and the supervisor refuses the spawn (exit 126). They
   could only hurt the run itself now, but nothing needs them.
3. **Egress lock.** At start the supervisor adds one OUTPUT rule per IP
   family (`iptables`, `ip6tables`): `-m owner --uid-owner 61001-61257 -m
   conntrack ! --ctstate ESTABLISHED,RELATED -j REJECT` (every slot uid and the
   start-up probe's). Anything a run sends that is not a reply (new, invalid or
   untracked) is refused; replies on the connections the app's `/play` proxy
   opens to a world flow. The rule is checked with `-C` first, so a restart
   never adds a second, and checked again before every run with a network (put
   back if it was flushed, else that run is refused; a later run tries again,
   so a moment of xtables lock contention never takes worlds down for good;
   3 s timeouts, since this runs in the supervisor's socket handler). ip6tables is skipped on a
   kernel without IPv6 (`/proc/net/if_inet6` missing): nothing to lock there.
   When it cannot be added, runs with a network (game servers) are refused,
   unless `BP_SANDBOX_EGRESS=open` outside production (a dev host without
   iptables). The image installs iptables; compose adds `CAP_NET_ADMIN`; Fly
   VMs run the entrypoint as real root and should need nothing (to check on
   the first Fly deploy: the supervisor logs "egress locked").
   In production `runGodot` itself also refuses a run with a network unless
   it is in uid mode, so a supervisor that died or never started (the app
   then falls back to userns) or `BP_SANDBOX=off` never starts a world
   without the lock.
   *Why the supervisor, not `deploy/entrypoint.sh`:* the supervisor owns the
   uid range (`BP_SANDBOX_UID_BASE`, `BP_SANDBOX_SLOTS`), and the refusal when
   the rule is missing has to live where runs are vetted.
4. **Refusal in `runSandboxed`.** A run with a filesystem policy that cannot
   be jailed throws when `realWorkers()` is true (`BP_WORKERS=real`, or
   production), whatever `requireIsolation` says. Every caller (harness, gates,
   e2e, T-47's party wiring) gets it for free.
5. **Template link: exact target, export and import only.** `sweep(dir,
   { templates })` keeps a link at `.local/share/godot/export_templates` only
   when it points exactly at the real templates folder (`hostTemplatesDir()`
   in userns mode; `BP_SANDBOX_TEMPLATES`, default
   `/home/node/.local/share/godot/export_templates`, in the supervisor), and
   only for `export` and `import` runs (`keepsTemplateLink`). Game servers
   (`templates: false`) and worker runs never keep one.

## Not covered (open, see docs/progress/T-26g.md)

- Userns mode (CI, dev) has no egress lock: it needs root. Production refuses
  game servers outside uid mode (point 3).
- Abstract Unix sockets are per network namespace: a game server could still
  reach a host process listening on one. A netns per world (only its port
  forwarded) closes this and H2 for good.
- Disk quota and tmpfs memory (spot-check M3), L1-L5.

## Borrowed from

- Env scrubbing before privileged steps: the same rule as sudo's `env_reset`
  and bubblewrap's `--clearenv` (start privileged code with a known env, apply
  the caller's only after dropping); `env -i` from coreutils.
- Egress by owner: the iptables `owner` and `conntrack` matches, as used by
  Tor's transparent-proxy and Android's per-uid firewall (netd) setups.
