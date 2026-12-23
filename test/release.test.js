import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  checkReadmeVersion,
  compareVersions,
  extractReleaseNotes,
  parseVersion,
  prepareRelease,
  rewriteReadme,
  validatePackManifest,
} from '../scripts/release.mjs'

const REQUIRED_FILES = [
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

function manifest(version, files = REQUIRED_FILES) {
  return {
    name: 'dsh-today-spend',
    version,
    filename: `dsh-today-spend-${version}.tgz`,
    files: files.map(file => ({ path: file })),
  }
}

test('version helpers validate and order semantic versions', () => {
  assert.deepEqual(parseVersion('2.6.1'), { major: 2, minor: 6, patch: 1, prerelease: [] })
  assert.equal(parseVersion('v2.6.1'), null)
  assert.equal(parseVersion('2.6'), null)
  assert.equal(parseVersion('02.6.1'), null)
  assert.equal(compareVersions('2.6.0', '2.5.9'), 1)
  assert.equal(compareVersions('2.6.0', '2.6.0'), 0)
  assert.equal(compareVersions('2.6.0', '2.6.0-rc.1'), 1)
  assert.equal(compareVersions('2.6.0-rc.2', '2.6.0-rc.10'), -1)
})

test('CHANGELOG extraction requires the target version to be the latest valid section', () => {
  const changelog = [
    '# 变更记录',
    '',
    '## 2.6.0 - 2026-12-30',
    '',
    '### 新增',
    '',
    '- 发布脚本。',
    '',
    '## 2.5.1 - 2026-12-22',
    '',
    '- 旧版本。',
  ].join('\n')
  const extracted = extractReleaseNotes(changelog, '2.6.0')
  assert.equal(extracted.date, '2026-12-30')
  assert.equal(extracted.notes, '### 新增\n\n- 发布脚本。\n')
  assert.throws(() => extractReleaseNotes(changelog, '2.5.1'), /最新章节/)
  assert.throws(() => extractReleaseNotes(changelog.replace('2026-12-30', '2026-02-31'), '2.6.0'), /日期无效/)
  assert.throws(() => extractReleaseNotes(`${changelog}\n## 2.6.0 - 2026-12-31\n\n重复\n`, '2.6.0'), /重复/)
  assert.throws(() => extractReleaseNotes('# 变更记录\n', '2.6.0'), /没有版本章节/)
})

test('README checks catch stale versions and rewriting fixes all references', () => {
  const oldVersion = '2.5.1'
  const newVersion = '2.6.0'
  const readme = [
    '安装 `dsh-today-spend@2.5.1`。',
    'https://github.com/kevinvane/dsh-today-spend/releases/download/v2.5.1/local-today-spend-2.5.1.tgz',
    '也可以下载 `local-today-spend-2.5.1.tgz`。',
  ].join('\n')
  assert.deepEqual(checkReadmeVersion(readme, oldVersion), [])
  assert.ok(checkReadmeVersion(readme, newVersion).some(issue => issue.includes('2.5.1')))
  assert.ok(checkReadmeVersion('没有下载地址', newVersion).some(issue => issue.includes('缺少')))
  const rewritten = rewriteReadme(readme, oldVersion, newVersion)
  assert.deepEqual(checkReadmeVersion(rewritten, newVersion), [])
  assert.ok(!rewritten.includes('2.5.1'))
})

test('prepareRelease updates package.json and README but rejects invalid targets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'today-spend-release-'))
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({
      name: 'dsh-today-spend',
      version: '2.5.1',
    }, null, 2)}\n`)
    fs.writeFileSync(path.join(dir, 'README.md'), [
      '`dsh-today-spend@2.5.1`',
      'https://github.com/kevinvane/dsh-today-spend/releases/download/v2.5.1/local-today-spend-2.5.1.tgz',
    ].join('\n'))
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), [
      '# 变更记录',
      '',
      '## 2.6.0 - 2026-12-30',
      '',
      '- 新版本。',
    ].join('\n'))

    assert.throws(() => prepareRelease(dir, '2.5.1'), /必须高于当前版本/)
    assert.throws(() => prepareRelease(dir, '2.5.0'), /必须高于当前版本/)
    assert.throws(() => prepareRelease(dir, '2.7.0'), /最新章节/)
    const result = prepareRelease(dir, '2.6.0')
    assert.equal(result.oldVersion, '2.5.1')
    assert.equal(result.date, '2026-12-30')
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '2.6.0')
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8')
    assert.deepEqual(checkReadmeVersion(readme, '2.6.0'), [])
    assert.ok(!readme.includes('2.5.1'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('pack manifest validation verifies version, required files, and exclusions', () => {
  assert.doesNotThrow(() => validatePackManifest(manifest('2.6.0'), '2.6.0'))
  assert.doesNotThrow(() => validatePackManifest(
    manifest('2.6.0', [...REQUIRED_FILES, 'docs/assets/preview.png']),
    '2.6.0',
  ))
  assert.throws(
    () => validatePackManifest(manifest('2.6.0', REQUIRED_FILES.filter(file => file !== 'client.js')), '2.6.0'),
    /缺少 client\.js/,
  )
  assert.throws(
    () => validatePackManifest(manifest('2.6.0', [...REQUIRED_FILES, 'test/release.test.js']), '2.6.0'),
    /不应包含 test\/release\.test\.js/,
  )
  assert.throws(() => validatePackManifest(manifest('2.5.1'), '2.6.0'), /包版本/)
})
