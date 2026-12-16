import { formatBytes } from '../kit/fsx.js'
import { table, truncate } from '../kit/md.js'

function rel(home, target) {
  const base = String(home ?? '')
  const value = String(target ?? '')
  if (!base) return value
  return value.startsWith(base) ? `<home>${value.slice(base.length)}` : value
}

function when(timestamp) {
  if (!timestamp) return 'unknown'
  const days = Math.max(0, Math.round((Date.now() - Number(timestamp)) / (24 * 60 * 60 * 1000)))
  if (days === 0) return 'today'
  return `${days}d ago`
}

/** Render a scan report: fixed headline first, then the group table. */
export function renderScan(report, t, options = {}) {
  const { home = '', token = null, retentionDays = 7 } = options
  const lines = [`${t('headline', { total: formatBytes(report.total), safe: formatBytes(report.safe) })}`]
  if (!report.groups.length) {
    lines.push('', t('noGroups', { home: '<home>' }))
    return lines.join('\n')
  }
  lines.push(t('groups', { count: report.groups.length, home: '<home>' }))
  lines.push('')
  lines.push(
    table(
      [t('col.id'), t('col.kind'), t('col.size'), t('col.lastUsed'), t('col.risk'), t('col.path')],
      report.groups.map((group) => [
        group.id,
        t(`kind.${group.kind}`),
        formatBytes(group.bytes),
        when(group.lastUsed),
        t(`risk.${group.risk}`),
        truncate(rel(home, group.path), 70),
      ]),
    ),
  )
  lines.push('')
  if (token) {
    const ids = report.groups.map((group) => group.id).join(',')
    lines.push(t('next'))
    lines.push(t('nextCommand', { ids, token }))
  } else {
    lines.push(t('next'))
  }
  lines.push(t('retention', { days: retentionDays }))
  return lines.join('\n')
}

/** Render the apply result. */
export function renderApply(manifest, t) {
  const lines = [t('applied', { count: manifest.items.filter((item) => item.to).length, bytes: formatBytes(manifest.freedBytes), restoreId: manifest.restoreId })]
  const failures = manifest.items.filter((item) => !item.to)
  if (failures.length) {
    lines.push('', t('applyFailures', { count: failures.length }))
    for (const failure of failures) lines.push(`- ${rel('', failure.from)}: ${failure.error}`)
  }
  return lines.join('\n')
}

/** Render the restore result. */
export function renderRestore(result, t) {
  const lines = [t('restored', { count: result.restored, bytes: formatBytes(result.bytes) })]
  if (result.failures.length) {
    lines.push('', t('restoreFailures', { count: result.failures.length }))
    for (const failure of result.failures) lines.push(`- ${failure.path}: ${failure.reason}`)
  }
  return lines.join('\n')
}
