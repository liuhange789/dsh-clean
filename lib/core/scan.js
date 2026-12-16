import path from 'node:path'
import { dirSize, readDir, readText, statSafe, walk } from '../kit/fsx.js'
import { dshHome, isInside, profileDir } from '../kit/paths.js'
import { groupId } from './token.js'

const DAY = 24 * 60 * 60 * 1000

/** Newest mtime in a tree, used as "last used". */
async function newestMtime(target) {
  const info = await statSafe(target)
  let newest = info?.mtimeMs ?? 0
  const entries = await walk(target, { maxDepth: 5, maxEntries: 8000 })
  for (const entry of entries) {
    if (entry.mtime && entry.mtime > newest) newest = entry.mtime
  }
  return newest
}

async function measure(target) {
  const size = await dirSize(target, { maxDepth: 8 })
  const newest = await newestMtime(target)
  return { bytes: size.bytes, files: size.files, lastUsed: newest }
}

/** Only directories under the DSH home are ever reported. */
function withinHome(home, target) {
  return isInside(home, target)
}

async function generationsGroups(home, env) {
  const groups = []
  const profileRoot = path.join(home, 'profiles')
  const sessionRoot = path.join(home, 'sessions')
  const roots = [home, sessionRoot]
  for (const entry of await readDir(profileRoot)) {
    if (entry.isDirectory()) roots.push(path.join(profileRoot, entry.name))
  }
  const sessionEntries = await readDir(sessionRoot)
  for (const entry of sessionEntries) {
    if (entry.isDirectory()) roots.push(path.join(sessionRoot, entry.name))
  }
  for (const root of roots) {
    for (const entry of await readDir(root)) {
      if (!entry.isDirectory()) continue
      if (!/^\.?generations?$/.test(entry.name)) continue
      const target = path.join(root, entry.name)
      if (!withinHome(home, target)) continue
      for (const generation of await readDir(target)) {
        if (!generation.isDirectory()) continue
        const full = path.join(target, generation.name)
        const stats = await measure(full)
        groups.push({
          id: groupId('gen', full),
          kind: 'generations',
          path: full,
          bytes: stats.bytes,
          files: stats.files,
          lastUsed: stats.lastUsed,
          risk: stats.lastUsed < Date.now() - 7 * DAY ? 'safe' : 'careful',
          reason: 'old generation directory, rebuilt on demand',
        })
      }
    }
  }
  return groups
}

async function installLogGroups(home) {
  const groups = []
  const profiles = path.join(home, 'profiles')
  for (const profile of await readDir(profiles)) {
    if (!profile.isDirectory()) continue
    const logs = path.join(profiles, profile.name, '.plugin-manager', 'logs')
    if (!withinHome(home, logs)) continue
    for (const operation of await readDir(logs)) {
      if (!operation.isDirectory()) continue
      const full = path.join(logs, operation.name)
      const stats = await measure(full)
      if (stats.files === 0) continue
      groups.push({
        id: groupId('ilog', full),
        kind: 'install-logs',
        path: full,
        bytes: stats.bytes,
        files: stats.files,
        lastUsed: stats.lastUsed,
        risk: 'safe',
        reason: 'pnpm install log from a finished plugin operation',
      })
    }
  }
  return groups
}

async function logGroups(home, options) {
  const { includeLogs = true, logAgeDays = 30 } = options
  if (!includeLogs) return []
  const groups = []
  const roots = [path.join(home, 'logs'), path.join(home, 'log')]
  const cutoff = Date.now() - logAgeDays * DAY
  for (const root of roots) {
    for (const entry of await readDir(root)) {
      const full = path.join(root, entry.name)
      if (!withinHome(home, full)) continue
      const info = await statSafe(full)
      if (!info) continue
      if (entry.isDirectory()) {
        const newest = await newestMtime(full)
        if (newest > cutoff) continue
        const stats = await measure(full)
        groups.push({
          id: groupId('log', full),
          kind: 'logs',
          path: full,
          bytes: stats.bytes,
          files: stats.files,
          lastUsed: newest,
          risk: 'safe',
          reason: `no writes in ${logAgeDays} days`,
        })
        continue
      }
      if (!entry.isFile()) continue
      if (info.mtimeMs > cutoff) continue
      groups.push({
        id: groupId('log', full),
        kind: 'logs',
        path: full,
        bytes: info.size,
        files: 1,
        lastUsed: info.mtimeMs,
        risk: 'safe',
        reason: `no writes in ${logAgeDays} days`,
      })
    }
  }
  return groups
}

async function tarballGroups(home) {
  const groups = []
  const trashRoot = path.join(home, 'plugin-data', 'dsh-clean')
  for (const entry of await walk(home, { maxDepth: 3, maxEntries: 6000, includeExtensions: ['.tgz', '.tar.gz'] })) {
    if (entry.dir) continue
    if (isInside(trashRoot, entry.path)) continue
    if (entry.name.includes('node_modules')) continue
    groups.push({
      id: groupId('tgz', entry.path),
      kind: 'install-artifacts',
      path: entry.path,
      bytes: entry.size,
      files: 1,
      lastUsed: entry.mtime ?? 0,
      risk: 'safe',
      reason: 'packed tarball left behind by a manual install',
    })
  }
  return groups
}

