import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { apply } from '../src/index.js'

const text = path => readFile(new URL('../' + path, import.meta.url), 'utf8')

test('DSH: манифест, точка входа, переводы и навигация', async () => {
  const pkg = JSON.parse(await text('package.json'))
  assert.ok((await text(pkg.dsh.bundle.patch)).includes(`name: '${pkg.name}'`))
  const client = await text(pkg.exports['./client'])
  assert.ok(client.includes(`id: '${pkg.name}'`))
  assert.ok(client.includes(`name: 'main', key: PANEL_ID`))
  assert.ok(client.includes(`name: 'sidebar.panellist', id: PANEL_ID`))
  for (const lang of ['ru', 'zh', 'en']) {
    const locale = JSON.parse(await text(`locale/${lang}.json`))
    assert.equal(locale.meta.title, 'Управление чатами')
  }
})

test('Временное хранилище: архив, активный чат, корзина, возврат, удаление', async t => {
  const parent = await realpath(tmpdir())
  const root = await mkdtemp(join(parent, 'dsh-chat-test-'))
  const prev = process.env.DSH_HOME
  process.env.DSH_HOME = root
  t.after(async () => {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
    assert.equal(dirname(await realpath(root)), parent)
    assert.ok(root.startsWith(join(parent, 'dsh-chat-test-')))
    await rm(root, { recursive: true })
  })
  const id = 'session-ru-example'
  const running = 'session-ru-running'
  const ids = [id, running]
  const locate = ({ id }) => {
    assert.ok(ids.includes(id))
    return { path: join(root, 'sessions', 'test', id, 'session.jsonl.zstd') }
  }
  for (const id of ids) {
    const { path } = locate({ id })
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'test')
    assert.equal(resolve(dirname(await realpath(path)), '../../..'), root)
  }
  const routes = new Map()
  const archive = new Set([id])
  apply({
    effect: fn => fn(),
    webServer: { register: ({ path, handler }) => routes.set(path, handler) },
    sessionPersistence: {
      locate,
      list: async () => ids.filter(id => existsSync(locate({ id }).path))
        .map(id => ({ header: { id, cwd: root }, sizeBytes: 4 })),
    },
    workspaceRegistry: {
      archivedSessionIds: archive, archiveSession: id => archive.add(id),
      unarchiveSession: id => archive.delete(id), list: () => [],
    },
    agents: new Map([[running, { status: 'running' }]]), get: () => undefined, emit: () => {},
  })
  async function call(endpoint, body, status = 200) {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body ?? {}))]), {
      method: body ? 'POST' : 'GET', headers: { 'x-dsh-plugin': 'session-delete' },
    })
    let code, data
    await routes.get('/api/session-delete/' + endpoint)(req, {
      writeHead: n => { code = n }, end: s => { data = JSON.parse(s) },
    })
    assert.equal(code, status, JSON.stringify(data?.error))
    return data
  }
  async function moveToTrash() {
    await call('delete', { id })
    assert.ok(!existsSync(locate({ id }).path))
    const { items } = await call('trash')
    assert.equal(items.length, 1)
    const { entry } = items[0]
    const dir = join(root, 'trash', 'sessions')
    assert.equal(dirname(await realpath(join(dir, entry))), dir)
    assert.ok(entry.endsWith(id))
    return entry
  }
  assert.equal((await call('list')).archivedCount, 1)
  assert.match((await call('delete', { id: running }, 409)).error.message, /работает/)
  await call('restore', { entry: await moveToTrash() })
  assert.equal(await readFile(locate({ id }).path, 'utf8'), 'test')
  assert.ok(!archive.has(id))
  await call('purge', { entry: await moveToTrash() })
  assert.equal((await call('trash')).items.length, 0)
  assert.ok(existsSync(locate({ id: running }).path))
})
