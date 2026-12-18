import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { formatBytes } from './kit/fsx.js'
import { createI18n } from './kit/i18n.js'
import { dshHome, pluginDataDir } from './kit/paths.js'
import { JsonStore } from './kit/store.js'
import { createLogger, registerCommand, registerTool } from './kit/host.js'
import { scanDisk, summarize } from './core/scan.js'
import { Trash } from './core/trash.js'
import { confirmToken, verifyToken } from './core/token.js'
import { renderApply, renderRestore, renderScan } from './core/render.js'
import { en, zh } from './i18n.js'

export const name = 'dsh-clean'
export const inject = ['tools', 'commands']

const DEFAULT_CONFIG = {
  trashRetentionDays: 7,
  includeLogs: true,
  logAgeDays: 30,
  maxSessionMB: 8,
  locale: 'auto',
  dataDir: '',
}

export function apply(ctx, config = {}) {
  const settings = { ...DEFAULT_CONFIG, ...config }
  const t = createI18n({ en, zh }, { locale: settings.locale }).t
  const log = createLogger(ctx, name)
  const dataDir = settings.dataDir || pluginDataDir(name)
  const secretStore = new JsonStore(path.join(dataDir, 'state.json'), { secret: null })
  const trash = new Trash(dataDir)
  const ready = secretStore.load().then(async (state) => {
    if (!state.secret) {
      await secretStore.save({ ...state, secret: randomBytes(24).toString('hex') })
      return secretStore.value
    }
    return state
  })
  const disposers = []

  const runScan = async (options = {}) => {
    const groups = await scanDisk({ ...settings, ...options })
    const summary = summarize(groups)
    const { secret } = await ready
    const token = groups.length
      ? confirmToken(
          groups.map((group) => group.id),
          secret,
        ).token
      : null
    return {
      groups,
      summary,
      token,
      text: renderScan(
        { ...summary, groups },
        t,
        { retentionDays: settings.trashRetentionDays, token, home: dshHome() },
      ),
    }
  }

  /**
   * Ask the host's own approval hook when the runtime exposes one. Returns
   * `true` / `false`, or `null` when no hook is available (then the explicit
   * `approved` flag is the only remaining source of approval).
   */
  const resolveApproval = async (sources, selected) => {
    const hook =
      ctx?.permissions?.requestApproval ??
      ctx?.requestApproval ??
      ctx?.host?.confirm ??
      sources.find((src) => typeof src?.requestApproval === 'function')?.requestApproval
    if (typeof hook !== 'function') return null
    try {
      return Boolean(
        await hook({
          action: 'cleanup',
          groups: selected.map((group) => ({
            id: group.id,
            kind: group.kind,
            path: group.path,
            bytes: group.bytes,
            files: group.files,
          })),
        }),
      )
    } catch {
      return false
    }
  }

  const runApply = async (ids, token, commit, options = {}) => {
    const wanted = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))]
    if (!wanted.length) throw new Error(t('empty'))
    const scan = await runScan(options)
    const known = new Map(scan.groups.map((group) => [group.id, group]))
    const unknown = wanted.filter((id) => !known.has(id))
    if (unknown.length) throw new Error(t('unknownIds', { ids: unknown.join(', ') }))
    const { secret } = await ready
    const verdict = verifyToken(token, wanted, secret)
    if (!verdict.ok) throw new Error(t('badToken', { reason: verdict.reason }))
    const selected = wanted.map((id) => known.get(id))
    const bytes = selected.reduce((sum, group) => sum + group.bytes, 0)
    const preview = renderScan({ ...scan.summary, groups: selected }, t, { home: dshHome() })
    if (!commit) {
      return t('dryRun', { count: selected.length, bytes: formatBytes(bytes) }) + `\n\n${preview}`
    }
    // The scan token binds the selection for integrity only. It is NOT an
    // authorization to move files: actual approval must come from the host
    // hook or an explicit user-confirmed flag, otherwise this stays dry-run.
    const hookApproval = await resolveApproval(options.sources ?? [], selected)
    const approved = hookApproval ?? (options.approved === true)
    if (!approved) {
      return t('approvalPending', { count: selected.length, bytes: formatBytes(bytes) }) + `\n\n${preview}`
    }
    const manifest = await trash.moveGroups(selected)
    log.info(`moved ${selected.length} groups (${manifest.freedBytes} bytes) to ${manifest.restoreId}`)
    return renderApply(manifest, t)
  }

  const runRestore = async (restoreId) => {
    const id = String(restoreId ?? '').trim()
    if (!id) throw new Error(t('usage'))
    const result = await trash.restore(id)
    if (!result) throw new Error(t('restoreMissing', { restoreId: id }))
    log.info(`restored ${result.restored} items from ${id}`)
    return renderRestore(result, t)
  }

  disposers.push(
    registerCommand(ctx, {
      name: 'clean-scan',
      description: 'Find old generations, duplicate deps, caches and logs under the DSH home and print what each one holds.',
      input: '[home|profile]',
      handler: async (raw) => {
        const scope = raw === 'profile' ? 'profile' : 'home'
        const scan = await runScan({ scope })
        return scan.text
      },
    }),
  )

  disposers.push(
    registerCommand(ctx, {
      name: 'clean-apply',
      description: 'Move the selected groups into the recycle bin. Dry-run unless --commit is passed.',
      input: '<id,id> <token> [--commit]',
      handler: async (raw, invocation) => {
        const tokens = raw.split(/\s+/).filter(Boolean)
        const commit = tokens.includes('--commit')
        const rest = tokens.filter((token) => token !== '--commit')
        const [idsPart, token] = rest
        if (!idsPart || !token) throw new Error(t('usage'))
        return runApply(idsPart.split(','), token, commit, { sources: [ctx, invocation] })
      },
    }),
  )

  disposers.push(
    registerCommand(ctx, {
      name: 'clean-restore',
      description: 'Restore everything moved by one clean-apply run.',
      input: '<restoreId>',
      handler: async (raw) => runRestore(raw),
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'clean_scan',
      description:
        'Scan the DSH home for reclaimable disk space: old generations, duplicate node_modules, install logs, caches and oversized session files. Read-only, nothing is deleted. Use when the user asks where disk space went or before cleanup. Do not use on project directories; this only reads the DSH home.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scope: { type: 'string', enum: ['home', 'profile', 'all'], description: 'Scan scope, default home' },
          profile: { type: 'string', description: 'Profile name when scope=profile' },
        },
      },
      async execute(args) {
        const scan = await runScan({ scope: args.scope ?? 'home', profile: args.profile })
        return scan.text
      },
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'clean_apply',
      description:
        'Move selected clean_scan groups into the recycle bin. Defaults to dry-run; the scan token alone does not authorize moving files. Files move only after the host hook approves, or when approved=true is passed after the user confirmed the ids. Never deletes outside the DSH home and never touches project directories.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ids: { type: 'array', items: { type: 'string' }, description: 'Group ids printed by clean_scan' },
          confirmToken: { type: 'string', description: 'Token returned by clean_scan for exactly these ids; binds the selection, it is not an authorization to move files' },
          commit: { type: 'boolean', description: 'false (default) = dry-run, true = attempt to move to recycle bin' },
          approved: { type: 'boolean', description: 'true only after the user or host confirmed the cleanup; required when no host approval hook is available' },
        },
        required: ['ids', 'confirmToken'],
      },
      async execute(args, exec) {
        return runApply(args.ids ?? [], args.confirmToken, args.commit === true, {
          approved: args.approved === true,
          sources: [ctx, exec],
        })
      },
    }),
  )

  disposers.push(
    registerTool(ctx, {
      name: 'clean_restore',
      description:
        'Restore everything moved by one clean_apply run, using the restoreId it returned. Use when the user says something broke after cleanup.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          restoreId: { type: 'string', description: 'restoreId from clean_apply' },
        },
        required: ['restoreId'],
      },
      async execute(args) {
        return runRestore(args.restoreId)
      },
    }),
  )

  return () => {
    for (const dispose of disposers) {
      try {
        dispose?.()
      } catch {
        // Disposal is best effort.
      }
    }
  }
}
