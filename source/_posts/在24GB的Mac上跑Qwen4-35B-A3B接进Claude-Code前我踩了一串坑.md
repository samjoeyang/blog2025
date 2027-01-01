---
title: 在 24GB 的 Mac 上跑 Qwen4-35B-A3B，接进 Claude Code 前我踩了一串坑
date: 2027-01-01 21:50:00
categories: AI
tags: [本地大模型, Claude Code, llama.cpp, Qwen, MacBook Pro, 量化]
---

12 月 23 日晚上起手，到 1 月 1 日下午收尾，前后拖了十天，这台 24GB 的 M5 Pro 总算把 Qwen4-35B-A3B 跑顺了，也接进了 Claude Code。最狼狈的时候，两天里死机两回。

先把结论搁这儿：24GB 统一内存上想兼顾流畅和还过得去的编程准确度，我现在只认 Qwen4-35B-A3B 配 Unsloth 的 UD-IQ4_XS GGUF，跑 llama.cpp，Ollama 那个默认标签千万别碰。接进 Claude Code 之后，这套配置连着跑了 71 个多小时，Metal 一次没报过错。

## 机器就这么多

M5 Pro 的 MacBook Pro，15 核 CPU、16 核 GPU，内存带宽 307 GB/s，统一内存 24GB，这是硬天花板，焊死的，没得加。系统是 macOS 27.2.1，磁盘还剩 677GB。动手之前机器上已经装着 Ollama 0.40.22，还有两个模型：qwen3.8:27b-mlx（18GB）和 batiai/qwen3.6-27b:iq4（15GB）。

macOS 默认分给 GPU 的工作集上限大概 17.8GiB，iogpu.wired_limit_mb 默认是 0。这个数我一开始没当回事，后来发现每个决定都绕着它转——哪些权重能安静地待在 GPU 上，全看它脸色。

## 选型这事，我推翻了自己两次

我先从机器上已经有的模型测起，很老实。同一段活：写一个带类型注解的 LRU 缓存，8K 上下文。qwen3.8:27b-mlx 跑出 23.7 tok/s，首 token 预填 3.98 秒；batiai 那个是 15.9 tok/s，0.81 秒。

数字看着还行，两个细节很快露了馅。qwen3.8:27b-mlx 默认 num_ctx 是 131072，不改设置首 token 要等 26.3 秒，压到 8K 才回到 3.98 秒，上下文不调，体验差一个数量级。更要命的是 Qwen3.8-27B 吐出来的代码里冒过 `def __len__(self)5l -> int:` 这种东西，4bit 量化之后准确度打了折，这种输出我不敢让它无人复核就落盘。

所以我最初的推荐，是再补一个 30B-A3B 的 MoE 编程模型，qwen3-coder:30b 或者 glm-4.7-flash:q4_K_M，拿 3B 激活换流畅。

到了 11、12 月，新模型把我这个结论整个盖过去了。回头核对才发现，那两款候选都是 19 到 20GB 的权重，正好压在 17.8GiB 这条线上；编程分数也让 12 月的新模型甩开一截。候选重新放开之后，本机的最优解换成了 Qwen4-35B-A3B，2026 年 12 月 3 日发布，Apache 2.0，SWE-bench Verified 第三方在 xhigh 档跑出 77.6%。

## 35B 凭什么塞得进 24GB

总参数 35B，拆开是 20.5B 主干加 11.5B 的 n-gram 查找表（PLE / Engram），每生成一个 token 只激活 3B 左右。主干 4-bit 量化下来 20.5GB，真正进 GPU 的大约 16.8GB；那张 11.5GB 的查找表交给 llama.cpp 用 mmap 按需从 SSD 读，不常驻统一内存。40 层里只有 10 层保留完整的 KV cache，BF16 下约 20.6 KiB/token，Q8 量化再砍一半，约 10.3 KiB/token。这么一算，300K 上下文的 Q8 KV 也才 3.1GB 上下。KV 从来不是瓶颈，权重、KV 加上日常开着的浏览器和编辑器一起挤 24GB，才是瓶颈。

