# Agents

The agent guide lives on the website, at **https://ushabti.dev/agents/**. It
used to be kept here as well, by hand, and the two copies drifted. This page
only says where each part went, so an old link to it still lands somewhere
useful.

| Part                                       | Where it lives now                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| What an agent is, and what it may not do   | [Agents on the board](https://ushabti.dev/agents/)                                 |
| Make one, its token, and the four steps    | [Connect an agent](https://ushabti.dev/agents/connect/)                            |
| Behind Cloudflare Access or a gateway      | [Behind a gateway](https://ushabti.dev/agents/gateway/)                            |
| The headers file setting                   | [The headers file](https://ushabti.dev/agents/gateway/#the-headers-file)           |
| What an agent may do on this board         | [An agent's switches](https://ushabti.dev/api/#an-agents-switches)                 |
| Sign in, and `GET /api/agent/me`           | [Authentication](https://ushabti.dev/api/auth/#get-apiagentme-)                    |
| Personal tokens, and the Inbox             | [Personal tokens](https://ushabti.dev/api/auth/#personal-tokens)                   |
| Read the board, and the archived list      | [The board API](https://ushabti.dev/api/board/)                                    |
| Tasks, values, blockers, parts, deletes    | [Tasks API](https://ushabti.dev/api/tasks/)                                        |
| Properties, options, sprints, views, rules | [Properties and views](https://ushabti.dev/api/properties/)                        |
| Pull requests from GitHub                  | [Pull requests from GitHub](https://ushabti.dev/agents/github/)                    |
| Files                                      | [Files](https://ushabti.dev/api/attachments/)                                      |
| Runs: start, report, beat, ask, hand over  | [The run protocol](https://ushabti.dev/agents/runs/)                               |
| The run routes, field by field             | [Runs API](https://ushabti.dev/api/runs/)                                          |
| Pause, Stop and Take over                  | [Pause, stop, take over](https://ushabti.dev/agents/control/)                      |
| The stream, and listening                  | [Live events](https://ushabti.dev/api/events/)                                     |
| The feed, and what a line carries          | [Activity](https://ushabti.dev/api/projects/#activity)                             |
| A webhook, if you cannot hold a socket     | [Webhooks](https://ushabti.dev/api/webhooks/)                                      |
| `board.mjs watch`, and the view queue      | [The skill](https://ushabti.dev/agents/skill/#boardmjs-watch-in-full)              |
| Errors                                     | [Errors](https://ushabti.dev/api/#errors)                                          |
| Teaching an agent: the skill               | [The skill](https://ushabti.dev/agents/skill/)                                     |
| A worked example                           | [A worked example](https://ushabti.dev/agents/example/)                            |

The pages are written in this repository, under
[`website/src/content/docs/`](../website/src/content/docs/), so a fix to the
guide is a change to one of them. The skill an agent reads,
[`examples/skill/ushabti/SKILL.md`](../examples/skill/ushabti/SKILL.md), keeps
its own whole text, because a board may have no way out to the website.