async function duplicateModuleGroups(home, profileNames) {
  const byKey = new Map()
  for (const name of profileNames) {
    const pnpmDir = path.join(home, 'profiles', name, 'node_modules', '.pnpm')
    for (const entry of await readDir(pnpmDir)) {
      if (!entry.isDirectory()) continue
      const at = entry.name.lastIndexOf('@')
      if (at <= 0) continue
      const packageName = entry.name.slice(0, at)
      const version = entry.name.slice(at + 1)
      const key = `${packageName}@${version}`
      const target = path.join(pnpmDir, entry.name)
      const list = byKey.get(key) ?? []
      list.push({ profile: name, path: target })
      byKey.set(key, list)
    }
  }
  const groups = []
  for (const [key, copies] of byKey) {
    if (copies.length < 2) continue
    // Keep the copy in the newest profile, report the older duplicates.
    const sorted = await Promise.all(
      copies.map(async (copy) => {
        const info = await statSafe(copy.path)
        return { ...copy, mtime: info?.mtimeMs ?? 0 }
      }),
    )
    sorted.sort((a, b) => b.mtime - a.mtime)
    for (const copy of sorted.slice(1)) {
      const stats = await measure(copy.path)
      groups.push({
        id: groupId('dup', copy.path),
        kind: 'duplicate-modules',
        path: copy.path,
        bytes: stats.bytes,
        files: stats.files,
        lastUsed: copy.mtime,
        risk: 'careful',
        reason: `${key} also installed in another profile; this copy is only deleted, the profile still declares it`,
      })
    }
  }
  return groups
}

async function sessionGroups(home, options) {
  const { maxSessionMB = 8 } = options
  const groups = []
  const root = path.join(home, 'sessions')
  const limit = maxSessionMB * 1024 * 1024
  for (const entry of await walk(root, { maxDepth: 3, maxEntries: 20000 })) {
    if (entry.dir) continue
    if (!/^session.*\.jsonl(\.zstd)?$/.test(entry.name)) continue
    if (entry.size < limit) continue
    const workspace = path.relative(root, entry.path).split(path.sep)[0]
    groups.push({
      id: groupId('sess', entry.path),
      kind: 'session-logs',
      path: entry.path,
      bytes: entry.size,
      files: 1,
      lastUsed: entry.mtime ?? 0,
      risk: 'careful',
      reason: `session log larger than ${maxSessionMB} MB in workspace ${workspace}`,
    })
  }
  return groups
}

async function cacheGroups(home) {
  const groups = []
  const candidates = [path.join(home, 'storages', 'session_projcache'), path.join(home, 'cache')]
  for (const target of candidates) {
    const info = await statSafe(target)
    if (!info || !info.isDirectory()) continue
    if (!withinHome(home, target)) continue
    const stats = await measure(target)
    groups.push({
      id: groupId('cache', target),
      kind: 'caches',
      path: target,
      bytes: stats.bytes,
      files: stats.files,
      lastUsed: stats.lastUsed,
      risk: 'careful',
      reason: 'rebuildable projection cache; deleted entries are regenerated on next open',
    })
  }
  return groups
}

/**
 * Scan the DSH home for reclaimable space.
 * @param {object} options - scope, includeLogs, logAgeDays, maxSessionMB, env.
 */
export async function scanDisk(options = {}) {
  const env = options.env ?? process.env
  const home = dshHome(env)
  const scope = options.scope ?? 'home'
  const profileNames = (await readDir(path.join(home, 'profiles')))
    .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules')
    .map((entry) => entry.name)

  const groups = []
  const collect = async (fn) => {
    try {
      groups.push(...(await fn()))
    } catch {
      // One failing collector must not abort the scan.
    }
  }

  await collect(() => generationsGroups(home, env))
  await collect(() => installLogGroups(home))
  await collect(() => logGroups(home, options))
  await collect(() => tarballGroups(home))
  await collect(() => duplicateModuleGroups(home, profileNames))
  await collect(() => sessionGroups(home, options))
  if (scope !== 'profile') await collect(() => cacheGroups(home))

  if (scope === 'profile' && options.profile) {
    const prefix = profileDir(options.profile, env)
    return groups.filter((group) => isInside(prefix, group.path))
  }
  groups.sort((a, b) => b.bytes - a.bytes)
  return groups
}

/** Aggregate scan totals. */
export function summarize(groups) {
  const total = groups.reduce((sum, group) => sum + group.bytes, 0)
  const safe = groups.filter((group) => group.risk === 'safe').reduce((sum, group) => sum + group.bytes, 0)
  return { total, safe, careful: total - safe, count: groups.length }
}

/** Read a profile's declared plugin list, for the report header. */
export async function profilePluginCount(home) {
  const root = path.join(home, 'profiles')
  let count = 0
  for (const entry of await readDir(root)) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue
    const manifest = await readText(path.join(root, entry.name, 'package.json'))
    if (!manifest) continue
    try {
      count += Object.keys(JSON.parse(manifest).dependencies ?? {}).length
    } catch {
      // Ignore unparsable profile manifests.
    }
  }
  return count
}
