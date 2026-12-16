# Clean Room — reclaim the disk your plugins left behind

Every DSH upgrade leaves a generation behind, every install leaves logs, every profile keeps a store of packages nobody loads any more. Clean Room finds those bytes and shows what each group holds before anything moves. Dry-run by default, recycle bin on apply, one command to restore, and it never touches your project files.

## Install

```bash
dsh plugin --profile web add @liuhange/dsh-clean
```

Then just ask in plain language, or run the slash command:

- `/clean-scan`  scan from the command line
- or ask in words and let the model pick the tool

## What it gives you

- Groups by kind: generations, install logs, logs, tarballs, duplicate modules, oversized sessions, caches.
- Every path is proven to be inside the DSH home before it is reported.
- Apply needs a confirm token computed from the exact ids you picked, so a stale plan cannot delete something else.
- Recycle bin keeps items for seven days, then they are gone.

## Tools the model can call

| Tool | What it does | Risk |
| --- | --- | --- |
| `clean_scan` | read-only scan with sizes and a confirm token | R0 read-only |
| `clean_apply` | move chosen groups to the recycle bin (dry-run unless commit=true) | R1 local write |
| `clean_restore` | restore one batch by its restore id | R1 local write |

## Commands you can type

| Command | What it does |
| --- | --- |
| `/clean-scan` | scan from the command line |
| `/clean-apply` | apply with ids and a token |
| `/clean-restore` | restore a previous batch |

## What you actually see

```text
34.6 KB reclaimable, 0 B of it safe to rebuild
11 groups under <home>

| id | kind | size | last used | risk | path |
| --- | --- | --- | --- | --- | --- |
| cache-85f619ff | caches | 34.6 KB | today | confirm | <home>/storages/… |
| ilog-ec4b4c89 | install logs | 0 B | today | safe | <home>/profiles/… |

Nothing is deleted yet. Apply with the ids you want, plus the confirm token from this scan.
```

## Compatibility

- `dsh` >= 0.2.2-rc.5 < 0.3.0, tested on 0.2.2-rc.5. Node >= 20.
- Ships as a DSH bundle (`dsh.bundle.patch` + `cordis.patch.yml`), so `--dump-config` shows a `# == @liuhange/dsh-clean` layer.
- MIT. No account, no telemetry, no backend, and no API key of its own: it uses the model DSH already has.

## Safety and data

Reports only what is inside the DSH home. Deletion is a move into its own recycle bin under the DSH home, restorable for seven days. Project directories are never scanned or touched.

## Limits

It measures what is on disk, not what is safe to lose. A cache marked `confirm` may be slow to rebuild; the plugin says which kind it is and leaves the decision to you.

---

[中文说明](./README.zh.md)
