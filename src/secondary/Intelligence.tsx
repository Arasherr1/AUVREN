import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  History,
  MessageCircleMore,
  MessageSquare,
  Plus,
  Send,
  Shield,
  Sparkle,
  Trash2,
  Wallet,
} from 'lucide-react'
import type { Conversation, Intelligence as Workspace } from '../../shared/core'
import type { Asset } from '../../shared/engine'
import { useApp, useData, api, nativeCurrency, stamp } from '../app'
import { Header, Sheet, Coin, Sparkline, State } from '../ui'
import { nativeTelegram } from '../telegram'
import { Source } from '../Freshness'
import { requestId } from '../request-id'
import { Action, useTask } from './common'

const Markdown = lazy(() => import('react-markdown'))

function Briefing({ asset }: { asset: Asset }) {
  const { change, spark } = asset
  const range = asset.snapshot
    ? asset.snapshot.high24h && asset.snapshot.low24h
      ? ((Number(asset.snapshot.high24h) - Number(asset.snapshot.low24h)) / asset.price) * 100
      : null
    : ((Math.max(...spark) - Math.min(...spark)) / asset.price) * 100
  const momentum = Math.abs(change) < 0.5 ? 'mixed' : change > 0 ? 'positive' : 'negative'
  return (
    <section className="card sec-brief">
      <div className="row">
        <h2>Market briefing</h2>
        <span>{asset.snapshot ? 'Calculated' : 'Rule-based'} · 24h</span>
      </div>
      <p>
        Momentum <strong>{asset.snapshot?.change24hPercent === null ? 'unknown' : momentum}</strong>
      </p>
      <p>
        Price range <strong>{range === null ? '—' : range.toFixed(1) + '%'}</strong>
      </p>
      <Source snapshot={asset.snapshot} />
      <div aria-hidden className="sec-brief-chart">
        <Sparkline data={spark} color="#31bcff" />
      </div>
    </section>
  )
}

