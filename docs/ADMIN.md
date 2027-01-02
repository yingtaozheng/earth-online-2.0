# 后台管理指南

后台地址：`https://earthlog.online/admin/`（不在菜单里，搜索引擎不收录）。它和游戏共用登录：在同一个浏览器里先登录游戏，再打开后台。

## 第一次使用

1. **迁移上线**：`supabase/migrations/20261231_memberships.sql` 要先应用到线上 Supabase（由你批准后执行）。没上线之前，游戏会自动隐藏「Membership」，其他功能不受影响。
2. **把自己设为管理员**：在 Supabase 的 SQL Editor 里运行（换成你登录游戏用的邮箱）：

   ```sql
   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}' where email = '你的邮箱';
   ```

   这个标记只能在数据库里改，玩家自己改不了。
3. **在游戏里退出再登录**，让新的身份进到登录状态里，然后打开 `/admin/`。

## 四档

| 档位 | 怎么得到 | 现在的作用 |
|---|---|---|
| Free | 默认 | 和现在一样 |
| Beta Tester | 兑换码或你授权 | 身份卡显示 Beta Tester Pass |
| Pro | 兑换码或你授权（以后也可以订阅） | 身份卡显示 Pro Pass |
| Developer | 你授权 | 身份卡显示 Lifetime Earth Pass |

一个人有好几条有效权限时取最高的一档。第 4 阶段的托管 Game Master 上线后，档位才开始决定额度（ROADMAP §6.1）。

## 发兑换码

后台 → **License keys**：

- 一次 1–200 个；时长 30 天 / 90 天 / 1 年 / 永久 / 自定义天数；设备数 1–3；每个码可用几次（默认 1）；码本身的截止日期（可选）；备注（比如「Beta 第一批」）。
- 生成后**只显示这一次**：点「Copy all」或「Download CSV」保存。数据库只存码的指纹（哈希），以后看不到原文，列表里只显示末四位。
- 还没用过的码可以「Withdraw」作废。已经兑换出去的档位不受影响，要改就到玩家那里改。

玩家在 设置 → Membership 输入码。要先登录并确认邮箱；连续输错 5 次会暂停 15 分钟。

## 管理玩家

后台 → **Players** → Manage：

- **Grant**：直接给某人一档（时长、设备数、备注）。
- 每条权限都可以：+30 天、+1 年、改成永久、换档位、改设备数、暂停、撤销、重新启用。
- **设备**：重命名、删除某一台、全部删除（你不受 30 天限制）。
- **备注**：只有你看得到，比如「Kevin」「Beta Tester 01」。
- **Codes tried**：这个人试过的码和结果。列表里「Warnings」一栏会标出 24 小时内输错 5 次以上的人。

## 设备规则

- 每个浏览器有一个随机 ID，数据库只存它的指纹，再加一个「Chrome on macOS」这样的名字。一个账号最多记 10 台。
- 付费档按最先使用的 N 台算（N = 设备数），后面的显示「Waiting」，在那台设备上按 Free 算。
- 玩家每 30 天可以自己删一台算数的设备，腾出位置；删「Waiting」的不限次数。

## Earth Online AI（托管 Game Master）

- 默认就用它，不用填 key。费用走你的 OpenAI key，也就是 Supabase 密钥里的 `OPENAI_API_KEY`。
- **没登录的玩家**第一次用时会自动得到一个匿名账号（Guest）。Guest 不在玩家列表里，没有玩家编号，不能兑换码，按 **Guest** 这一列的限额算。90 天没用 AI 的 Guest 账号每天凌晨（UTC）自动删除。要用这个功能，Supabase → Authentication → Sign In / Providers 里的 **Allow anonymous sign-ins** 必须打开（已开）。
  - 那里的两条提示：①「匿名用户用 authenticated 角色」——已处理：存档（saves）和玩家编号（profiles）都不让 Guest 读写，Guest 也不会登记设备、不能兑换码；②「建议开 captcha」——你决定先不开。兜底是每个 IP 每天 30 次 AI、全站每天 $10 上限，以及 Supabase → Authentication → Rate Limits 里的匿名登录限额（默认每个 IP 每小时 30 个）。真被刷了，再开 Turnstile。
