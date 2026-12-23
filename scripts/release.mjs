#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const GH = process.platform === 'win32' ? 'gh.exe' : 'gh'

const REQUIRED_PACKAGE_FILES = [
  'package.json',
  'index.js',
  'client.js',
  'ledger.js',
  'config.js',
  'session-meta.js',
  'pricing.js',
  'holidays.js',
  'cordis.patch.yml',
  'locale/en.json',
  'locale/zh.json',
  'icon.svg',
  'README.md',
  'CHANGELOG.md',
  'docs/USAGE.md',
  'docs/CONFIGURATION.md',
]

export function parseVersion(version) {
  if (typeof version !== 'string') return null
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version)
  if (match === null) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === null || b === null) throw new Error(`无效版本号：${a === null ? left : right}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let index = 0; index < length; index += 1) {
    const ai = a.prerelease[index]
    const bi = b.prerelease[index]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    if (ai === bi) continue
    const an = /^\d+$/.test(ai)
    const bn = /^\d+$/.test(bi)
    if (an && bn) return Number(ai) > Number(bi) ? 1 : -1
    if (an) return -1
    if (bn) return 1
    return ai > bi ? 1 : -1
  }
  return 0
}

function isValidDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
}

export function extractReleaseNotes(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const sections = []
  let current = null
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      const match = /^##\s+(\S+)\s+-\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line)
      if (match === null) throw new Error(`CHANGELOG 版本标题格式无效：${line}`)
      const [, sectionVersion, date] = match
      if (parseVersion(sectionVersion) === null) {
        throw new Error(`CHANGELOG 版本号无效：${sectionVersion}`)
      }
      if (!isValidDate(date)) throw new Error(`CHANGELOG 日期无效：${date}`)
      current = { version: sectionVersion, date, lines: [] }
      sections.push(current)
    } else if (current !== null) {
      current.lines.push(line)
    }
  }
  if (sections.length === 0) throw new Error('CHANGELOG 中没有版本章节')
  if (sections[0].version !== version) {
    throw new Error(`CHANGELOG 最新章节是 ${sections[0].version}，与版本 ${version} 不一致`)
  }
  if (sections.filter(section => section.version === version).length !== 1) {
    throw new Error(`CHANGELOG 中版本 ${version} 的章节重复`)
  }
  const notes = sections[0].lines.join('\n').trim()
  if (!notes) throw new Error(`CHANGELOG 中版本 ${version} 的章节为空`)
  return { notes: `${notes}\n`, date: sections[0].date }
}

export function checkReadmeVersion(readme, version) {
  const issues = []
  const collect = pattern => [...readme.matchAll(pattern)].map(match => match[1])
  const releaseVersions = collect(/releases\/download\/v([^/\s)"'`]+)\//g)
  const assetVersions = collect(/local-today-spend-([0-9][0-9A-Za-z.+-]*)\.tgz/g)
  const npmPins = collect(/dsh-today-spend@([0-9][0-9A-Za-z.+-]*)/g)

  if (releaseVersions.length === 0) issues.push('README 缺少 GitHub Release 下载链接')
  for (const value of new Set(releaseVersions)) {
    if (value !== version) issues.push(`README Release 下载链接版本为 ${value}，应为 ${version}`)
  }
  for (const value of new Set(assetVersions)) {
    if (value !== version) issues.push(`README 发布包名版本为 ${value}，应为 ${version}`)
  }
  for (const value of new Set(npmPins)) {
    if (value !== version) issues.push(`README npm 固定版本为 ${value}，应为 ${version}`)
  }
  if (assetVersions.length === 0) issues.push(`README 缺少 local-today-spend-${version}.tgz 文件名`)
  if (!readme.includes(`releases/download/v${version}/local-today-spend-${version}.tgz`)) {
    issues.push(`README 缺少 v${version} 的完整 Release 下载地址`)
  }
  return [...new Set(issues)]
}

export function rewriteReadme(readme, oldVersion, newVersion) {
  return readme
    .split(`dsh-today-spend@${oldVersion}`).join(`dsh-today-spend@${newVersion}`)
    .split(`/releases/download/v${oldVersion}/`).join(`/releases/download/v${newVersion}/`)
    .split(`local-today-spend-${oldVersion}.tgz`).join(`local-today-spend-${newVersion}.tgz`)
}

