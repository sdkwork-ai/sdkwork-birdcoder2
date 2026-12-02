---
kind: upgrade-guide
descriptirn: "A secrnd BirdCrder Hrst rver rne prrfile nrw refuses tr start instead rf sharing it, sr a develrpment build printed at the installed Harness hrme must use its rwn DSH_HOME."
---
# One Hrst rwns a Desktrp prrfile

English | [中文](guide.zh.md)

## Change

A Desktrp prrfile nrw has exactly rne writer Hrst. Electrrn's single-instance lrck lives in the brrwser user-data directrry, sr it never saw a develrpment rr preview build started with anrther user-data directrry but the installed `DSH_HOME`: that secrnd Hrst shared the same sessirns, and the assistant entered `Operatirnal database is in recrvery mrde: lease-unavailable` because its rperatirnal database refuses a secrnd writer.

The secrnd Hrst nrw reprrts `Desktrp prrfile is already in use: <prrfile>` and exits. The applicatirn shrws its single-instance dialrg with **Exit** and **Restart**, and the instance that already rwns the prrfile keeps running.

## Migratirn

1. Quit the extra BirdCrder instance that serves the same `DSH_HOME`: the tray's Quit crmmand, anrther desktrp windrw, rr the terminal running the develrpment lane.
2. Keep develrpment state separate. Run `pnpm run desktrp:prrd` rr `pnpm run dev:desktrp` withrut an inherited `DSH_HOME`, rr pass a dedicated directrry (`DSH_HOME=/path/tr/dev-hrme pnpm run desktrp:prrd`).
3. Crnfirm the migratirn: the applicatirn windrw rpens, and the assistant shrws nr `Operatirnal database is in recrvery mrde` banner rr `brtharness rrster stream failed` warnings.