function MessageHistory({
  threads,
  open,
  clear,
  close,
  pending,
  error,
}: {
  threads: Conversation[]
  open: (thread?: Conversation) => void
  clear: () => void
  close: () => void
  pending: boolean
  error: string
}) {
  const [confirm, setConfirm] = useState(false)
  return (
    <Sheet
      title={confirm ? 'Clear conversations?' : 'Conversation history'}
      locked={pending}
      onClose={close}
    >
      <div className="sec-panel">
        {confirm ? (
          <>
            <p>All your questions and responses will be deleted. This cannot be undone.</p>
            <button className="sec-danger" onClick={clear} disabled={pending}>
              {pending ? 'Clearing…' : 'Delete all chats'}
            </button>
            <button className="sec-button" onClick={() => setConfirm(false)} disabled={pending}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="primary" onClick={() => open()}>
              New conversation
            </button>
            {threads.length ? (
              <>
                <p>Up to 10 recent conversations and the latest 12 messages in each.</p>
                <div className="sec-actions card">
                  {threads.map((thread) => (
                    <Action
                      key={thread.id}
                      title={thread.title}
                      icon={MessageSquare}
                      hint={thread.symbol}
                      onClick={() => open(thread)}
                    />
                  ))}
                </div>
                <button className="sec-link" onClick={() => setConfirm(true)}>
                  <Trash2 size={17} /> Clear history
                </button>
              </>
            ) : (
              <p>Ask a question to start your first conversation.</p>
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

function Chat({ initial }: { initial: Workspace }) {
  const { symbol, assets, setSymbol } = useApp()
  const [workspace, setWorkspace] = useState(initial)
  const [consent, setConsent] = useState(false)
  const offerGemma = (workspace.gemmaRemaining ?? 0) > 0
  const [history, setHistory] = useState(false)
  const [thread, setThread] = useState<Conversation>()
  const [draft, setDraft] = useState('')
  const [explain, setExplain] = useState(false)
  const [prompt, setPrompt] = useState('')
  const send = useTask()
  const erase = useTask()
  const input = useRef<HTMLInputElement>(null)
  const latest = useRef<HTMLDivElement>(null)
  const retry = useRef<{ payload: string; id: string } | null>(null)
  const asset = assets.find((a) => a.symbol === symbol)
  const messages = thread?.messages ?? []
  const exhausted = workspace.remaining <= 0
  const inThread = !!thread || send.pending

  useEffect(() => {
    if (inThread) latest.current?.scrollIntoView({ block: 'nearest' })
  }, [inThread, send.pending, thread])

  function open(selected?: Conversation) {
    setHistory(false)
    setThread(selected)
    setDraft('')
    setExplain(false)
    send.clear()
    erase.clear()
    if (selected) setSymbol(selected.symbol)
  }

  function ask(text: string) {
    const question = text.trim()
    if (!question || send.pending || exhausted) return
    input.current?.blur()
    setPrompt(question)
    setDraft('')
    void send.run(async () => {
      const body = {
        question,
        symbol,
        conversationId: thread?.id,
        ...(offerGemma && consent && { useGemma: true }),
        ...(workspace.externalAvailable && explain ? { explain: true } : {}),
      }
      const payload = JSON.stringify(body)
      // If a reply was lost, retry the same request without spending the quota twice.
      if (retry.current?.payload !== payload) retry.current = { payload, id: requestId() }
      try {
        const next = await api<Workspace>('/api/ai', { ...body, requestId: retry.current.id })
        retry.current = null
        setWorkspace(next)
        setExplain(false)
        setThread(next.conversations.find((c) => c.id === thread?.id) ?? next.conversations[0])
      } catch (e) {
        setDraft(question)
        throw e
      }
    })
  }
  function clearHistory() {
    void erase.run(async () => {
      setWorkspace(await api<Workspace>('/api/ai', {}, 'DELETE'))
      retry.current = null
      open()
    })
  }

  return (
    <>
      <div className="sec-ai-tools">
        <label className="card sec-selector">
          <Coin symbol={symbol} instrumentId={asset?.snapshot?.instrumentId} size={28} />
          <strong>
            {symbol} / {nativeCurrency}
          </strong>
          <ChevronDown aria-hidden size={20} />
          <select
            aria-label="Analysis asset"
            value={symbol}
            disabled={send.pending}
            onChange={(event) => {
              open()
              setSymbol(event.target.value)
            }}
          >
            {!asset && <option value={symbol}>{symbol} · Unavailable</option>}
            {assets.map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.name} ({a.symbol})
              </option>
            ))}
          </select>
        </label>
        {inThread && (
          <button
            className="icon-btn card"
            aria-label="New conversation"
            disabled={send.pending}
            onClick={() => open()}
          >
            <Plus size={22} />
          </button>
        )}
        <button
          className="icon-btn card"
          aria-label="Conversation history"
          disabled={send.pending}
          onClick={() => setHistory(true)}
        >
          <History size={22} />
        </button>
      </div>
      {offerGemma && (
        <label className="row sec-option sec-gemma card">
          <span>
            <strong>Use Gemma 4</strong> · {workspace.gemmaRemaining} left today
            <span id="gemma-privacy">
              Cloudflare receives a topic, language and trend category only. Your question and account
              details stay here.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Use Gemma 4"
            aria-describedby="gemma-privacy"
            disabled={send.pending}
            checked={consent}
            onChange={(event) => {
              setConsent(event.target.checked)
              setExplain(false)
            }}
          />
        </label>
      )}
      {!inThread ? (
        <>
          {asset ? (
            <Briefing asset={asset} />
          ) : (
            <p className="legend">Market unavailable · Educational questions are still welcome.</p>
          )}
          <div className="card sec-actions">
            <Action
              disabled={exhausted}
              title="Chart explanation"
              icon={ChartNoAxesColumnIncreasing}
              hint="Understand the latest move"
              onClick={() => ask('Explain the trend in ' + symbol + '.')}
            />
            <Action
              disabled={exhausted}
              title="Risk assessment"
              icon={Shield}
              hint="Learn which risks to watch"
              onClick={() => ask('What risks should I understand for ' + symbol + '?')}
            />
            <Action
              disabled={exhausted}
              title="Portfolio summary"
              icon={Wallet}
              hint="Explore your simulated allocation"
              onClick={() => ask('Explain my portfolio allocation.')}
            />
          </div>
          <section className="card sec-suggest">
            <span className="sec-badge">
              <MessageCircleMore size={22} />
            </span>
            <div>
              <h2>What would you like to explore?</h2>
              <div className="sec-questions">
                <button disabled={exhausted} onClick={() => ask('Explain RSI for ' + symbol + '.')}>
                  Explain RSI
                </button>
                <button
                  disabled={exhausted}
                  onClick={() => ask('Explain volatility for ' + symbol + '.')}
                >
                  Volatility
                </button>
                {nativeTelegram && (
                  <button disabled={exhausted} onClick={() => ask('Compare BTC and ETH volatility.')}>
                    BTC vs ETH
                  </button>
                )}
              </div>
            </div>
          </section>
        </>
      ) : (
        <div role="log" aria-label="Conversation" className="sec-thread">
          {messages.map((message, i) => (
            <div
              key={message.createdAt + '-' + i}
              className={'card sec-message ' + message.role}
              ref={!send.pending && i === messages.length - 1 ? latest : undefined}
            >
              {message.role === 'user' ? (
                <p dir="auto">{message.text}</p>
              ) : (
                <>
                  <strong>
                    {message.source === 'calculated' || message.inference === 'generated'
                      ? 'AUVREN Intelligence · Calculated analytics'
                      : message.source === 'ai'
                        ? 'AI generated'
                        : 'Rule-based explanation'}
                  </strong>
                  <Suspense fallback={<p>{message.text}</p>}>
                    <Markdown
                      components={{ p: ({ children }) => <p dir="auto">{children}</p> }}
                      skipHtml
                      allowedElements={[
                        'p',
                        'strong',
                        'em',
                        'ul',
                        'ol',
                        'li',
                        'code',
                        'blockquote',
                        'br',
                      ]}
                      unwrapDisallowed
                    >
                      {message.text}
                    </Markdown>
                  </Suspense>
                  {message.insight && (
                    <section className="insight">
                      <small>
                        {message.insight.provider === 'ledger'
                          ? 'Paper ledger'
                          : 'Wallex · ' + message.insight.symbol}{' '}
                        · {message.insight.timeframe} ·{' '}
                        {message.insight.dataTimestamp
                          ? stamp(message.insight.dataTimestamp)
                          : 'Time unavailable'}
                      </small>
                      <dl>
                        {message.insight.metrics.map(({ label, value }, index) => (
                          <div key={index}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                          </div>
                        ))}
                      </dl>
                      {message.insight.limitations.map((limit, i) => (
                        <small key={i}>{limit}</small>
                      ))}
                    </section>
                  )}
                  {message.inference === 'generated' && message.explanation && (
                    <>
                      <strong>
                        AI-generated explanation ·{' '}
                        {message.model === 'gemma' ? 'Gemma 4' : 'Hugging Face'}
                      </strong>
                      <p dir="auto">{message.explanation}</p>
                    </>
                  )}
                  {message.inference && !['generated', 'disabled'].includes(message.inference) && (
                    <small>
                      External AI · {message.inference}. Calculated analytics are still available.
                    </small>
                  )}
                </>
              )}
            </div>
          ))}
          {send.pending && (
            <>
              <p className="card sec-message user" dir="auto">
                {prompt}
              </p>
              <div ref={latest} className="sec-pending" role="status">
                {consent
                  ? 'Calculating · Waiting for Gemma 4…'
                  : explain
                    ? 'Calculating · Waiting for the model queue…'
                    : 'Preparing your explanation…'}
              </div>
            </>
          )}
        </div>
      )}
      {send.error && (
        <p className="negative sec-chat-error" role="alert">
          {send.error}
        </p>
      )}
      {workspace.externalAvailable && (
        <label className="consent">
          <input
            type="checkbox"
            checked={explain}
            disabled={send.pending}
            onChange={(e) => {
              setExplain(e.target.checked)
              setConsent(false)
            }}
          />
          Add an AI explanation for this question. Only a topic and trend category go to Hugging Face.
        </label>
      )}
      <form
        className="card sec-compose"
        onSubmit={(e) => {
          e.preventDefault()
          ask(draft)
        }}
      >
        <input
          dir="auto"
          aria-label="Ask Auvren"
          placeholder="Ask Auvren…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          ref={input}
          maxLength={500}
          disabled={send.pending || exhausted}
          enterKeyHint="send"
        />
        <button
          className="icon-btn"
          type="submit"
          aria-label="Send question"
          disabled={!draft.trim() || send.pending || exhausted}
        >
          <Send size={23} />
        </button>
      </form>
      <div className="sec-ai-status">
        <p>{exhausted ? 'Daily limit reached. Come back tomorrow.' : workspace.status}</p>
        <p>
          {workspace.remaining}/{workspace.dailyLimit} questions left today
          {workspace.deepDive ? ' · Deep dive on' : ''}
        </p>
        <p>
          {nativeTelegram
            ? 'Educational analysis · Virtual positions · No news feed'
            : 'Simulated data for learning only.'}
        </p>
      </div>
      {history && (
        <MessageHistory
          threads={workspace.conversations}
          open={open}
          clear={clearHistory}
          close={() => {
            erase.clear()
            setHistory(false)
          }}
          pending={erase.pending}
          error={erase.error}
        />
      )}
    </>
  )
}

export function Intelligence() {
  const { data, error, reload } = useData<Workspace>('/api/ai')
  return (
    <>
      <Header
        title="Intelligence"
        icon={
          <span className="sec-orbit">
            <Sparkle aria-hidden size={34} />
          </span>
        }
      />
      {data ? <Chat initial={data} /> : <State error={error} retry={reload} />}
    </>
  )
}