顺手把同期的 GLM 和 DeepSeek 也对了一遍。GLM-4.7-Flash 是 30B-A3B，支持 200K，SWE-bench Verified 59.2%（官方数字），Q3_K_M 14.2GB 加 128K 的 KV 1.86GB，跑起来确实省事，分数低一档。GLM-5.4 在 12 月 24 日放的开源权重，750B 的 Loop 结构，512GB 内存起，跟这台机器没关系。DeepSeek V4-Flash，284B 总参、13B 激活，SWE-bench 79.0%，Q2 量化约 81GiB，Q4 要 165 到 177GB，得 96 到 128GB 内存；V4-Pro-Max 1.6T 参数、49B 激活，80.6%，Q4 约 385GB。老的 DeepSeek-Coder-V2-Lite 倒是塞得进，16B / 2.4B，Q4 8.2 到 10.1GB，125.8 tok/s，可惜落后两代，还没有 SWE 成绩。

话说到这儿其实挺清楚：24GB 上没有一个 DeepSeek 能跟 Qwen4 比划，想要 DeepSeek 那个级别的编码 Agent，只能走 API。GLM-4.7-Flash 是日常交互更省心的备选，但要 300K 上下文加最高准确度，剩下 Qwen4 一个。

口径得补一句：77.6%、79.0%、80.6% 分别出自不同的评测框架、思考档位和量化版本，不能当同条件横评；差个一两分，那是噪声。但上面那些量级上的差距，方向是清楚的。

## 装起来

llama.cpp 用的是 b13005 官方 macOS arm64 预编译包，挑它是因为同硬件有人实测过，文件 17,078,916 字节，跟 GitHub API 报的能对上：

```bash
mkdir -p ~/llama.cpp
curl -sSL -o /tmp/llama-b13005.tgz \
  https://github.com/ggml-org/llama.cpp/releases/download/b13005/llama-b13005-bin-macos-arm64.tar.gz
tar -xzf /tmp/llama-b13005.tgz -C ~/llama.cpp --strip-components=1
~/llama.cpp/llama-server --version   # version 1.1.1-dev (build 13005)
```

权重从 Unsloth 那个仓库拉，两个分片必须放同一个目录，`-C -` 是为了随时 Ctrl+C 之后还能续传：

```bash
mkdir -p ~/workspace/models/Qwen4-35B-A3B-UD-IQ4_XS
cd ~/workspace/models/Qwen4-35B-A3B-UD-IQ4_XS
R="https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/UD-IQ4_XS"

curl -C - -L --retry 5 --retry-delay 3 -O "$R/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf"
curl -C - -L --retry 5 --retry-delay 3 -O "$R/Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf"
```

下完先别急着起服务，用 `stat -f %z` 把字节数一个个对一遍。4-bit 的 UD-IQ4_XS，主干那个 00001-of-00002 是 20,516,282,464 字节，约 19.1 GiB；查找表 00002-of-00002 是 11,520,258,240 字节，约 10.7 GiB。3-bit 的 UD-IQ3_XXS 主干是 17,214,963,808 字节，约 16.0 GiB，查找表还是 11,520,258,240 字节。两个加起来 26.76GB，比 4-bit 省 5.2GB 磁盘，GPU 占用少约 3.3GB。对不上就是没下完，别往下走。

启动脚本最后长这样，`~/llama.cpp/start-qwen4.sh`。思路是本地有权重就用 `-m` 加载，没有就走 `-hf` 自己拉；按档位切上下文、KV 精度和批大小：

```zsh
SERVER="$HOME/llama.cpp/llama-server"
QUANT="UD-IQ4_XS"; CTX=32768
EXTRA=(); KV=()
BATCH=(-b 1024 -ub 256)     # 默认比 2048/512 省一大截 prefill 峰值显存
MM=("--no-mmproj")          # 纯编码跳过 861MB 视觉投影层

case "$1" in
  --long)  CTX=65536;  KV=(-ctk q8_0 -ctv q8_0) ;;
  --ultra) CTX=131072; KV=(-ctk q8_0 -ctv q8_0) ;;
  --200k)  CTX=204800; KV=(-ctk q8_0 -ctv q8_0) ;;
  --300k)  CTX=307200; KV=(-ctk q8_0 -ctv q8_0) ;;
  --3bit)  QUANT="UD-IQ3_XXS" ;;
  --vision) MM=() ;;
  --fast)  EXTRA+=(--reasoning off) ;;
esac

exec "$SERVER" -m "$LOCAL" --alias qwen4-35b-a3b \
  -c "$CTX" -np 1 --jinja "${MM[@]}" "${BATCH[@]}" "${KV[@]}" \
  --host 127.0.0.1 --port 8080 "${EXTRA[@]}"
```

