> ⚠️ The following sample application is a personal, open-source project shared by the app creator and not an officially supported Zoom Communications, Inc. sample application. Zoom Communications, Inc., its employees and affiliates are not responsible for the use and maintenance of this application. Please use this sample application for inspiration, exploration and experimentation at your own risk and enjoyment. You may reach out to the app creator and broader Zoom Developer community on https://devforum.zoom.us/ for technical discussion and assistance, but understand there is no service level agreement support for this application. Thank you and happy coding!

> ⚠️ このサンプルのアプリケーションは、Zoom Communications, Inc.の公式にサポートされているものではなく、アプリ作成者が個人的に公開しているオープンソースプロジェクトです。Zoom Communications, Inc.とその従業員、および関連会社は、本アプリケーションの使用や保守について責任を負いません。このサンプルアプリケーションは、あくまでもインスピレーション、探求、実験のためのものとして、ご自身の責任と楽しみの範囲でご活用ください。技術的な議論やサポートが必要な場合は、アプリ作成者やZoom開発者コミュニティ（ https://devforum.zoom.us/ ）にご連絡いただけますが、このアプリケーションにはサービスレベル契約に基づくサポートがないことをご理解ください。

# Zoom AI Services Hands-on (Node.js)

Zoom AI Services（**Scribe** / **Translator** / **Summarizer**）の Fast / Batch 両モードを Node.js で叩くサンプル CLI です。

```
ai-services-handson/
├── auth.js                # JWT トークン生成（共通）
├── scribe-fast.js         # Scribe Fast (URL モード)
├── scribe-batch.js        # Scribe Batch
├── translator-fast.js     # Translator Fast
├── translator-batch.js    # Translator Batch
├── summarizer-fast.js     # Summarizer Fast
├── summarizer-batch.js    # Summarizer Batch
├── index.js               # CLI エントリ（9 サブコマンド）
├── samples/               # Fast 検証用のローカルサンプル
│   ├── transcript.vtt
│   ├── japanese.txt
│   └── english.txt
└── audiosample/           # Scribe Batch 検証用の音声（ユーザ用意）
```

---

## 1. セットアップ

### 1.1 Node.js 依存

```bash
npm install
```

`fetch` / `FormData` はビルトイン（Node 18+）。`jsrsasign` / `dotenv` / `commander` のみ依存。

### 1.2 環境変数

```bash
cp .env.example .env
# 中身を埋める（次節以降を参考に）
```

`.env` の構成：

| 変数 | 用途 |
|------|------|
| `ZOOM_API_KEY` / `ZOOM_API_SECRET` | Zoom Build Platform で発行した API Key / Secret |
| `AWS_ACCESS_KEY_ID` | STS 発行の一時アクセスキー（`ASIA...` で始まる） |
| `AWS_SECRET_ACCESS_KEY` | STS 発行の一時シークレット |
| `AWS_SESSION_TOKEN` | STS 発行のセッショントークン |
| `S3_BUCKET_NAME` | バケット名（`zoom-scribe-handson-<yourname>`） |
| `S3_REGION` | リージョン（例: `ap-northeast-1`） |


---

## 2. AWS S3 のセットアップ

### 2.1 S3 バケットの作成

AWS マネジメントコンソール → S3 → **「バケットを作成」**

| 設定 | 値 |
|------|-----|
| バケット名 | `zoom-scribe-handson-<yourname>`（グローバルで一意） |
| リージョン | 任意（例: `ap-northeast-1`） |
| パブリックアクセス | すべてブロック（推奨） |
| 暗号化 | SSE-S3（デフォルト） |

作成後、以下の **フォルダ（prefix）** を必要に応じて作っておくと便利：

| Prefix | 用途 |
|--------|------|
| `input/`             | Scribe Batch の入力音声 |
| `output/`            | Scribe Batch の出力 |
| `translate_input/`   | Translator Batch の入力（`.txt`） |
| `translate_output/`  | Translator Batch の出力 |
| `summarize_input/`   | Summarizer Batch の入力（`.vtt`/`.srt`/`.txt`） |
| `summarize_output/`  | Summarizer Batch の出力 |

### 2.2 IAM ポリシーの作成