- 后台 → **Earth Online AI**：
  - 今天和本月花了多少钱、今天的请求数、现在是运行中、今天已暂停还是已关闭；
  - Guest：本月 Guest 一共花了多少、多少次请求、有多少个 Guest 账号；
  - ⚠️ 警告：1 小时内请求超过 20 次、当天费用超过这档月上限的一半、24 小时内新增设备太多、同一个码被 3 个以上账号试过、全站当天费用达到提醒线、全站今天已暂停。**警告不会自动暂停任何人**，要不要处理由你决定；Guest 显示为「guest + 账号 ID 前 8 位」；
  - **警告邮件**：新警告每 10 分钟检查一次，从 no-reply@earthlog.online 发到 admin@earthlog.online，同一条警告每天（UTC）最多发一次。警告下面会写今天已经发了几封。要发邮件，Supabase 密钥里必须有 `RESEND_API_KEY`（在 Resend 新建一把只能发信的 key）；没有 key 时警告先攒着，加上 key 后下一轮就发出去；
  - 本月花费最多的玩家；
  - **改了这里的数字，请告诉我同步更新 `src/data/tiers.ts`**：玩家在设置 → Tiers 看到的表是按那个文件显示的，服务器按这里执行。
  - **所有限额都能在这里改**（Guest、Free、Beta、Pro、Developer 各一列）：每档每 7 天几次 check-in 和任务推荐、每月几次规则解析、周记长度、请求间隔、同时请求数、月度成本上限、单次输出上限、用哪个模型、到成本上限后停用还是换便宜模型；模型 ID、价格、思考强度；全站每天的提醒线和停止线、每个 IP 每天次数、总开关。保存后下一个请求就生效。
- **玩家自己的 API key**：Free（包括没登录的）每 7 天 2 次 check-in、1 次任务推荐；Beta 10 次、5 次；Pro 和 Developer 不限。这些请求不经过服务器，后台看不到，也不花你的钱；次数记在玩家设备上，规定写在 `src/data/tiers.ts`。
- 玩家 → Manage → **Block hosted AI**：只停这个人的托管 AI，他自己的 key 照样能用。
- 次数按**最近 7 天**滚动计算（不按每周开始日），规则解析和费用按自然月（UTC）计算。失败的请求不计次数。
- 全站当天（UTC）费用达到停止线（默认 $10）后，当天剩下的时间里所有人的托管 AI 都暂停，第二天自动恢复。
- 周记不会被存下来：数据库只记次数、token 数和费用。

## 其他

- **Audit log**：你在后台做的每一步，谁、什么时候、对谁、改了什么。
- **Tools → Restart numbers**：正式发布时用。先在 Supabase → Authentication → Users 删掉测试账号，再输入 RESTART 确认，剩下的已确认账号按注册顺序从 #0001 重新编号。
- 后台**完全不读周记**（`saves` 表）。

## 把仓库改成私有

网站现在由 GitHub Pages 提供。免费账号的私有仓库不能用 GitHub Pages，所以要先把网站搬到 **Cloudflare Pages**（免费，私有仓库也能用，你的 DNS 本来就在 Cloudflare）。自动部署已经准备好了（`.github/workflows/cloudflare-pages.yml`），没有密钥时它什么也不做。按顺序：

1. **Cloudflare 建一把 token**：右上角头像 → My Profile → API Tokens → Create Token → Create Custom Token。权限选 **Account → Cloudflare Pages → Edit**，账户选你的账户，建好后复制 token（只显示一次）。
2. **复制 Account ID**：Cloudflare 左侧 Workers & Pages，右边栏有 Account ID。
3. **放进 GitHub**：仓库 Settings → Secrets and variables → Actions → New repository secret，建两个：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`。
4. **第一次部署**：GitHub → Actions → Deploy to Cloudflare Pages → Run workflow。跑完后网站在 `https://earth-online.pages.dev`，先打开看一眼（这个地址的存档和正式网址是分开的，正常）。之后每次合并到 main 都会自动部署。
5. **换域名**：Cloudflare → Workers & Pages → earth-online → Custom domains → 添加 `earthlog.online`，再添加 `www.earthlog.online`。Cloudflare 会自动改 DNS（原来指向 GitHub 的记录会被替换）。
6. **www 跳到主域名**：Cloudflare → earthlog.online → Rules → Redirect Rules → 用模板 **Redirect from WWW to Root**（301）。这样玩家永远在同一个网址，存档不会分成两份。
7. **确认**：打开 earthlog.online，能正常进入游戏、登录、同步。域名不变，所以玩家的本地存档和登录都不受影响。
8. **改私有**：GitHub 仓库 Settings → General → 最下面 Danger Zone → Change visibility → Private。之后 GitHub Pages 的部署会自动跳过，不会报错。
9. 可选：GitHub 仓库 Settings → Pages 里把自定义域名删掉。

注意：
- 私有仓库每月有 2,000 分钟免费的 GitHub Actions。按现在的开发节奏，大约每月 500–900 分钟，够用。
- Hostinger 那条自动上传（`hostinger.yml`）不受影响，没配密钥就继续跳过。