完整版里还有 `--100k`、`--small-batch`、`--cpu-ops`、`--high-mem` 几个兜底开关。`--vision` 会先看本地有没有 mmproj 文件，缺了就打印下载命令再退出，不会悄悄起一个不支持图片的服务。

## 接进 Claude Code，别动原来的配置

Claude Code 自己说 Anthropic Messages 协议，llama-server 也直接提供这个协议，中间不用加任何网关。关键就一件事：给它单独的配置目录，让平时敲的 `claude` 继续走云端，本地这套另外起个名字 `claude-qwen4`。

`~/.local/bin/claude-qwen4`：

```zsh
#!/bin/zsh
export CLAUDE_CONFIG_DIR="$HOME/.claude-local-qwen4"
exec "$HOME/.local/bin/claude" "$@"
```

`~/.claude-local-qwen4/settings.json`：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8080",
    "ANTHROPIC_AUTH_TOKEN": "local-fake",
    "ANTHROPIC_API_KEY": "",
    "ANTHROPIC_MODEL": "qwen4-35b-a3b",
    "ANTHROPIC_SMALL_FAST_MODEL": "qwen4-35b-a3b",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "qwen4-35b-a3b",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "qwen4-35b-a3b",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "qwen4-35b-a3b",
    "CLAUDE_CODE_MAX_CONTEXT_TOKENS": "131072",
    "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "115000",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    "CLAUDE_CODE_ATTRIBUTION_HEADER": "0",
    "DISABLE_TELEMETRY": "1",
    "NO_PROXY": "localhost,127.0.0.1",
    "no_proxy": "localhost,127.0.0.1"
  },
  "model": "qwen4-35b-a3b",
  "theme": "auto"
}
```

这几个环境变量不是抄文档来的，一个个都有缘由。`--jinja` 不能省，服务端不启用模型自带的 chat template，工具调用直接失效，而 Claude Code 的 Agent 模式全指着它。所有模型槽位——HAIKU、SONNET、OPUS、SMALL_FAST——全指到同一个别名，不然 Claude Code 会悄悄把某类请求送回云端。

`CLAUDE_CODE_ATTRIBUTION_HEADER=0` 这条藏得最深。归属头哪怕只在 prompt 开头动几个 token，前缀缓存相似度就能从 0.999 掉到 0.086，KV cache 复用等于白给。`CLAUDE_CODE_MAX_CONTEXT_TOKENS` 和 `AUTO_COMPACT_WINDOW` 得跟服务端 `-c` 对齐：Claude Code 第一次请求的系统提示词就有约 15,800 token，再算上工具定义和回复缓冲，自动压缩窗口我设在 115000，离 131072 的服务上限留了大约 16K 余量。本机的 Claude Code 是 2.1.263，这俩环境变量只认纯数字，写 `200k` 这种带后缀的它不认。`NO_PROXY=localhost,127.0.0.1` 是因为机器上开着代理，不写进去，本地请求先被代理截了。

## 踩过的坑

Ollama 那个默认标签，直接 OOM。Ollama 库里的 `qwen4:35b-a3b` 是 36 到 37GB 的东西，24GB 的 Mac 必 OOM，CyberQ 12 月 5 日就实测过。非得走 Unsloth 的 GGUF 加 llama.cpp，让 11.5GB 的 n-gram 表留在 SSD 上按需读，才塞得进来。

Unsloth 文档里给过一组参数，`--load-mode mmap --lazy-mode on -ot per_layer_token_embd=CPU`，照抄反而更慢。这套组合会禁掉 llama.cpp 的自动分层适配，日志里会骂你 `tensor_buft_overrides already set by user`，然后每个请求都来一发 Metal `Insufficient Memory`。默认参数下引擎自己会安排分层，别插手。

最阴的一个是 `--high-mem`。我最初的版本让它干两件事：把 `iogpu.wired_limit_mb` 提到 21504，再加 `-ngl 99` 把所有层硬塞进 GPU。日志给的是决定性证据：

```text
0.00.268 W common_fit_params: failed to fit params to free device memory:
          n_gpu_layers already set by user to 99, abort
