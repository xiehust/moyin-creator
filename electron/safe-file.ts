// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
import fs from 'node:fs'
import path from 'node:path'

/** 先写临时文件再替换，写到一半退出时原文件仍然完整。 */
export function writeFileAtomic(filePath: string, content: string): void {
  const tmpPath = `${filePath}.tmp`
  fs.writeFileSync(tmpPath, content, 'utf-8') // 例如磁盘已满时在这里失败，原文件不受影响
  try {
    fs.renameSync(tmpPath, filePath)
  } catch {
    // Windows 上目标文件被占用时可能无法替换，退回直接写入
    fs.writeFileSync(filePath, content, 'utf-8')
    fs.rmSync(tmpPath, { force: true })
  }
}

/** 把文件原样另存到同一目录，返回新文件名；失败时返回 null，原文件不变。 */
export function backupFile(filePath: string): string | null {
  const { dir, name, ext } = path.parse(filePath)
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const backupPath = path.join(dir, `${name}.corrupt-${stamp}${ext}`)
  try {
    fs.copyFileSync(filePath, backupPath, fs.constants.COPYFILE_EXCL)
    return path.basename(backupPath)
  } catch (copyError) {
    console.error('Failed to copy file:', copyError)
  }
  try {
    // 读不出内容的文件无法复制，但通常可以改名，内容同样保持原样
    if (fs.existsSync(backupPath)) return null
    fs.renameSync(filePath, backupPath)
    return path.basename(backupPath)
  } catch (renameError) {
    console.error('Failed to back up file:', renameError)
    return null
  }
}