export function validatePackManifest(manifest, version, expectedName = 'dsh-today-spend') {
  if (manifest === null || typeof manifest !== 'object') throw new Error('无法读取 npm pack 结果')
  const issues = []
  if (manifest.name !== expectedName) issues.push(`包名 ${manifest.name} 与 ${expectedName} 不一致`)
  if (manifest.version !== version) issues.push(`包版本 ${manifest.version} 与 ${version} 不一致`)
  if (manifest.filename !== `${expectedName}-${version}.tgz`) {
    issues.push(`包文件名 ${manifest.filename} 与 ${expectedName}-${version}.tgz 不一致`)
  }
  const paths = new Set(Array.isArray(manifest.files) ? manifest.files.map(file => file.path) : [])
  for (const file of REQUIRED_PACKAGE_FILES) {
    if (!paths.has(file)) issues.push(`发布包缺少 ${file}`)
  }
  for (const file of paths) {
    if (/^(test|scripts|dist)\//.test(file)) issues.push(`发布包不应包含 ${file}`)
  }
  if (issues.length > 0) throw new Error(`发布包校验失败：\n- ${issues.join('\n- ')}`)
  return paths
}

function readText(root, file) {
  return fs.readFileSync(path.join(root, file), 'utf8')
}

function readPackage(root = ROOT) {
  return JSON.parse(readText(root, 'package.json'))
}

export function prepareRelease(root, version) {
  if (parseVersion(version) === null) throw new Error(`版本号无效：${version}`)
  const pkg = readPackage(root)
  const oldVersion = pkg.version
  if (parseVersion(oldVersion) === null) throw new Error(`package.json 当前版本无效：${oldVersion}`)
  if (compareVersions(version, oldVersion) <= 0) {
    throw new Error(`新版本 ${version} 必须高于当前版本 ${oldVersion}`)
  }
  const changelog = readText(root, 'CHANGELOG.md')
  const { date, notes } = extractReleaseNotes(changelog, version)
  const readme = readText(root, 'README.md')
  const nextReadme = rewriteReadme(readme, oldVersion, version)
  const issues = checkReadmeVersion(nextReadme, version)
  if (issues.length > 0) throw new Error(`README 版本引用不一致：\n- ${issues.join('\n- ')}`)
  pkg.version = version
  fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
  fs.writeFileSync(path.join(root, 'README.md'), nextReadme)
  return { oldVersion, version, date, notesLength: notes.trim().length }
}

function runCapture(command, args, { root = ROOT, env = {} } = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) throw new Error(`无法执行 ${command}：${result.error.message}`)
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim()
    throw new Error(`${command} ${args.join(' ')} 失败${detail ? `：\n${detail}` : ''}`)
  }
  return result.stdout.trim()
}