0.22.098 E ggml_metal_synchronize: error: command buffer 1 failed with status 5
0.22.098 E error: Insufficient Memory (00000008:kIOGPUCommandBufferCallbackErrorOutOfMemory)
0.22.323 E cmn common_conte: llama_process() failed: -3
0.22.384 I model loaded     ← 服务仍监听，但 Metal 后端已坏
```

`-ngl 99` 把自动 fit 给关了，预热计算在 `model loaded` 之前就把 Metal 工作集撑爆。注意最后那行 `model loaded`——服务还监听着，Metal 后端其实已经坏了，之后每个请求连环报 `backend is in error state from a previous command buffer failure`，自愈不了，只能重启。21 GiB 的 wired limit 又只给 macOS 和常驻应用留了大约 3GB，剧烈 swap 的表现就是整机死机。

修复也简单：`--high-mem` 去掉 `-ngl 99`，保留自动分层，上限降到 19456 MiB，脚本里再写一句警告，4-bit 长上下文别碰 `--high-mem`。中间我还试过把 `-b 2048` 降到 1024 救场，完全无效——失败发生在加载期，不在请求的 prefill。降批大小这件事就留作常规兜底了。

4-bit 配 200K、300K 在本机走不通。按 Q8 KV 算账：4-bit 加 131K，权重约 16.8 GB，KV 约 1.35 GB，缓冲约 1 GB，合计 19.1 GB，靠自动分层还能跑；4-bit 加 200K 合计约 19.9 GB，CPU offload 或者 Metal OOM；4-bit 加 300K 约 20.9 GB；3-bit 加 200K 才回落到 16.6 GB 上下（权重约 13.5 GB）。实测也印证：4-bit 加 300K 出现过 `tensor overrides to CPU` 警告，只剩 6.8 tok/s，swap 一直往上涨；4-bit 加 200K 我这儿两次，两次都是 Metal OOM。200K 往上，必须配 3-bit 权重。

mmproj 这东西有两面。用 `-hf` 自动拉取时，llama.cpp 会顺手把 `mmproj-BF16.gguf`（861MB）也下下来，默认 offload 到 GPU，哪怕你一张图都不发。纯写代码这就是白占，所以脚本默认上了 `--no-mmproj`。代价在 1 月 1 日那天找上门：往 Claude Code 里发图片，回我一句：

```text
500 image input is not supported - hint: if this is unexpected,
you may need to provide the mmproj
```

于是补了个按需开关 `--vision`。默认还是 `--no-mmproj`，开了它才去找本地的 `mmproj-BF16.gguf`，用 `--mmproj` 加载，找不到就打印下载命令再退出。启用时心里得有数，它要多占 861MB 的 GPU 内存，最好配 `--long`，或者 `--ultra` 再加 `--3bit`。顺带纠个常见误会：mmproj 只负责让它看懂图和视频帧，Qwen4 生成不了图或视频，阿里云百炼模型页写得很明白，输入文本、图像、视频，输出只有文本。

日志里那几十行 `unused tensor blk.40.*` 是无害的，别被吓到。Qwen4 主体是 `blk.0` 到 `blk.39` 共 40 层，`blk.40` 是内置的 MTP 投机解码草稿头，能看到 `blk.40.nextn.*` 这种名字。不开投机解码，llama.cpp 就当它不存在，不是加载失败。

`Prompt is too long` 是另一个常见坑。Claude Code 的窗口配置必须和服务端 `-c` 对齐，不然要么过早压缩、白开长上下文，要么长回答一头撞上服务端上限。

重启次数多了，8080 端口还容易被残留的 llama-server 占着，报 `couldn't bind HTTP server socket`。两条命令解决：