IAM → **ポリシー** → **ポリシーを作成** → JSON エディタに以下を貼る：

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "BucketLevel",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::zoom-scribe-handson-<yourname>"
    },
    {
      "Sid": "ObjectLevel",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::zoom-scribe-handson-<yourname>/*"
    }
  ]
}
```

ポリシー名は `ZoomAIServicesS3Access` などにして保存。

> バケット全体（`/*`）を許可する形にしておくと、新しい prefix を作っても権限漏れで詰まりません。本番環境ではより細かく絞ってください。

### 2.3 STS 専用 IAM ユーザーの作成

Zoom の Batch API は **STS 一時クレデンシャル必須** です。長期 IAM キー（`AKIA...`）を渡すと拒否されるので、STS 発行専用のユーザーを作っておくと運用が楽です。

1. IAM → **ユーザー** → **ユーザーを作成**
2. ユーザー名: `zoom-aiservices-batch`
3. **コンソールアクセス**: 不要（プログラマティックのみで OK）
4. **許可**: 「ポリシーを直接アタッチする」→ `ZoomAIServicesS3Access` を選択
5. 作成後、**セキュリティ認証情報** タブから **アクセスキーを作成**
   - ユースケース: **「サードパーティのサービス」**
   - 表示される **Access Key ID** と **Secret Access Key** を控える（この画面でしか確認できません）

控えた長期キー（`AKIA...`）は **STS 発行に使うだけ** で、`.env` には貼らないでください。

### 2.4 STS でセッショントークンを発行

長期キーから一時クレデンシャルを発行します。

#### 方法 A: AWS CLI（ローカル実行）

```bash
# 1度だけ: プロファイル設定
aws configure --profile zoom-sts
# → 2.3 で控えた AKIA / Secret / Region を入力

# 一時クレデンシャルを発行（最大 36 時間 = 129600 秒）
aws sts get-session-token --duration-seconds 43200 --profile zoom-sts
```

返ってくる JSON の 3 つの値（`AccessKeyId` / `SecretAccessKey` / `SessionToken`）を `.env` に転記します。**`ASIA...` で始まる**のが一時クレデンシャルの目印。

#### 方法 B: AWS CloudShell（ブラウザだけで完結）

AWS マネジメントコンソール右上の **`>_`** アイコンから CloudShell を起動。CloudShell 自体は一時クレデンシャルで動いているため、**そのまま `aws sts get-session-token` を叩くとエラー**になります。`AWS_SESSION_TOKEN` を空にして長期キーで明示的に呼ぶ必要があります：

```bash
AWS_ACCESS_KEY_ID=AKIA...               # 2.3 で発行した長期キー
AWS_SECRET_ACCESS_KEY=...               # 同上
AWS_SESSION_TOKEN= \
aws sts get-session-token --duration-seconds 43200
```

専用ユーザーで CloudShell を使う場合は、そのユーザーに `AWSCloudShellFullAccess` ポリシーをアタッチしてください。

#### `.env` への転記例

```env
AWS_ACCESS_KEY_ID=ASIAEXAMPLEACCESSKEYID
AWS_SECRET_ACCESS_KEY=ExampleSecretAccessKey1234567890abcdefghij
AWS_SESSION_TOKEN=FwoGZXIvYXdzE...（とても長い文字列、改行・空白を入れないこと）
```

> 🔄 **有効期限が切れたら、再発行して 3 つの値を全部更新**してください。1 つだけ差し替えると signature mismatch で失敗します。

---

## 3. Zoom Build Platform の設定

1. https://developers.zoom.us/ で Build Platform にアクセス
2. AI Services 用のアプリ（Server-to-Server 種別ではなく Build Platform 上のもの）を作成
3. 発行された **API Key** と **API Secret** を `.env` の `ZOOM_API_KEY` / `ZOOM_API_SECRET` に転記

スコープの個別設定は不要（常に All）です。

---

## 4. 使い方

各 API は **Fast（同期）** と **Batch（非同期、S3）** の 2 モード、加えて Batch のジョブ状態確認用 `*-status` の合計 9 サブコマンドがあります。

```
node index.js --help
```

### 4.1 Scribe（文字起こし）

```bash
# Fast: 公開 URL の音声/動画を同期文字起こし
node index.js scribe-fast \
  --url https://storage.googleapis.com/example/audio.mp4 \
  --lang ja-JP --format json

# Batch: S3 prefix（input/）の音声を一括文字起こし → S3 prefix（output/）に出力
node index.js scribe-batch --lang ja-JP --format json --ref scribe-001

# 状態確認
node index.js scribe-status <jobId> --files
```

対応音声フォーマット: **MP3 / M4A / WAV / MP4**。

### 4.2 Translator（翻訳）

```bash
# Fast: インラインテキスト
node index.js translate-fast \
  --text "こんにちは、今日もよろしくお願いします。" \
  --source ja-JP --target en-US

# Fast: ローカルファイルから読み込み
node index.js translate-fast ./samples/japanese.txt --source ja-JP --target en-US

# Batch: S3 prefix（translate_input/）から .txt を翻訳
node index.js translate-batch --source ja-JP --target en-US --ref translate-001

# 状態確認
node index.js translate-status <jobId> --files
```

⚠️ Translator Batch は **`.txt` のみサポート**（2026-05 時点）。`source_language` は **必須**。1 リクエスト 1 ターゲット言語まで。最大入力 4,000 文字。

### 4.3 Summarizer（要約）

```bash
# Fast: ローカル VTT を日本語フル要約
node index.js summarize-fast ./samples/transcript.vtt --lang ja-JP --task full_summary

# Fast: 英語インライン
node index.js summarize-fast --text "Alice: ..." --lang en-US --task action_items

# Batch: S3 prefix（summarize_input/）の .vtt/.srt/.txt を一括要約
node index.js summarize-batch --lang ja-JP --task full_summary --ref summarize-001

# 状態確認
node index.js summarize-status <jobId> --files
```

`--task` は `full_summary` / `recap` / `summary` / `action_items` のいずれか。Batch は **`.vtt` / `.srt` / `.txt`** に対応（VTT/SRT は内部でタイムスタンプ自動除去）。

### 4.4 Webhook 通知（Batch のみ）

各 `*-batch` コマンドは `--webhook` / `--webhook-secret` を受け付けます。

```bash
node index.js scribe-batch \
  --lang ja-JP --format json \
  --webhook https://your-host.example.com/webhook \
  --webhook-secret your-shared-secret
```

ジョブ完了時に Zoom から HMAC-SHA256 署名付きで POST が飛びます。検証は `x-zm-signature` / `x-zm-request-timestamp` ヘッダーから:

```
HMAC-SHA256("v0:{x-zm-request-timestamp}:{raw_body}", secret)
```

> ⚠️ **`security_type` は `WEBHOOK_SECURITY_HMAC` がデフォルトで `secret` が必須**。secret を渡さないと `400` で弾かれます。
>
> ⚠️ 全ファイルが `FILE_SKIPPED` で終わる場合、ジョブの `state` が `QUEUED` のまま遷移せず、**Webhook も発火しません**（2026-05 時点）。Webhook 待ちだけに頼らず、`*-status --files` で個別ファイルの状態を確認する運用にしてください。

---

## 5. トラブルシューティング（よくある詰まりポイント）

| エラー | 原因 | 対処 |
|------|------|------|
| `400 VALIDATION_INVALID_FORMAT: missing SessionToken` | 長期 IAM キー（`AKIA...`）を渡している | STS 一時クレデンシャル（`ASIA...` + SessionToken）を再発行 |
| `400 ERROR_CLIENT_AWS_CREDENTIAL: Invalid AWS security token` | SessionToken が壊れている / 期限切れ | `.env` の 3 値を同時に更新 |
| `400 ERROR_CLIENT_AWS_CREDENTIAL: AWS signature verification failed` | Access Key / Secret の組み合わせ不一致 | 1 回の STS 発行から 3 値を同時にコピー |
| `400 INVALID_INPUT: Invalid input mode` | `input.mode` 未指定 | コード上は `"PREFIX"` 明示済み。カスタムリクエストなら明示が必要 |
| `400 Webhook secret is required when using HMAC security type` | `secret` 未指定 | `--webhook-secret` を指定 |
| `404 RESOURCE_NOT_FOUND: No files found matching the prefix and filters` | S3 prefix にマッチするファイルが 0 件 | アップロード状況 / `--input` URI / 拡張子フィルタを確認 |
| `INVALID_INPUT: Common_LinkException` | S3 GetObject 失敗（多くは SessionToken expire） | STS 再発行 → 駄目なら IAM ポリシー確認 |
| `UNSUPPORTED_MEDIA: ... not supported. Supported extensions: ...` | サポート外拡張子 | API 別の対応拡張子（Scribe: 音声系 / Translator: `.txt` / Summarizer: `.vtt/.srt/.txt`） |
| ジョブが `QUEUED` のまま動かない | 全ファイル SKIPPED で終局判定されない | `*-status --files` で個別エラーを確認。Webhook も来ない |
| CloudShell で `aws sts get-session-token` が `AccessDenied` | CloudShell が一時クレデンシャルで動作 | `AWS_SESSION_TOKEN=` を空にして長期キーを env で渡す |

---

## 6. クリーンアップ

```bash
# S3 バケットの中身を削除
aws s3 rm s3://zoom-scribe-handson-<yourname>/ --recursive --profile zoom-sts

# バケット自体を削除
aws s3 rb s3://zoom-scribe-handson-<yourname> --profile zoom-sts
```

IAM ポリシー / ユーザーもコンソールから不要なら削除してください。

---

## 7. 参考リンク

- Zoom AI Services: https://developers.zoom.us/docs/ai-services/
- AI Services API リファレンス: https://developers.zoom.us/docs/api/ai-services
- Zoom Build Platform: https://developers.zoom.us/
- Developer Forum: https://devforum.zoom.us/
