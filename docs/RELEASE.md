# リリース手順

このアプリの新しいバージョンを公開するときの手順です。

通常は **GitHub Actions による自動リリース** を使います（タグを push するだけ）。CI が動かない・手元でビルドしたいときの **手動リリース** 手順も後半に載せています。

---

## 前提：バージョンが書かれている場所

リリース前にすべて同じバージョン番号に揃えます（例：`0.3.4`）。

| ファイル | フィールド |
|---|---|
| `package.json` | `"version"` |
| `src-tauri/tauri.conf.json` | `"version"` |
| `src-tauri/Cargo.toml` | `[package] version` |
| `winget-manifests/megamega39.doujin-player.yaml` | `PackageVersion` |
| `winget-manifests/megamega39.doujin-player.installer.yaml` | `PackageVersion` / `InstallerUrl` |

winget マニフェストは Microsoft Store 配布をしないなら後回しでもよい（自動更新には不要）。

---

## アプリ内アップデートの仕組み（軽く）

`src-tauri/tauri.conf.json` の `plugins.updater` に書かれているとおり、アプリ起動中に次の URL を取りに行きます：

```
https://github.com/megamega39/doujin-player/releases/latest/download/latest.json
```

`latest.json` は CI が自動生成し、新バージョンの署名付き `.exe` へのリンクを含みます。これが Release に上がっていないと、アプリ内「アップデートを確認」で新版が検出されません。

署名と `latest.json` の生成には `tauri.conf.json` の `bundle.createUpdaterArtifacts: true` が必要です（v0.3.4 で追加）。この設定により、手元の `npm run tauri build` にも署名鍵の環境変数が必要です（`npm run tauri dev` には不要）。

---

## ルートA：GitHub Actions で自動リリース（推奨）

### 1. バージョンを上げる

上記 3 ファイル（`package.json` / `tauri.conf.json` / `Cargo.toml`）を `0.3.4` のように書き換え。

`cargo check` を一度走らせて `Cargo.lock` も更新しておく：

```bash
cd src-tauri && cargo check
```

### 2. CHANGELOG.md を更新

`CHANGELOG.md` のトップに新エントリを追加：

```markdown
## v0.3.4 (YYYY-MM-DD)

### 新機能
- ...

### バグ修正
- ...
```

### 3. コミットとタグ

```bash
git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock CHANGELOG.md
git commit -m "v0.3.4: <変更の要約>"
git tag v0.3.4
git push origin main
git push origin v0.3.4
```

タグは **`v` を付ける**（`release.yml` のトリガが `v*`）。

### 4. CI の完了を待つ

GitHub の Actions タブで `Release` ワークフローを確認。成功するとリポジトリの **Releases にドラフト** として `v0.3.4` が作られ、次のアセットが添付されます：

- `*_0.3.4_x64-setup.exe` — NSIS インストーラー
- `*_0.3.4_x64-setup.exe.sig` — 更新検証用の署名
- `latest.json` — アップデーターが読むマニフェスト

### 5. リリースを Publish

GitHub の Releases → `v0.3.4` → **Edit** → リリースノート（CHANGELOG の該当部分を貼る）を書いて **Publish release**。

Publish された瞬間から、既存ユーザーのアプリ内「アップデートを確認」で新版が検出されます。

### 6. winget マニフェスト更新（任意）

新しい `.exe` の SHA256 を取得して `winget-manifests/*.installer.yaml` を更新：

```bash
# ダウンロードしたインストーラのSHA256を取得
certutil -hashfile "同人音声プレイヤー_0.3.4_x64-setup.exe" SHA256
```

`PackageVersion` / `InstallerUrl` / `InstallerSha256` / `ReleaseDate` / `DisplayVersion` を書き換え、`*.yaml`（version manifest）の `PackageVersion` も同じ値に。マニフェスト PR は winget-pkgs リポジトリに送る（このプロジェクトでは行っていない場合もある）。

---

## ルートB：手動でビルドしてリリース（CIが死んでる時）

### 事前準備（一度だけ）

Tauri の署名鍵が必要です。すでに `tauri.conf.json` に `pubkey` が入っているので、対応する秘密鍵（と作成時のパスワード）を持っている前提。紛失している場合は鍵を作り直して `pubkey` を更新し、既存ユーザーは自動更新できなくなる（手動で新版を入れてもらうしかない）ので注意。

鍵は GitHub Secrets に `TAURI_SIGNING_PRIVATE_KEY` として保存済み。ローカルで使うときは：

```bash
# bash の場合
export TAURI_SIGNING_PRIVATE_KEY="$(cat path/to/private.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="<作成時に設定したパスワード>"
```

```powershell
# PowerShell の場合
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content path\to\private.key -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<作成時に設定したパスワード>"
```

### 1. ルートAと同じく、バージョンを上げて CHANGELOG を書いてコミット

### 2. ローカルでビルド

```bash
npm ci
npm run tauri build
```

成功すると以下が生成されます：

```
src-tauri/target/release/bundle/nsis/
  ├─ 同人音声プレイヤー_0.3.4_x64-setup.exe
  └─ 同人音声プレイヤー_0.3.4_x64-setup.exe.sig
```

`.sig` ファイルが出ていない場合は署名鍵の環境変数が正しくセットされていません。

### 3. `latest.json` を手書きで作る

Release に上げる `latest.json` を次の内容で作成：

```json
{
  "version": "0.3.4",
  "notes": "See CHANGELOG.md for details.",
  "pub_date": "2026-04-20T00:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<.sig ファイルの中身を貼り付け>",
      "url": "https://github.com/megamega39/doujin-player/releases/download/v0.3.4/同人音声プレイヤー_0.3.4_x64-setup.exe"
    }
  }
}
```

`signature` は `.exe.sig` の中身（テキスト）を**そのまま**貼り付けます。改行はあっても構いません。

### 4. GitHub Release を作成＆アップロード

`gh` CLI がある場合：

```bash
gh release create v0.3.4 \
  --title "v0.3.4" \
  --notes-file release-notes.md \
  --draft \
  "src-tauri/target/release/bundle/nsis/同人音声プレイヤー_0.3.4_x64-setup.exe" \
  "src-tauri/target/release/bundle/nsis/同人音声プレイヤー_0.3.4_x64-setup.exe.sig" \
  "latest.json"
```

Web UI で作るなら `Releases → Draft a new release → Choose a tag: v0.3.4` で作成し、3つのファイルをアップロード。

### 5. タグを push して Publish

```bash
git push origin main
git push origin v0.3.4
```

ドラフトを開いて **Publish release**。

---

## リリース後の確認

1. `https://github.com/megamega39/doujin-player/releases/latest/download/latest.json` にブラウザでアクセスして、正しい JSON が返ってくることを確認
2. 旧バージョンを起動してアプリ内の **設定 → アップデート → アップデートを確認** で新版が検出されること
3. 実際にダウンロード＆インストールして起動できること

---

## よくあるつまずき

| 症状 | 原因 / 対処 |
|---|---|
| アプリが新版を検出しない | `latest.json` が Release に無い、または `version` フィールドが現在のバージョン以下 |
| `signature did not match` エラー | `latest.json` の signature が古い（前回ビルドの `.sig` を使い回してしまった） |
| CI が失敗：`TAURI_SIGNING_PRIVATE_KEY not set` | GitHub Secrets が消えている。再生成して設定 |
| `.sig` ファイルが生成されない | ローカルビルドで環境変数が効いていない。`npm run tauri build` の出力に `Signing...` が出るか確認 |
| タグを間違えて打った | `git tag -d v0.3.4 && git push origin :refs/tags/v0.3.4` で削除、打ち直す |
