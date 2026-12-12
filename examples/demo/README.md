# 示例交付凭证（已签名，可验证）

这个目录是一份真实的 PoD v0.1 凭证，由以下命令生成：

```bash
node src/cli.mjs demo --out examples/demo
```

然后手工删除了 `.pod/`（避免提交私钥），保留：

| 文件 | 说明 |
| --- | --- |
| `manifest.json` | 已签名的交付凭证（同一个文件也是 `.pod/latest.json` 的内容） |
| `review.html` | 自包含的 HTML 审查页，浏览器直接打开 |
| `artifact.txt` / `notes.md` | 凭证里被哈希的两个产物 |

验证它（在本目录内）：

```bash
node ../../src/cli.mjs verify manifest.json
node ../../src/cli.mjs render manifest.json --out review-rendered.html
```

篡改 `artifact.txt` 后再次 `verify`，会看到 `artifact:artifact.txt` 检查失败、退出码为 1。

> 注意：示例用 demo 密钥签名，公钥在 `manifest.json` 的 `signer.publicKey`。它只证明"这份记录没有被改过"，不要用于生产。