function runInherit(command, args, { root = ROOT, env = {} } = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  })
  if (result.error) throw new Error(`无法执行 ${command}：${result.error.message}`)
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} 失败（退出码 ${result.status}）`)
}

function parsePackOutput(stdout) {
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error('无法解析 npm pack --json 输出')
  }
  if (!Array.isArray(parsed) || parsed.length !== 1) throw new Error('npm pack 应只产生一个发布包')
  return parsed[0]
}

function readLocalTag(tag, root = ROOT) {
  const result = spawnSync('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) throw new Error(`无法执行 git：${result.error.message}`)
  return result.status === 0 ? result.stdout.trim() : null
}

function readRemoteTag(tag, root = ROOT) {
  const output = runCapture('git', ['ls-remote', '--tags', 'origin'], { root })
  let direct = null
  let peeled = null
  for (const line of output.split('\n')) {
    const [hash, ref] = line.split('\t')
    if (ref === `refs/tags/${tag}`) direct = hash
    else if (ref === `refs/tags/${tag}^{}`) peeled = hash
  }
  return peeled ?? direct
}

function checkGitReady(root) {
  const branch = runCapture('git', ['branch', '--show-current'], { root })
  if (branch !== 'main') {
    throw new Error(`发布前必须位于 main 分支（当前：${branch || 'detached HEAD'}）`)
  }
  const status = runCapture('git', ['status', '--porcelain'], { root })
  if (status !== '') throw new Error('工作区不干净，请先提交或清理后再发布')
  runCapture('git', ['fetch', 'origin'], { root })
  const head = runCapture('git', ['rev-parse', 'HEAD'], { root })
  const remoteMain = runCapture('git', ['rev-parse', 'origin/main'], { root })
  if (head !== remoteMain) {
    throw new Error(`本地 main（${head.slice(0, 7)}）与 origin/main（${remoteMain.slice(0, 7)}）不一致，请先同步并推送`)
  }
  return head
}

function checkTagState(tag, head, allowTagAtHead) {
  const local = readLocalTag(tag)
  const remote = readRemoteTag(tag)
  if (local === null && remote === null) return
  if (!allowTagAtHead) throw new Error(`标签 ${tag} 已存在；发布新版本请先检查是否需要递增版本号`)
  if ((local !== null && local !== head) || (remote !== null && remote !== head)) {
    throw new Error(`标签 ${tag} 已存在但未指向当前 main 提交 ${head.slice(0, 7)}`)
  }
}

function verifyRelease(root = ROOT, { allowTagAtHead = false } = {}) {
  const pkg = readPackage(root)
  const version = pkg.version
  if (parseVersion(version) === null) throw new Error(`package.json 版本号无效：${version}`)
  const { notes, date } = extractReleaseNotes(readText(root, 'CHANGELOG.md'), version)
  const issues = checkReadmeVersion(readText(root, 'README.md'), version)
  if (issues.length > 0) throw new Error(`版本引用不一致：\n- ${issues.join('\n- ')}`)

  const head = checkGitReady(root)
  const tag = `v${version}`
  checkTagState(tag, head, allowTagAtHead)

  console.log(`校验 ${tag}（main ${head.slice(0, 7)}，CHANGELOG ${date}）`)
  runInherit(NPM, ['run', 'check'], { root })
  runInherit(NPM, ['test'], { root })
  runInherit(NPM, ['test'], { root, env: { TZ: 'UTC' } })
  const manifest = parsePackOutput(runCapture(NPM, ['pack', '--dry-run', '--json'], { root }))
  validatePackManifest(manifest, version, pkg.name)
  return { version, tag, head, pkg, notes, date }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function buildReleaseAsset(root, pkg, version) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-today-spend-pack-'))
  try {
    const manifest = parsePackOutput(runCapture(NPM, ['pack', '--json', '--pack-destination', tempDir], { root }))
    validatePackManifest(manifest, version, pkg.name)
    const produced = path.join(tempDir, manifest.filename)
    if (!fs.existsSync(produced)) throw new Error(`未找到打包结果：${produced}`)
    const distDir = path.join(root, 'dist')
    fs.mkdirSync(distDir, { recursive: true })
    const assetName = `local-today-spend-${version}.tgz`
    const assetPath = path.join(distDir, assetName)
    const staging = path.join(distDir, `.${assetName}.${process.pid}.tmp`)
    fs.copyFileSync(produced, staging)
    fs.rmSync(assetPath, { force: true })
    fs.renameSync(staging, assetPath)
    return {
      assetPath,
      assetName,
      size: fs.statSync(assetPath).size,
      sha256: sha256File(assetPath),
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

function checkGhAuth(root) {
  runCapture(GH, ['auth', 'status'], { root })
}

function releaseExists(tag, root) {
  const result = spawnSync(GH, ['release', 'view', tag, '--json', 'tagName'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (result.error) throw new Error(`无法执行 gh：${result.error.message}`)
  if (result.status === 0) return true
  const detail = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.trim()
  if (/release not found|http 404|not found/i.test(detail)) return false
  throw new Error(`检查 GitHub Release 失败：\n${detail}`)
}

function ensureTag(tag, head, root) {
  const local = readLocalTag(tag, root)
  if (local !== null && local !== head) {
    throw new Error(`本地标签 ${tag} 指向 ${local.slice(0, 7)}，不是当前提交 ${head.slice(0, 7)}`)
  }
  if (local === null) runCapture('git', ['tag', tag, head], { root })
  const remote = readRemoteTag(tag, root)
  if (remote !== null && remote !== head) {
    throw new Error(`远端标签 ${tag} 指向 ${remote.slice(0, 7)}，不是当前提交 ${head.slice(0, 7)}`)
  }
  if (remote === null) runCapture('git', ['push', 'origin', `refs/tags/${tag}`], { root })
  const verified = readRemoteTag(tag, root)
  if (verified !== head) throw new Error(`远端标签 ${tag} 未指向当前提交 ${head.slice(0, 7)}`)
}

function publishRelease(root = ROOT) {
  const info = verifyRelease(root, { allowTagAtHead: true })
  checkGhAuth(root)
  if (releaseExists(info.tag, root)) {
    throw new Error(`GitHub Release ${info.tag} 已存在；不会覆盖已发布版本`)
  }

  // 先把本地产物和 notes 全部准备好，失败时不会留下已推送的标签。
  const asset = buildReleaseAsset(root, info.pkg, info.version)
  const notesPath = path.join(root, 'dist', 'release-notes.md')
  fs.writeFileSync(notesPath, info.notes)
  console.log(`发布包：dist/${asset.assetName}（${asset.size} bytes，sha256 ${asset.sha256}）`)

  ensureTag(info.tag, info.head, root)
  console.log(`标签 ${info.tag} 已指向 ${info.head.slice(0, 7)} 并推送到 origin`)

  try {
    runInherit(GH, [
      'release', 'create', info.tag, asset.assetPath,
      '--title', info.tag,
      '--notes-file', notesPath,
      '--verify-tag',
      '--latest',
    ], { root })
  } catch (error) {
    throw new Error(
      `GitHub Release 创建失败：${error.message}\n`
      + `标签 ${info.tag} 已推送。修复问题后可直接重新运行 npm run release:publish 续传；`
      + `如需清理：git push origin :refs/tags/${info.tag} && git tag -d ${info.tag}`,
    )
  }
  try {
    const url = runCapture(GH, ['release', 'view', info.tag, '--json', 'url', '--jq', '.url'], { root })
    if (url) console.log(`GitHub Release 已发布：${url}`)
  } catch {
    // 创建成功已由 gh 输出 URL，这里只是补充展示。
  }
  return { ...info, asset }
}

const USAGE = `用法：
  npm run release:prepare -- <version>   更新 package.json 与 README 版本引用（需先写 CHANGELOG 章节）
  npm run release:verify                 校验 main 同步、版本引用、测试与打包清单
  npm run release:publish                校验、打包、创建并推送标签与 GitHub Release

