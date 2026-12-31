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

## 其他

- **Audit log**：你在后台做的每一步，谁、什么时候、对谁、改了什么。
- **Tools → Restart numbers**：正式发布时用。先在 Supabase → Authentication → Users 删掉测试账号，再输入 RESTART 确认，剩下的已确认账号按注册顺序从 #0001 重新编号。
- 后台**完全不读周记**（`saves` 表）。
