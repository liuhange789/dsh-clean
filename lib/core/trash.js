import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readJson, statSafe } from '../kit/fsx.js'
import { newRestoreId } from './token.js'

/**
 * Recycle bin: every "delete" is a move into the trash directory plus a
 * manifest, so restore is a pure rename back and needs no privileges.
 */
export class Trash {
  constructor(root) {
    this.root = root
  }

  get manifestPath() {
    return path.join(this.root, 'manifests')
  }

  /** Move the given groups into a fresh restore id. */
  async moveGroups(groups, now = new Date()) {
    const restoreId = newRestoreId(now)
    const bin = path.join(this.root, 'trash', restoreId)
    await mkdir(bin, { recursive: true })
    const items = []
    let freed = 0
    for (const [index, group] of groups.entries()) {
      const base = path.basename(group.path) || `item-${index}`
      const target = path.join(bin, `${String(index).padStart(3, '0')}-${base}`)
      try {
        await rename(group.path, target)
        items.push({ from: group.path, to: target, bytes: group.bytes, kind: group.kind, files: group.files })
        freed += group.bytes
      } catch (error) {
        items.push({ from: group.path, to: null, bytes: 0, kind: group.kind, files: 0, error: message(error) })
      }
    }
    await mkdir(this.manifestPath, { recursive: true })
    const manifest = {
      restoreId,
      createdAt: now.toISOString(),
      freedBytes: freed,
      items,
    }
    await writeFile(path.join(this.manifestPath, `${restoreId}.json`), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    return manifest
  }

  /** Restore every item of one manifest. */
  async restore(restoreId) {
    const manifest = await readJson(path.join(this.manifestPath, `${restoreId}.json`), null)
    if (!manifest) return null
    let restored = 0
    let bytes = 0
    const failures = []
    for (const item of manifest.items) {
      if (!item.to) continue
      try {
        if (!(await statSafe(item.to))) {
          failures.push({ path: item.from, reason: 'backup already gone' })
          continue
        }
        await mkdir(path.dirname(item.from), { recursive: true })
        await rename(item.to, item.from)
        restored += 1
        bytes += item.bytes
      } catch (error) {
        failures.push({ path: item.from, reason: message(error) })
      }
    }
    return { restoreId, restored, bytes, failures, items: manifest.items.length }
  }

  /** Manifests still in the bin, newest first. */
  async list(manifestsRoot) {
    return manifestsRoot
  }
}

function message(error) {
  return error instanceof Error ? error.message : String(error)
}
