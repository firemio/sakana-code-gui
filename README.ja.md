# Sakana Code GUI

[Sakana Code](https://github.com/SakanaAI/SakanaCode)（Sakana AI のコーディングエージェント、Fugu モデル搭載）の非公式デスクトップアプリです。Windows・macOS・Linux で動きます。

`sakana` CLI と同じエージェントコアをプロセス内で動かします。同じツール、スキル、ミドルウェア、サンドボックスポリシー、セッションの文字起こしを、邪魔にならないウィンドウの向こうに備えています。

[English](README.md)

> **非公式です。** コミュニティによるプロジェクトで、Sakana AI が作成・承認・サポートするものではありません。CLI と同様に Sakana AI のアカウントが必要です。

![プロジェクトを開いたところ: 会話、差分を表示したツール呼び出し、隣にワークスペースのファイル](docs/screenshots/conversation.ja.png)

## なぜ

公式の Sakana Code デスクトップアプリは macOS 専用です。このアプリはそれ以外の環境のため、そしてターミナルよりウィンドウでエージェントを使いたい人のためのものです。

## できること

- **本物のコアをウィンドウで。** すべてのセッションは `sakanacode-core` の会話です。ここで作ったセッションは CLI の `sakana` の resume 一覧にも現れ、その逆も同様です。サインイン、セッション索引、信頼の決定を共有します。
- **作業がわかる文字起こし。** 推論、ウェブ検索、出力つきのツール呼び出し、赤と緑の差分で表示される編集。どれも、開くまでは 1 行に畳まれています。
- **プロジェクトとチャット。** フォルダを開いて作業し、会話の隣でファイルを閲覧できます。スクラッチワークスペースでの臨時チャットもできます。
- **権限モード。** 読み取り専用・ワークスペース書込・フルアクセスは CLI と同じ意味です。このシステムでシェルコマンドを制限できない場合は、ピッカーに警告が出ます。
- **指示を読んでから信頼する。** プロジェクトの `AGENTS.md` やスキルは、目を通す機会の後にだけ読み込まれます。
- **予約と割り込み。** 作業中に送ったメッセージは順番を待つか、実行中のターンへの割り込み指示になります。
- **日本語と英語**（システムの言語に従う）、ライトテーマとダークテーマ。

## 対応状況

| プラットフォーム | 動作 | コマンドのサンドボックス |
| --- | --- | --- |
| Windows 10/11 | 動きます（作者が普段使っている環境） | **なし。** `sakanacode-core` 0.2.1 は Windows にカーネルサンドボックスを持たないため、読み取り専用とワークスペース書込ではシェルコマンドが拒否されます。コマンドを実行するにはフルアクセス（制限なし）に切り替えてください。ファイルの読み書きはモードのポリシーに従います。 |
| Linux x64 | CI で Ubuntu 22.04 上にビルドし、起動を確認済み。作者はまだ使っていません | コア自身のサンドボックス（Landlock と seccomp。カーネル 5.13 以降が必要） |
| macOS（Apple Silicon と Intel） | 実験的: CI でビルドのみ。実機では未確認 | コア自身のサンドボックス |

## インストール

[Releases](https://github.com/firemio/sakana-code-gui/releases) からお使いのプラットフォームのインストーラーをダウンロードするか、下記の手順でソースからビルドしてください。

ビルドは署名されていません。

- **Windows** では、SmartScreen が初回に確認を求めます（「詳細情報」→「実行」）。Windows 11 には必要な WebView2 ランタイムがあります。Windows 10 では、なければインストーラーがダウンロードします。
- **macOS** では、初回起動時に Gatekeeper が確認を求めます。システム設定の「プライバシーとセキュリティ」から開いてください。

**Linux** は `.AppImage`、`.deb`、`.rpm` の 3 種類です。いずれも WebKitGTK 4.1 が必要です（Ubuntu 22.04 以降、Debian 12 以降、Fedora、Arch に含まれます）。AppImage は、`libfuse2` が既定で入っていない環境（Ubuntu 22.04 以降など）ではそれも必要です。代わりに `--appimage-extract-and-run` を付けて実行することもできます。

起動したら Sakana AI のアカウントでサインインします。ブラウザで行うか、[console.sakana.ai](https://console.sakana.ai) の API キーを貼り付けてください。キーは `sakana` CLI と同じ場所に保存されるので、一度のサインインで両方に使えます。

**Chrome と Edge** (Chrome 142 以降) では、コンソールのページが鍵をこのデバイス上のアプリに渡す前に、ブラウザの確認が要ります。ページは長く待たないので、すぐに「許可」してください。コンソールに「自動送信ができませんでした」と出たら、ブラウザのサイト設定 (`chrome://settings/content/siteDetails?site=https://console.sakana.ai`) で「デバイス上のアプリ」を「許可する」にするか、鍵を手で貼り付けてください。

## 更新

0.1.3 以降、アプリは起動時に新しいリリースを探し、あれば通知で知らせます。**「更新して再起動」**を押すと、アプリ固有の更新用の署名（上記のコード署名とは別で、アプリ自身が確かめます）を検証してからダウンロードしてインストールし、アプリを再起動します。それ以外のときは、設定の「システム」にある**「更新を確認」**から確認できます。0.1.2 以前は自動更新しないので、[Releases](https://github.com/firemio/sakana-code-gui/releases) から 0.1.3 を手動で入れてください。

- **Windows**: 進捗バー付きでインストーラーが動き、その間はアプリが一度終了し、終わると再び起動します。
- **Linux**: AppImage はその場所で置き換わります。`.deb` と `.rpm` でのインストールでは、パッケージマネージャーと同様にパスワードを求められます。
- **macOS**: 新しい `.dmg` をダウンロードしてください。

セッションのターンが実行中の場合は先に確認します。更新すると中止しますが、書き込み済みの内容は残ります。

公開されたリリースが、掲げたバージョン用の署名で本当に署名されているかは `node tools/release/verify-release.mjs` で確認できます。

## 開発

[Rust](https://rustup.rs)（リポジトリが動作確認済みのツールチェーンを固定しており、初回実行時に `rustup` が入れます）、[Node.js](https://nodejs.org) 22.12 以降、[pnpm](https://pnpm.io) 10 が必要です。

```sh
pnpm install
pnpm tauri dev          # デスクトップアプリ（ホットリロード）
pnpm tauri build        # リリースビルドとインストーラー
```

### キーなしで、API なしで

UI とランタイムは、Sakana AI API の脚本付きの代替に対して動かせます。

```sh
node tools/mock-llm/server.mjs --port 4317
SAKANA_BASE_URL=http://127.0.0.1:4317/v1 SAKANA_API_KEY=mock pnpm tauri dev
```

サインインは任意のキーを貼り付けてください。`POST /__scenario` で返信を予約できます。詳しくは `tools/mock-llm/server.mjs` の先頭を見てください。

### ブラウザで UI を開く

同じフロントエンドは、スタンドアロンのランタイムに対してブラウザでも動きます。

```sh
cargo run -p sakana-runtime   # ws://127.0.0.1:<ポート>/<トークン>/ を表示
pnpm dev                      # http://localhost:1420
```

`http://localhost:1420/?ws=<その URL>` を開くか、接続画面に URL を貼り付けてください。ランタイムはループバックだけにバインドし、URL のトークンは起動のたびに変わります。

### チェック

```sh
pnpm typecheck && pnpm test          # フロントエンドと protocol パッケージ
pnpm rust:check && pnpm rust:test    # フォーマット、clippy、Rust の単体テスト
cargo build -p sakana-runtime && node tools/e2e/runtime-smoke.mjs   # WebSocket 越しの実際の会話
```

### リリース

`v<バージョン>` のタグ（`apps/desktop/src-tauri/tauri.conf.json`、Cargo のマニフェスト、各 `package.json` に入っているバージョン）を付けると、リリースが公開されます。内容はインストーラー（アップデーターが検証する署名 `.sig` 付き）と、アプリが読む一覧の `latest.json` です。CI はシークレット `TAURI_SIGNING_PRIVATE_KEY` で署名し、アプリは `tauri.conf.json` の公開鍵で検証します。シークレットを失うと、インストール済みのアプリは二度と更新を受け取れなくなるので、鍵のコピーを安全な場所に保管してください。リリースの説明は `docs/releases/<タグ>.md` です。公開後に `node tools/release/verify-release.mjs` を実行すると、公開されたものがアプリに受け入れられるかを確認できます。

## 仕組み

```
┌───────────────────────────── デスクトップアプリ (Tauri) ────────────────────────┐
│                                                                              │
│   React UI  ── JSON-RPC ──►  sakana-runtime  ── Op / Event ──►  sakanacode-core│
│   (apps/desktop)  ◄── 通知 ──  (crates/)                            (crates.io)│
│                                        │                                     │
└────────────────────────────────────────┼─────────────────────────────────────┘
                                         ├── sakana CLI と同じファイル: セッション、
                                         │   信頼、資格情報、モデルのキャッシュ
                                         └── WebSocket（ブラウザで UI を開くとき）
```

- **`crates/sakana-runtime`** がハーネスです。認証、モデル、プロジェクト、設定、開いているすべての会話を担います。表面はトランスポートに依存しません。JSON のリクエストとレスポンス、そして通知。Tauri のチャネルも WebSocket サーバーも、その上の薄いアダプターです。
- **`packages/protocol`** はその契約の TypeScript 側です。メソッド表、コアのイベント、トランスポート、セッションのイベントを文字起こしのブロックに畳み込む純粋なリデューサー。
- **`apps/desktop`** は UI と Tauri シェルです。シェルはウィンドウに 2 つのコマンドを足すだけです。リクエストを運ぶものと、通知のためのチャネルを渡すもの。

## プライバシー

- API キーは `sakana` CLI と同じ場所（`$SAKANA_HOME`、既定では `~/.sakana`）に保存されるか、`SAKANA_API_KEY` から読まれます。
- リクエストは Sakana AI API、または `SAKANA_BASE_URL` の指す先に送られます。
- 文字起こしは CLI と同じくプロジェクトの `.sakana/sessions/` に書かれます。セッション索引は `$SAKANA_HOME` にあります。
- このアプリ自身が利用データを送ることはありません。

## ライセンス

[Apache-2.0](LICENSE) です。ランタイムの一部は同じく Apache-2.0 の SakanaCode から移植したもので、[NOTICE](NOTICE) にその部分を記しています。
