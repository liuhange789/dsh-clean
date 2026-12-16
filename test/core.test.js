import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { scanDisk, summarize } from '../src/core/scan.js'
import { confirmToken, verifyToken, newRestoreId } from '../src/core/token.js'

async function makeHome() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-clean-'))
  const profile = path.join(home, 'profiles', 'web')
  await mkdir(path.join(profile, 'node_modules', '.pnpm', 'left-pad@1.0.0'), { recursive: true })
  await mkdir(path.join(profile, 'node_modules', '.pnpm', 'right-pad@2.0.0'), { recursive: true })
  await mkdir(path.join(profile, '.plugin-manager', 'logs', 'operation-1'), { recursive: true })
  await writeFile(path.join(profile, '.plugin-manager', 'logs', 'operation-1', 'pnpm.log'), 'x'.repeat(2048))
  await writeFile(path.join(profile, 'package.json'), JSON.stringify({ name: 'p', dependencies: { a: '1.0.0' } }))
  // A second profile with the same package@version, which is the duplicate case.
  const other = path.join(home, 'profiles', 'old')
  await mkdir(path.join(other, 'node_modules', '.pnpm', 'left-pad@1.0.0'), { recursive: true })
  await writeFile(path.join(other, 'package.json'), JSON.stringify({ name: 'o', dependencies: { a: '1.0.0' } }))
  // Old generation directory.
  await mkdir(path.join(profile, '.generations', 'gen-0001'), { recursive: true })
  await writeFile(path.join(profile, '.generations', 'gen-0001', 'blob.bin'), Buffer.alloc(4096))
  // Old log file.
  await mkdir(path.join(home, 'logs'), { recursive: true })
  const old = path.join(home, 'logs', 'dsh-old.log')
  await writeFile(old, 'y'.repeat(1024))
  const ancient = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)
  const { utimes } = await import('node:fs/promises')
  await utimes(old, ancient, ancient)
  return home
}

test('scan finds generations, install logs and duplicate modules', async () => {
  const home = await makeHome()
  try {
    const env = { DSH_HOME: home }
    const groups = await scanDisk({ env, scope: 'home' })
    const kinds = new Set(groups.map((group) => group.kind))
    assert.ok(kinds.has('generations'), 'expected a generations group')
    assert.ok(kinds.has('install-logs'), 'expected install logs')
    assert.ok(kinds.has('duplicate-modules'), 'expected duplicate modules')
    for (const group of groups) {
      assert.ok(group.path.startsWith(home), `group escaped the home: ${group.path}`)
      assert.ok(group.bytes >= 0)
      assert.ok(['safe', 'careful', 'keep'].includes(group.risk))
    }
    const summary = summarize(groups)
    assert.ok(summary.total >= 2048 + 1024)
    assert.ok(summary.safe > 0)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('scan never reports paths outside the DSH home', async () => {
  const home = await makeHome()
  try {
    const groups = await scanDisk({ env: { DSH_HOME: home }, scope: 'home' })
    for (const group of groups) {
      assert.equal(group.path.startsWith(home), true)
      assert.equal(group.path.includes('..'), false)
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('confirm token is bound to the ids and expires', () => {
  const secret = 'secret'
  const ids = ['gen-1', 'log-2']
  const { token } = confirmToken(ids, secret)
  assert.equal(verifyToken(token, ids, secret).ok, true)
  assert.equal(verifyToken(token, ['gen-1'], secret).ok, false)
  assert.equal(verifyToken(token, ids, 'other').ok, false)
  const expired = confirmToken(ids, secret, -1000)
  assert.equal(verifyToken(expired.token, ids, secret).ok, false)
  assert.equal(verifyToken('', ids, secret).ok, false)
})

test('restore ids are unique and sortable', () => {
  const a = newRestoreId(new Date('2026-12-16T10:00:00Z'))
  const b = newRestoreId(new Date('2026-12-16T10:00:01Z'))
  assert.ok(a.startsWith('20261216100000'))
  assert.notEqual(a, b)
})