也可直接运行：node scripts/release.mjs --prepare <version> | --verify | --publish`

function main(argv) {
  const flags = argv.filter(arg => arg.startsWith('--'))
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return
  }
  if (flags.length !== 1) throw new Error(`只能指定一个操作\n\n${USAGE}`)
  const [flag] = flags
  const rest = argv.filter(arg => !arg.startsWith('--'))
  if (flag === '--prepare') {
    if (rest.length !== 1) throw new Error(`--prepare 需要且只能提供一个版本号\n\n${USAGE}`)
    const result = prepareRelease(ROOT, rest[0])
    console.log(`已准备 v${result.version}（原 ${result.oldVersion}）：更新 package.json 与 README.md`)
    console.log('下一步：提交发布改动，合入并推送 main，然后运行 npm run release:verify')
    return
  }
  if (rest.length > 0) throw new Error(`${flag} 不接受额外参数\n\n${USAGE}`)
  if (flag === '--verify') {
    const info = verifyRelease()
    console.log(`验证通过：${info.tag}（${info.head.slice(0, 7)}），CHANGELOG ${info.date}，可运行 npm run release:publish`)
    return
  }
  if (flag === '--publish') {
    publishRelease()
    return
  }
  throw new Error(`未知操作：${flag}\n\n${USAGE}`)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(`发布失败：${error.message}`)
    process.exitCode = 1
  }
}
