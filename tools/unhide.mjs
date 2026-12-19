#!/usr/bin/env node
// Локальная русская редакция @xohmai/dsh-session-delete 0.6.2: перевод и адаптация интерфейса.
/**
 * dsh-session-delete 还原会话的「解除归档」工具。
 *
 * 背景：DSH 官方的 workspaceRegistry 只有 archiveSession、没有 unarchive；
 * 回收站「还原」只把磁盘日志放回原位，会话 id 仍留在 workspace.json 的
 * archivedSessionIds 归档集中，侧栏不会重新显示。本工具直接编辑
 * <DSH_HOME>/storages/workspace.json 把指定 id 移出归档集。
 *
 * ⚠ 必须在 DSH 停止时运行：运行中的注册表持有内存态，之后的任何写操作
 *   都会把这里的修改覆盖回去。
 *
 * 用法：
 *   node tools/unhide.mjs <sessionId> [sessionId...]
 *   DSH_HOME=/path node tools/unhide.mjs <sessionId>
 */
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
if (args.length === 0) {
  console.error('Использование: node tools/unhide.mjs <sessionId> [sessionId...]')
  process.exit(2)
}

const home = process.env.DSH_HOME ? resolve(process.env.DSH_HOME) : join(homedir(), '.dsh')
const file = join(home, 'storages', 'workspace.json')
const raw = await readFile(file, 'utf8')
const doc = JSON.parse(raw)

if (!doc?.global || !Array.isArray(doc.global.archivedSessionIds)) {
  console.error(`✗ ${file} имеет неверный формат: отсутствует global.archivedSessionIds. Изменений нет.`)
  process.exit(1)
}

const before = doc.global.archivedSessionIds.length
const wanted = new Set(args)
const removed = doc.global.archivedSessionIds.filter((id) => wanted.has(id))
doc.global.archivedSessionIds = doc.global.archivedSessionIds.filter((id) => !wanted.has(id))

if (removed.length === 0) {
  console.log('Совпадений в архиве нет. Ничего не изменено.')
  process.exit(0)
}

const backup = `${file}.bak-${Date.now()}`
await copyFile(file, backup)
const tmp = `${file}.tmp`
await writeFile(tmp, JSON.stringify(doc), 'utf8')
await rename(tmp, file)

console.log(`✓ Из архива возвращено чатов: ${removed.length} (${before} → ${doc.global.archivedSessionIds.length})`)
for (const id of removed) console.log(`  - ${id}`)
console.log(`  Резервная копия: ${backup}`)
console.log('После запуска DSH эти чаты снова появятся на боковой панели.')
