# 瘦身清理（Clean Room）— 插件留下的旧版本和缓存，一次看清

每次升级都会留下一个旧 generation，每次安装都会留下日志，每个 profile 都存着一堆没人再加载的包。瘦身清理把这些字节找出来，动手之前先告诉你每一组占多少。默认 dry-run，真正清理是移进回收站，一条命令可恢复，项目文件一概不碰。

## 安装

```bash
dsh plugin --profile web add @liuhange/dsh-clean
```

装好之后直接用一句话问，或者敲斜杠命令：

- `/clean-scan`  在命令行里扫描
- 或者直接说需求，让模型调用工具

## 它给你什么

- 按类型分组：generation、安装日志、运行日志、tarball、重复模块、超大会话、缓存。
- 每条路径在报告前都先验证确实位于 DSH home 之内。
- 执行时必须带上由你所选 id 计算出的确认令牌，过期的清单无法误删别的东西。
- 回收站保留七天，之后才不可恢复。

## 模型可调用的工具

| 工具 | 作用 | 风险 |
| --- | --- | --- |
| `clean_scan` | 只读扫描，给出大小和确认令牌 | R0 read-only |
| `clean_apply` | 把选中的组移入回收站（默认 dry-run） | R1 local write |
| `clean_restore` | 按恢复编号还原一批 | R1 local write |

## 你可以敲的命令

| 命令 | 作用 |
| --- | --- |
| `/clean-scan` | 在命令行里扫描 |
| `/clean-apply` | 带编号与令牌执行清理 |
| `/clean-restore` | 还原上一批 |

## 实际输出长这样

```text
34.6 KB reclaimable, 0 B of it safe to rebuild
11 groups under <home>

| id | kind | size | last used | risk | path |
| --- | --- | --- | --- | --- | --- |
| cache-85f619ff | caches | 34.6 KB | today | confirm | <home>/storages/… |
| ilog-ec4b4c89 | install logs | 0 B | today | safe | <home>/profiles/… |

Nothing is deleted yet. Apply with the ids you want, plus the confirm token from this scan.
```

## 兼容性

- `dsh` >= 0.2.2-rc.5 < 0.3.0，实测版本 0.2.2-rc.5；Node >= 20。
- 以 DSH bundle 形式发布（`dsh.bundle.patch` + `cordis.patch.yml`），`--dump-config` 里能看到 `# == @liuhange/dsh-clean` 这一层。
- MIT。不要账号、不发遥测、没有后端、也不要求自己的 API key：用 DSH 已配好的模型。

## 安全与数据

只报告 DSH home 之内的内容。删除是移进它自己的回收站（位于 DSH home 下），七天内可恢复。项目目录不扫描、不触碰。

## 限制

它只统计磁盘上有什么，不判断丢了是否无所谓。标成 `confirm` 的缓存重建可能很慢；插件只告诉你它属于哪一类，决定权在你。

---

[English README](./README.md) · 其他插件：[dsh-doctor](../dsh-doctor) 等本套十件
