import { memo, useCallback } from 'react'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ChatNodeViewProps, PerformanceUsageInjected, TurnModelInjected, TurnTailOwnerProps,
} from '../contract/slots.ts'
import { TurnModelLabel } from './TurnModelLabel.tsx'
import { modelLabelOf } from './token-format.ts'
import { MessageIconActions } from './MessageIconActions.tsx'
import { TurnUsagePanel } from './TurnUsagePanel.tsx'
import { assistantText } from './turn-assistant.ts'
import { hasAssistantReplyContent } from '../contract/assistant-content.ts'
import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatSnapshot } from '../contract/snapshot.ts'
import css from './TurnTailNodeView.module.css'

type TurnTailNodeViewProps = ChatNodeViewProps<'turn-tail'>
  & PropsRenderSlots<
    'conversation.chat.turnTail' | 'conversation.chat.assistant-actions' | 'conversation.chat.message.trailing'
  >
  & InjectFace<PerformanceUsageInjected & TurnModelInjected>

function lastContent(snapshot: ChatSnapshot, turn: number, skipWarning: boolean): ChatNode | undefined {
  const keys = snapshot.locations.getTurn(turn)
  for (let index = keys.length - 1; index >= 0; index--) {
    const node = snapshot.nodes.get(keys[index] as string) as ChatNode | undefined
    if (node === undefined || node.kind === 'turn-tail' || node.kind === 'turn-process'
      || (skipWarning && node.kind === 'turn-max-tokens')) continue
    return node
  }
  return undefined
}

/** Turn-local actions and feature tail over the Location index, independent of Assistant placement. */
export const TurnTailNodeView = memo(function TurnTailNodeView({
  node, openFile, forkAt, renderSlot, t, useAccess, useChat, usePerformanceUsage,
  modelNames,
}: TurnTailNodeViewProps) {
  const detailed = usePerformanceUsage(mode => mode) === 'detailed'
  const forkAllowed = useAccess('session/fork')
  const data = node.data
  const hasLaterChatNode = useChat(snapshot =>
    (lastContent(snapshot, data.turn, true)?.anchorSeq ?? -1) > (data.closing?.finalNode.seq ?? data.seq))
  const endsWithResponse = useChat((snapshot) => {
    if (snapshot.timeline.turnOrder.at(-1) !== data.turn) return false
    const last = lastContent(snapshot, data.turn, false)
    const block = last?.kind === 'assistant-step' ? last.data.blocks.findLast(candidate =>
      (candidate.kind !== 'text' && candidate.kind !== 'reasoning') || candidate.text.trim() !== '') : undefined
    return block !== undefined && hasAssistantReplyContent([block])
  })
  const branchAction = useCallback(() => { forkAt(data.seq) }, [data.seq, forkAt])
  const turn = node.location.kind === 'turn' || node.location.kind === 'step'
    ? node.location.turn
    : undefined
  if (turn === undefined) return null
  const closing = data.closing
  const owner: TurnTailOwnerProps = { turn, seq: closing?.finalNode.seq ?? data.seq, openFile }
  const tail = renderSlot('conversation.chat.turnTail', owner)
  if (closing === null) return tail === null ? null : <div className={css.root} data-turn-tail={data.turn}>{tail}</div>
  // The route the reply came from; a Turn whose attempts split across routes
  // names each one, so the footer never presents one of two as the whole.
  // A Turn bills only when its usage is complete, so a footer without usage
  // names no model rather than guessing from the Session's current selection.
  const routes = data.tokenUsage?.routes ?? []
  const names = modelNames(routes)
  const labels = routes.map(route => modelLabelOf(
    route,
    names.get(`${route.provider}\u0000${route.model}`),
    t,
    routes.find(other => other.model === route.model && other.provider !== route.provider),
  ))
  // Interruption-frozen partials carry no messageId, so they address no
  // durable message and contribute no per-message actions.
  const messageId = closing.finalNode.messageId
  const assistantActions = messageId === undefined
    ? null
    : renderSlot('conversation.chat.assistant-actions', { messageId })
  // After the branch (share) control: a feature that acts on the message itself
  // — such as saving it to a collection — sits beside the row's other message
  // actions rather than ahead of the copy control.
  const trailingActions = messageId === undefined
    ? null
    : renderSlot('conversation.chat.message.trailing', {
      messageId,
      text: assistantText(closing.blocks),
    })
  return (
    <div
      className={css.root}
      data-turn-tail={data.turn}
      data-actions-reveal={endsWithResponse ? 'always' : 'hover'}
    >
      {tail}
      <MessageIconActions
        text={assistantText(closing.blocks)}
        time={closing.time}
        clock="end"
        // The branch action owns boundary resolution: it sends the real
        // turn/end seq it already has, and the Host cuts exactly there.
        onBranch={forkAllowed ? branchAction : undefined}
        branchUnavailable={data.branchUnavailable || hasLaterChatNode}
        className={css.actions}
        trailingActions={trailingActions}
        extraActions={assistantActions}
        usageAction={detailed && data.tokenUsage !== undefined
          ? <TurnUsagePanel usage={data.tokenUsage} t={t} />
          : null}
        modelLabel={labels.length === 0 ? undefined : (
          <TurnModelLabel route={routes.length === 1 ? routes[0] : undefined} label={labels.join(', ')} />
        )}
        t={t}
      />
    </div>
  )
})
