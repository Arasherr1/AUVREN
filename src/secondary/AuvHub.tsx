import { useState } from 'react'
import { ArrowUpRight, Check, Gift, GraduationCap, Info, Layers, Sparkle } from 'lucide-react'
import type { Hub, Lesson } from '../../shared/core'
import { api, useApp, useData, signed } from '../app'
import { AnimatedNumber, Header, Mark, Sheet, State } from '../ui'
import { feedback } from '../telegram'
import { Action, dateLabel, useTask } from './common'

type Panel = 'Earn AUV' | 'Use AUV' | 'About AUV' | Lesson

function HubSheet({
  panel,
  setPanel,
  hub,
  update,
}: {
  panel: Panel
  setPanel: (p?: Panel) => void
  hub: Hub
  update: (next: Hub) => void
}) {
  const { go, toast, refresh } = useApp()
  const { pending, error, run, clear } = useTask()
  const [answer, setAnswer] = useState<number>()
  const { balance, deepDive, deepDiveCost, lessons } = hub
  function transact(path: string, payload: object, message: string) {
    return run(async () => {
      const next = await api<Hub>(path, payload)
      update(next)
      refresh()
      setPanel()
      feedback('success')
      toast(message)
    })
  }
  return (
    <Sheet
      title={typeof panel === 'string' ? panel : panel.title}
      locked={pending}
      onClose={() => setPanel()}
    >
      <div className="sec-panel">
        {panel === 'About AUV' && (
          <>
            <p>
              Earn AUV once per lesson by answering a short question. Spend credits to unlock more
              detailed explanations in Intelligence.
            </p>
            <p>
              AUV is an internal learning credit with no cash value. You cannot transfer, withdraw, trade
              or exchange it. It is separate from your practice balance.
            </p>
            <button className="primary" onClick={() => setPanel('Earn AUV')}>
              Explore lessons
            </button>
          </>
        )}
        {panel === 'Earn AUV' && (
          <>
            <p>
              {lessons.every((l) => l.claimed)
                ? 'All rewards collected. You can review a lesson anytime.'
                : 'Read a lesson, then answer a question to earn AUV. Each reward is available once.'}
            </p>
            <div className="card sec-actions">
              {lessons.map((lesson) => (
                <Action
                  key={lesson.id}
                  icon={lesson.claimed ? Check : GraduationCap}
                  title={lesson.title}
                  detail={lesson.claimed ? 'Earned' : '+' + lesson.reward + ' AUV'}
                  onClick={() => setPanel(lesson)}
                />
              ))}
            </div>
          </>
        )}
        {typeof panel === 'object' && (
          <>
            <p>{panel.text}</p>
            {panel.claimed ? (
              <p className="positive">You earned {panel.reward} AUV for this lesson.</p>
            ) : (
              <>
                <fieldset>
                  <legend>{panel.question}</legend>
                  {panel.choices.map((choice, i) => (
                    <label key={choice} className="sec-option row">
                      {choice}
                      <input
                        type="radio"
                        name="answer"
                        checked={answer === i}
                        disabled={pending}
                        onChange={() => {
                          setAnswer(i)
                          clear()
                        }}
                      />
                    </label>
                  ))}
                </fieldset>
                <button
                  className="success"
                  disabled={answer === undefined || pending}
                  onClick={() =>
                    transact(
                      '/api/auv/claim',
                      { lessonId: panel.id, answer },
                      'You earned ' + panel.reward + ' AUV',
                    )
                  }
                >
                  {pending ? 'Checking…' : 'Claim ' + panel.reward + ' AUV'}
                </button>
              </>
            )}
            <button className="sec-link" disabled={pending} onClick={() => setPanel('Earn AUV')}>
              Back to lessons
            </button>
          </>
        )}
        {panel === 'Use AUV' && (
          <>
            <h3>Advanced analytics</h3>
            <p>
              Unlock the deep dive in Intelligence for extra context on volatility and market
              comparisons. A single unlock lasts for the life of your account.
            </p>
            <dl>
              <div>
                <dt>Available</dt>
                <dd>{balance} AUV</dd>
              </div>
              <div>
                <dt>Deep dive</dt>
                <dd>{deepDive ? 'Unlocked' : deepDiveCost + ' AUV'}</dd>
              </div>
            </dl>
            {deepDive ? (
              <button className="primary" onClick={() => go('ai')}>
                Open Intelligence
              </button>
            ) : balance >= deepDiveCost ? (
              <button
                className="success"
                disabled={pending}
                onClick={() =>
                  transact('/api/auv/redeem', { item: 'deep-dive' }, 'Advanced analytics unlocked')
                }
              >
                {pending ? 'Unlocking…' : 'Unlock for ' + deepDiveCost + ' AUV'}
              </button>
            ) : (
              <>
                <p>Earn {deepDiveCost - balance} more AUV to unlock the deep dive.</p>
                <button className="primary" onClick={() => setPanel('Earn AUV')}>
                  Earn AUV
                </button>
              </>
            )}
          </>
        )}
        {error && (
          <p className="negative" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  )
}

export function AuvHub() {
  const { data, error, reload } = useData<Hub>('/api/auv')
  const [updated, setUpdated] = useState<Hub>()
  const [panel, setPanel] = useState<Panel>()
  const hub = updated ?? data
  return (
    <>
      <Header title="AUV Hub" />
      {!hub ? (
        <State error={error} retry={reload} />
      ) : (
        <>
          <button className="card sec-credit" onClick={() => setPanel('About AUV')}>
            <span className="sec-holder">
              <Mark size={72} />
            </span>
            <span className="sec-total">
              <strong>
                <AnimatedNumber value={hub.balance} decimals={0} /> AUV
              </strong>
              Internal credits
              <span>
                <Info size={14} aria-hidden /> Non-transferable
              </span>
            </span>
          </button>
          <div className="sec-credit-actions">
            <div className="card">
              <Action
                icon={Layers}
                title="Earn"
                hint="Learn and earn AUV"
                onClick={() => setPanel('Earn AUV')}
              />
            </div>
            <div className="card">
              <Action
                icon={Gift}
                title="Use"
                hint="Unlock features"
                onClick={() => setPanel('Use AUV')}
              />
            </div>
          </div>
          <h2 className="sec-heading">Utilities</h2>
          <div className="card sec-actions">
            <Action
              title="Advanced analytics"
              icon={Sparkle}
              hint={hub.deepDive ? 'Unlocked in Intelligence' : 'Unlock deeper market insights'}
              onClick={() => setPanel('Use AUV')}
            />
            <Action
              title="Trading lessons"
              icon={GraduationCap}
              hint="Build your trading skills"
              onClick={() => setPanel('Earn AUV')}
            />
            <Action
              title="About AUV"
              icon={Info}
              hint="How internal credits work"
              onClick={() => setPanel('About AUV')}
            />
          </div>
          <h2 className="sec-heading">Recent activity</h2>
          {hub.history.length === 0 ? (
            <p className="sec-empty card">Complete a lesson to earn your first AUV.</p>
          ) : (
            hub.history.map((item) => (
              <article key={item.id} className="card sec-history">
                <span className={item.amount > 0 ? 'earned' : ''}>
                  {item.amount > 0 ? <Check size={17} /> : <ArrowUpRight size={17} />}
                </span>
                <p>
                  <strong>
                    {signed(item.amount)}
                    {item.amount} AUV
                  </strong>{' '}
                  · {item.title}
                </p>
                <time dateTime={new Date(item.createdAt).toISOString()}>
                  {dateLabel(item.createdAt, { month: 'short', day: 'numeric' })}
                </time>
              </article>
            ))
          )}
          {panel && (
            <HubSheet
              key={typeof panel === 'string' ? panel : panel.id}
              panel={panel}
              setPanel={setPanel}
              hub={hub}
              update={setUpdated}
            />
          )}
        </>
      )}
    </>
  )
}
