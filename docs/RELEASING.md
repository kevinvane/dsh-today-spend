# 发布流程

适用于维护者把 `develop` 上的新版本发布为 GitHub Release。发布入口为 `scripts/release.mjs`，通过三个 npm 脚本分阶段执行。

## 约定

- 版本号遵循语义化版本 `X.Y.Z`，标签为 `vX.Y.Z`，Release 标题为 `vX.Y.Z`。
- **标签必须指向 `main` 上的同一发布提交**，先同步 `main` 再打标签；不要在打标签后继续向发布版本追加提交。
- Release 附件固定命名为 `local-today-spend-X.Y.Z.tgz`（由 `npm pack` 产物重命名），发布说明取自 `CHANGELOG.md` 中 `## X.Y.Z - YYYY-MM-DD` 章节。
- 发布说明、`package.json` 与 `README.md` 中的版本引用由脚本校验，不要手工改漏。
- 发布脚本不会覆盖已存在的 GitHub Release；标签只能指向当前 `main` 提交。

## 发布步骤

1. 在 `develop` 上完成功能与文档，在 `CHANGELOG.md` 顶部新增对应版本章节：

   ```markdown
   ## 2.6.0 - 2026-12-30
   ...
   ```

2. 准备版本文件：

   ```bash
   npm run release:prepare -- 2.6.0
   ```

   脚本会先确认新版本高于当前版本、`CHANGELOG.md` 最新章节为 `2.6.0`，然后更新 `package.json` 的 `version` 以及 `README.md` 中的 npm 固定版本、Release 下载链接和附件文件名。脚本不会提交、打标签或推送。

3. 提交发布改动，合入并推送 `main`：

   ```bash
   git add package.json README.md CHANGELOG.md
   git commit -m "chore: 发布 v2.6.0"
   git checkout main
   git merge --ff-only develop
   git push origin main develop
   ```

4. 在干净的 `main` 上校验（要求工作区干净且与 `origin/main` 同步）：

   ```bash
   npm run release:verify
   ```

   校验内容：版本号与 `CHANGELOG.md` 章节、`README.md` 全部版本引用、标签 `vX.Y.Z` 尚不存在、`npm run check`、`npm test`、`TZ=UTC npm test`、`npm pack --dry-run` 的包清单。

5. 发布：

   ```bash
   npm run release:publish
   ```

   脚本按顺序执行：

   - 重新执行第 4 步校验（若标签已存在但正好指向当前 `main`，允许继续，用于中断后续传）；
   - 检查 `gh auth status` 且 GitHub Release 尚不存在；
   - 运行 `npm pack` 生成临时包，校验包名、版本和必需文件，写出 `dist/local-today-spend-X.Y.Z.tgz` 与 `dist/release-notes.md`（`dist/` 已被忽略，不进入 Git）；
   - 在当前 `main` 提交创建（或复用已指向该提交的）标签 `vX.Y.Z` 并推送到 `origin`；
   - 执行 `gh release create vX.Y.Z dist/local-today-spend-X.Y.Z.tgz --title vX.Y.Z --notes-file dist/release-notes.md --verify-tag --latest`；
   - 输出 Release 地址。

6. 发布到 npm（使用本机 npm token 授权）：

   ```bash
   npm publish --registry=https://registry.npmjs.org/ --access public
   npm view dsh-today-spend@X.Y.Z version dist.tarball --registry=https://registry.npmjs.org/
   npm view dsh-today-spend dist-tags --json --registry=https://registry.npmjs.org/
   ```

   `npm publish` 不在 `release:publish` 脚本内，需在 GitHub Release 完成后单独执行。授权来自本机 `~/.npmrc` 中仅作用于官方源的 token（`//registry.npmjs.org/:_authToken=...`），token 不要提交到仓库或写进脚本。若本机默认 registry 被镜像源覆盖（例如 `npmmirror`），必须显式加 `--registry=https://registry.npmjs.org/`；可用 `npm whoami --registry=https://registry.npmjs.org/` 确认登录身份。

   发布成功后 npm 可能异步处理几分钟；若 `npm view` 暂时返回 404，稍等后重试即可，不要重复执行 `npm publish` 或移动标签。

7. 发布后确认：

   ```bash
   gh release view vX.Y.Z
   ```

   并在 README 中点击 Release 下载链接确认附件可访问、Release 标记为 Latest；npm 侧确认 `latest` 指向 `X.Y.Z` 且 tarball 可下载。

## 失败处理

- **`release:prepare` / `release:verify` 失败**：没有远端副作用。修正后重新提交/推送 `main` 再校验。
- **`release:publish` 在推送标签前失败**：远端无变化，`dist/` 下产物可重新生成；修复后直接重跑。
- **标签已推送但创建 Release 失败**：标签指向当前 `main` 时直接重跑 `npm run release:publish` 续传；若要彻底清理：

  ```bash
  git push origin :refs/tags/vX.Y.Z
  git tag -d vX.Y.Z
  ```

- **Release 已存在**：脚本会拒绝覆盖。已经发布的版本不要移动标签，应递增补丁版本重新发布；仅当确认是误发布且尚未被使用时才清理：

  ```bash
  gh release delete vX.Y.Z --yes --cleanup-tag
  git tag -d vX.Y.Z
  ```

## 前置条件

- 本机已登录 GitHub CLI（`gh auth status` 通过）且 `origin` 指向 `github.com:kevinvane/dsh-today-spend.git`。
- 已安装 Node.js 20+ 与 npm；发布到 npm 使用本机 `~/.npmrc` 中配置的 npmjs token 授权（`npm whoami --registry=https://registry.npmjs.org/` 应返回维护者用户名），不要把 token 写入仓库、脚本或文档。
- 若本机默认 registry 使用了镜像源，npm 查询与发布命令应显式指定 `--registry=https://registry.npmjs.org/`，避免出现刚发布却在默认源查不到的情况。
- `npm test` 中的用例不依赖真实日期；若新增测试，请冻结 `Date.now` 或使用相对时间，避免像历史上的通知 / 趋势用例那样在跨天后失败。

CI 在 `main`、`develop` 的 push 与 Pull Request 上运行 `npm run check`、`npm test`、`TZ=UTC npm test` 与 `npm pack --dry-run`，发布本身仍由维护者在本机执行。