```bash
lsof -nP -iTCP:8080 -sTCP:LISTEN
kill $(lsof -tiTCP:8080 -sTCP:LISTEN)
```

## 日志我是后来才看懂的

最后跑稳的是 `~/llama.cpp/start-qwen4.sh --ultra`，131K 上下文、4-bit、默认 GPU 上限，连着跑了 71 小时以上，处理了将近 300 万个内部 task，中间一次 Metal 错误都没出。日志里有几处我一开始没看懂，看懂之后才敢说这套配置稳。

先看这条：

```text
4263.44.866.645 I slot print_timing: id 0 | task 2990872 | n_gen = 2348, tg = 20.05 t/s, tg_3s = 18.14 t/s
```

4263 这种数字我头一回以为是分钟，去翻源码才确认是 llama.cpp 自己记的相对时间戳。`common/log.cpp` 里是 `timestamp = t_us() - t_start`，拆开是：

```c
// [M.s.ms.us]
(timestamp / 1000000 / 60),   // 分钟
(timestamp / 1000000 % 60),   // 秒
(timestamp / 1000 % 1000),    // 毫秒
(timestamp % 1000)            // 微秒
```

所以 4263.44.866.645 是服务启动后 4263 分 44.867 秒，折合约 71 小时 03 分，跟前面说的 71 小时对得上。`n_gen` 是本轮已生成的 token，`tg` 是累计平均生成速度，`tg_3s` 是最近 3 秒的瞬时速度，在 5 到 34 t/s 之间跳属于正常，MoE 的专家路由本来就有快有慢。

一次完整请求长这样：

```text
prompt eval time = 180169.82 ms / 15154 tokens ( 84.11 tokens per second)
eval time        = 303318.67 ms /  8263 tokens ( 27.24 tokens per second)
total time       = 483488.49 ms / 23417 tokens
graphs reused    = 1891970
graph reallocs   = 31970 / 0   (same size) / (changed size)
release: ... stop processing: n_tokens = 65689, truncated = 0
```

prefill 84.11 tok/s、解码 27.24 tok/s，是本机到现在最好的一次，说明权重完整待在 GPU 上，没有 CPU offload，也没有严重的 swap 拖累。之前 64K 档跑过 15.6 到 20.9 tok/s，131K 的短请求是 11.9 到 18.8 tok/s。`graphs reused = 1891970` 是累计复用了 189 万次 Metal 计算图；changed size 那栏是 0，上下文尺寸没变过，没触发大块显存重分配。末行 `n_tokens = 65689`、`truncated = 0`，会话累计 65,689 token，没被截断，131K 的窗口正好用了一半。

最后一组数最容易看岔：

```text
selected slot by LCP similarity, f_sim_best = 0.970 (> 0.100 thold), f_keep = 0.850
prompt processing, n_tokens = 1024, progress = 0.66, t = 12.52 s / 81.78 tokens per second
...
prompt processing, n_tokens = 23695, progress = 1.00, t = 279.05 s / 84.91 tokens per second
```

LCP 相似度 0.970，意思是新请求和槽里已有会话的最长公共前缀占了 97%，`f_keep = 0.850` 是保住了 85% 的 KV cache。progress 的分母是完整 prompt，包含缓存命中的部分；`n_tokens` 只算这次新算的。按这两个数的线性关系倒推，完整 prompt 约 66,700 token，其中约 43,000 命中缓存，剩下 23,695 个重算，花了 279 秒。

麻烦的是趋势。同样的指标，重算量先是 15,154，后来约 13,800，这次到了 23,695；命中率从 74% 左右掉到 64.5% 上下。原因在 llama.cpp 默认每 8192 token 建一个 KV checkpoint，Claude Code 每轮把工具结果追加在末尾，只能从最近的 checkpoint 恢复，会话越长，checkpoint 到末尾的平均距离就越长。

解法有点土：一段活告一段落，主动 `/compact` 把上下文压回 15 到 20K，别频繁 `/clear`，`/clear` 会让整个前缀缓存作废，下次冷 prefill 更贵。`--ctx-checkpoints` 和 `--slot-prompt-similarity` 也别去动，社区有人报过改这些参数会触发逐 token 预填退化（llama.cpp #25567、#270）。眼下 85 tok/s 是健康状态。

