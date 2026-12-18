import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply, name, inject } from '../src/index.js'

function mockCtx() {
  const commands = new Map()
  const tools = new Map()
  return {
    commands,
    tools,
    log() {},
    commandsApi: {
      register(definition) {
        commands.set(definition.name, definition)
        return () => commands.delete(definition.name)
      },
    },
    toolsApi: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
  }
}

async function makeHome() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-clean-host-'))
  const profile = path.join(home, 'profiles', 'web')
  await mkdir(path.join(profile, '.generations', 'gen-1'), { recursive: true })
  await writeFile(path.join(profile, '.generations', 'gen-1', 'blob.bin'), Buffer.alloc(1024))
  await writeFile(path.join(profile, 'package.json'), JSON.stringify({ name: 'p', dependencies: {} }))
  return home
}

test('plugin exposes the DSH contract', () => {
  assert.equal(name, 'dsh-clean')
  assert.deepEqual([...inject], ['tools', 'commands'])
})

test('scan → dry-run → apply → restore round-trips a directory', async () => {
  const home = await makeHome()
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const state = mockCtx()
    const ctx = { ...state, commands: state.commandsApi, tools: state.toolsApi }
    const dispose = apply(ctx, { dataDir: path.join(home, 'plugin-data', 'dsh-clean') })
    assert.ok(state.tools.has('clean_scan'))
    assert.ok(state.commands.has('clean-apply'))

    const scanText = await state.commands.get('clean-scan').handler({ rawInput: 'home' })
    assert.equal(scanText.kind, 'success')
    assert.match(scanText.text, /reclaimable/)
    const idMatch = /(gen-[0-9a-f]{8})/.exec(scanText.text)
    assert.ok(idMatch, 'scan should print a group id')
    const tokenMatch = /\/clean-apply [^\s]+ (\S+)/.exec(scanText.text)
    assert.ok(tokenMatch, 'scan should print the confirm token')
    const id = idMatch[1]
    const token = tokenMatch[1]

    const dry = await state.tools.get('clean_apply').execute({ ids: [id], confirmToken: token }, {})
    assert.match(dry, /dry-run/i)

    // A commit without host/user approval must stay dry-run: the scan token
    // alone is not an authorization to move files.
    const pending = await state.tools.get('clean_apply').execute({ ids: [id], confirmToken: token, commit: true }, {})
    assert.match(pending, /Needs approval before moving/)
    await stat(path.join(home, 'profiles', 'web', '.generations', 'gen-1'))

    const applied = await state.tools.get('clean_apply').execute({ ids: [id], confirmToken: token, commit: true, approved: true }, {})
    assert.match(applied, /recycle bin/i)
    const restoreId = /\/clean-restore (\S+)/.exec(applied)[1]
    await assert.rejects(stat(path.join(home, 'profiles', 'web', '.generations', 'gen-1')))

    const restored = await state.tools.get('clean_restore').execute({ restoreId }, {})
    assert.match(restored, /Restored 1 items/)
    const blob = await readFile(path.join(home, 'profiles', 'web', '.generations', 'gen-1', 'blob.bin'))
    assert.equal(blob.length, 1024)

    assert.equal(typeof dispose, 'function')
    dispose()
    assert.equal(state.tools.size, 0)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})

test('a stale token is rejected instead of deleting', async () => {
  const home = await makeHome()
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const state = mockCtx()
    const ctx = { ...state, commands: state.commandsApi, tools: state.toolsApi }
    apply(ctx, { dataDir: path.join(home, 'plugin-data', 'dsh-clean') })
    const scanText = await state.commands.get('clean-scan').handler({ rawInput: 'home' })
    const id = /(gen-[0-9a-f]{8})/.exec(scanText.text)[1]
    const result = await state.commands.get('clean-apply').handler({ rawInput: `${id} wrong-token --commit` })
    assert.equal(result.kind, 'error')
    assert.match(result.text, /token/i)
    await stat(path.join(home, 'profiles', 'web', '.generations', 'gen-1'))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})
