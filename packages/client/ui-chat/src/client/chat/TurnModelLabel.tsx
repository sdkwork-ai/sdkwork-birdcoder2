/** Completed-Turn route label: the model that produced the reply. */

import css from './TurnModelLabel.module.css'

export interface TurnModelLabelProps {
  /** Route the reply came from, or undefined when its attempts split across routes. */
  readonly route: TurnRouteIdentity | undefined
  /** Display-ready label naming that route. */
  readonly label: string
}

/** The exact provider/model pair a label stands for. */
interface TurnRouteIdentity {
  readonly provider: string
  readonly model: string
}

/**
 * Turn-route reading seated before the clock in a completed Turn's tail.
 * @param props - the attributed route, when there is exactly one, and the label.
 * @returns The route label carrying its provider/model identity for inspection.
 */
export function TurnModelLabel({ route, label }: TurnModelLabelProps) {
  return (
    <span
      className={css.root}
      data-turn-model
      {...route === undefined ? {} : { 'data-provider-id': route.provider, 'data-model-id': route.model }}
    >
      {label}
    </span>
  )
}