## 平时用哪档

`--ultra` 是日常档：131K，4-bit，Q8 KV，默认 GPU 上限，实测稳。要更省内存更流畅就 `--long`，64K，swap 压力最小。嫌它想太久，加 `--fast` 关掉思考链，难题准确度会往下掉。真要吃 200K，用 `--200k --3bit`，前提是 UD-IQ3_XXS 已经下好，Claude Code 那边窗口同步改到 204800 / 180000。300K 是极限玩法：`--300k --3bit`，估算 10 到 20 tok/s，冷 prefill 十分钟打底，离线吞整个仓库可以试试。要看图加 `--vision`，多占 861MB，配 `--long` 或者 `--ultra --3bit` 稳一点。停服务用 `kill $(lsof -tiTCP:8080 -sTCP:LISTEN)`，进本地 Claude Code 敲 `claude-qwen4`。

再念一遍：4-bit 长上下文，别碰 `--high-mem`。

## 它的脾气

老实讲，这套东西不是万能的。

那个 77.6% 是 xhigh 思考档跑出来的，500 道题花掉 153.6 小时，六天多。关掉思考，13 项无思考基准平均只剩 34.9%。它合适的是开着思考、给足时间、批量离线的编码活；实时 IDE 补全不合适，高频 Agent 循环也不合适。

内存长期紧绷。131K 窗口加 16.8 GB 权重常驻，swap 跟着会话从 6 GB 涨到 10 到 14 GB，macOS 会自己把 swap 文件撑大。71 小时没报错是真的，可要图个从容，要么退回 `--long`，要么上 48 到 64 GB 统一内存，后者更现实。

图和视频它生成不了，只出文本。24 GB 的 Mac 想玩视频可以另装 LTX-2.5 22B Distilled 的 4-bit MLX 或者 Wan 2.2 TI2V-5B，但必须先停掉 llama-server，别让它们跟 16.8 GB 的权重抢内存。

我现在是这么分工的：本地 Qwen4 负责隐私代码、补全、单文件改写和离线难题，复杂的多文件 Agent 和长终端循环还是交给云端。

折腾到 1 月 1 日把 `--vision` 补上，这事大概可以告一段落。71 小时没掉链子，我是真打算就这么用下去。只是每次在活动监视器里看 swap 从 6G 爬到 12G，都会想起 48GB 的报价单……这钱，你说该不该掏？

## 附 · 查过的来源

- Apple 官方 M5 Pro 技术规格（307 GB/s、24 GB 可选）：support.apple.com/zh-mo/126318
- Qwen4-35B-A3B 发布与架构（2026-12-03）；阿里云百炼 qwen4-35b-a3b 模型页（2026-12-10 更新）
- Unsloth `unsloth/Qwen4-35B-A3B-GGUF` 仓库与量化文件清单（HuggingFace）
- macduty.com《Run Qwen4-35B-A3B on a Mac mini M5 Pro with 24 GB》（2026-12-09 实测）
- halfpennymac.com 同硬件 Metal 工作集与 `--no-mmproj` 实测（2026-12-05）
- llamaperf.com M5 Pro 24GB 模型实测汇总（2026-12-23）
- CyberQ《24GB Mac 跑得动哪些新模型》（2026-12-05，Ollama 36GB OOM 实测）
- agihunt.info 16 项基准汇总（SWE-bench 500 题 77.6% 与 153.6 小时）
- ggml-org/llama.cpp：`common/log.cpp`（时间戳格式）、`tools/server/README.md`、issue #25567 与 #16646；TheTom/llama-cpp-turboquant #270（checkpoint 逐 token 退化）
- Claude Code 官方环境变量参考：code.claude.com/docs/zh-CN/env-vars
- 本机实测记录：2026-12-23 到 2027-01-01（llama.cpp b13005、`UD-IQ4_XS` / `UD-IQ3_XXS`、131K `--ultra` 档）

> 口径说明：硬件参数与本机数据来自 2026-12-23 到 2027-01-01 的实测记录；外部评测与发布信息按 2026 年 12 月至 2027 年 1 月的公开资料核对，出处列在上面。
