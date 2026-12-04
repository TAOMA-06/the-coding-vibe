# 工单跟踪：GitHub Issues

[TAOMA-06/music-code-home](https://github.com/TAOMA-06/music-code-home) 的 GitHub Issues 是规格、工单及 Wayfinder 路线图的唯一追踪目标。现有 `.scratch/` 文件仅作为历史参考，不作为工单跟踪目标。

## 工单操作

使用 `gh`。首次写入前运行 `gh repo view --json nameWithOwner`，确认目标是 `TAOMA-06/music-code-home`。命令也可显式指定 `-R TAOMA-06/music-code-home`。

- 创建或发布规格：`gh issue create --title "..." --body-file <file>`。
- 查询：`gh issue view <number> --json number,title,body,labels,comments`；列表用 `gh issue list`。
- 分诊：`gh issue edit <number> --add-label <label>` 或 `--remove-label <label>`。
- 关闭：先用 `gh issue comment <number> --body "..."` 记录结论，再用 `gh issue close <number>`。
- 父子关系：用 GitHub 原生子工单，`gh issue edit <parent> --add-sub-issue <child>`（gh 2.94+）。旧版可用 `gh api --method POST repos/{owner}/{repo}/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`。
- 阻塞关系：用 GitHub 原生依赖，`gh issue edit <child> --add-blocked-by <blocker>`（gh 2.94+）。旧版可用 `gh api --method POST repos/{owner}/{repo}/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`。数据库 ID 用 `gh api repos/{owner}/{repo}/issues/<number> --jq .id` 获取，不是工单编号。开放阻塞数用同一接口的 `.issue_dependencies_summary.blocked_by` 查看。

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Wayfinding operations

- 路线图是带 `wayfinder:map` 标签的 issue，决策票是它的原生子工单，仅使用相应的 `wayfinder:<type>` 标签。
- 从开放、未指派且没有开放阻塞项的子工单中选取下一项；用 `gh issue edit <number> --add-assignee @me` 认领。
- 将答案写入决策票评论，再关闭决策票；在路线图的 Decisions so far 中追加带标题的链接和一句摘要。
