import { useEffect, useRef, useState } from 'react'
import { COPY } from '../../shared/copy'
import type { ModelOption, ModelSelectionState, SelectModelResult } from '../../shared/model-options'
import { getBridge } from '../bridge'
import './models.css'

const noteId = (option: ModelOption): string => `model-note-${option.id}`

/**
 * Lists the AI model options. Only the options main marks as enabled can be chosen; the others stay
 * visible, tagged as not available, with their note. There is no input for a key or any other text:
 * the panel only ever picks one of the listed options. The list and the selection come from main,
 * and every answer replaces the shown state, so the panel never guesses which option is in use.
 */
export function ModelPanel(): React.JSX.Element {
  const [state, setState] = useState<ModelSelectionState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().listModels())
      .then(
        (initial) => {
          if (mountedRef.current) setState(initial)
        },
        () => {
          if (mountedRef.current) setLoadFailed(true)
        }
      )
    return () => {
      mountedRef.current = false
    }
  }, [])

  const choose = (option: ModelOption): void => {
    if (!option.enabled || saving) return
    setSaving(true)
    setRefused(false)
    let call: Promise<SelectModelResult>
    try {
      call = getBridge().selectModel(option.id)
    } catch (error) {
      call = Promise.reject(error)
    }
    call
      .then(
        (result) => {
          if (!mountedRef.current) return
          setState(result.state)
          setRefused(!result.ok)
        },
        () => {
          // The previous state stays: it is the last one main reported.
        }
      )
      .then(() => {
        if (mountedRef.current) setSaving(false)
      })
  }

  return (
    <section className="model-panel" aria-labelledby="model-panel-title">
      <h2 className="model-panel-title" id="model-panel-title">
        {COPY.models.title}
      </h2>
      <p className="model-panel-intro">{COPY.models.intro}</p>
      {loadFailed ? (
        <p className="model-panel-failure" role="alert">
          {COPY.models.loadFailed}
        </p>
      ) : null}
      {state === null ? null : (
        <div className="model-options" role="radiogroup" aria-labelledby="model-panel-title">
          {state.options.map((option) => (
            <label
              className={option.enabled ? 'model-option' : 'model-option model-option-unavailable'}
              key={option.id}
            >
              <input
                type="radio"
                className="model-radio"
                name="checkfy-model"
                value={option.id}
                checked={option.id === state.selectedId}
                disabled={!option.enabled || saving}
                aria-describedby={noteId(option)}
                onChange={() => choose(option)}
              />
              <span className="model-option-label">{option.label}</span>
              {option.enabled ? null : (
                <span className="model-option-tag">{COPY.models.unavailableTag}</span>
              )}
              <span className="model-option-note" id={noteId(option)}>
                {option.statusNote}
              </span>
            </label>
          ))}
        </div>
      )}
      <p className="model-panel-note" id="model-panel-subscription-note">
        {COPY.models.subscriptionNote}
      </p>
      {saving ? (
        <p className="model-panel-saving" role="status">
          {COPY.models.saving}
        </p>
      ) : null}
      {refused ? (
        <p className="model-panel-failure" role="alert">
          {COPY.models.refused}
        </p>
      ) : null}
    </section>
  )
}
