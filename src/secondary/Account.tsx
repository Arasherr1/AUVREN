import { useState } from 'react'
import {
  BadgeCheck,
  Bell,
  CircleHelp,
  Globe,
  Gift,
  Layers,
  LogOut,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserRound,
} from 'lucide-react'
import type { Preferences, Notifications as Inbox, Notice } from '../../shared/core'
import type { Portfolio } from '../../shared/engine'
import { useApp, api, useData, money } from '../app'
import { Header, Sheet, Segments, State } from '../ui'
import { nativeTelegram } from '../telegram'
import { Action, dateLabel, useTask } from './common'

const accountActions = [
  { title: 'Profile', icon: UserRound },
  { title: 'Security & data', icon: ShieldCheck },
  { title: 'Language', icon: Globe },
  { title: 'App preferences', icon: SlidersHorizontal },
  { title: 'Help & support', icon: CircleHelp },
] as const

type AccountPanel = (typeof accountActions)[number]['title'] | 'Delete account' | 'Sign out'

function Settings({
  language,
  close,
  task,
}: {
  language: boolean
  close: () => void
  task: ReturnType<typeof useTask>
}) {
  const { me, refresh, toast } = useApp()
  const [prefs, setPrefs] = useState(me.preferences)
  const { run, pending, error } = task
  const choices: [Exclude<keyof Preferences, 'language'>, string][] = [
    ['tradeAlerts', 'Practice order alerts'],
    ['rewardAlerts', 'AUV and learning alerts'],
    ['haptics', 'Telegram haptics'],
  ]
  return (
    <form
      className="sec-panel"
      onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          await api<Preferences>('/api/preferences', prefs, 'PUT')
          refresh()
          close()
          toast('Preferences saved')
        })
      }}
    >
      {language ? (
        <>
          <p>Choose how dates and times appear in English.</p>
          {(['en-US', 'en-GB'] as const).map((locale) => (
            <label key={locale} className="row sec-option">
              English ({locale === 'en-GB' ? 'United Kingdom' : 'United States'})
              <input
                type="radio"
                name="locale"
                disabled={pending}
                checked={prefs.language === locale}
                onChange={() => setPrefs({ ...prefs, language: locale })}
              />
            </label>
          ))}
        </>
      ) : (
        <>
          <p>Choose which activities appear in Notifications. System updates stay on.</p>
          {choices.map(([key, label]) => (
            <label key={key} className="row sec-option">
              {label}
              <input
                type="checkbox"
                role="switch"
                disabled={pending}
                checked={prefs[key]}
                onChange={(e) => setPrefs({ ...prefs, [key]: e.target.checked })}
              />
            </label>
          ))}
        </>
      )}
      {error && (
        <p className="negative" role="alert">
          {error}
        </p>
      )}
      <button className="primary" type="submit" disabled={pending}>
        {pending ? 'Saving…' : 'Save preferences'}
      </button>
    </form>
  )
}

function AccountSheet({
  panel,
  close,
  switchPanel,
}: {
  panel: AccountPanel
  close: () => void
  switchPanel: (p: AccountPanel) => void
}) {
  const { me, logout, signedOut } = useApp()
  const task = useTask()
  const { pending, run, error } = task
  const demo = me.mode === 'demo'
  return (
    <Sheet title={panel} locked={pending} onClose={close}>
      {panel === 'Language' || panel === 'App preferences' ? (
        <Settings language={panel === 'Language'} close={close} task={task} />
      ) : (
        <div className="sec-panel">
          {panel === 'Profile' && (
            <>
              <dl>
                <div>
                  <dt>Display name</dt>
                  <dd>{me.name}</dd>
                </div>
                <div>
                  <dt>Account type</dt>
                  <dd>{demo ? 'Browser demo' : 'Telegram'}</dd>
                </div>
                {me.username && (
                  <div>
                    <dt>Username</dt>
                    <dd>@{me.username}</dd>
                  </div>
                )}
                {me.telegramId && (
                  <div>
                    <dt>Telegram ID</dt>
                    <dd>{me.telegramId}</dd>
                  </div>
                )}
                <div>
                  <dt>Joined</dt>
                  <dd>{dateLabel(me.createdAt)}</dd>
                </div>
              </dl>
              <p>
                {demo
                  ? 'This browser demo is cleared on sign-out or after your session expires. It is separate from your Telegram profile.'
                  : 'Your display name and username sync from Telegram when you sign in.'}
              </p>
            </>
          )}
          {panel === 'Security & data' && (
            <>
              <p>
                Your {demo ? 'browser' : 'Telegram'} session expires on{' '}
                {dateLabel(me.expiresAt, { dateStyle: 'medium', timeStyle: 'short' })}.
              </p>
              <h3>Privacy</h3>
              <p>
                {nativeTelegram
                  ? 'Telegram verifies each request. Your Telegram ID, settings, simulated trades, watchlist, credits and chats stay in the bot’s database. Your name comes from the current launch. Wallex receives market symbols only. Optional AI explanations can send a topic and trend category to Hugging Face or Cloudflare. Gemma also receives a language choice. No identity or question text is sent.'
                  : 'AUVREN stores your profile, settings, simulated trades, watchlist, rewards and conversations. When enabled, Workers AI receives simulated facts about your selected topic. Your message stays in the app.'}{' '}
                Keep sensitive information out of chats.
              </p>
              <p>
                Clear chats from Intelligence or delete your account to remove your activity.
                {nativeTelegram &&
                  ' A short-lived sign-in record prevents a deleted session from being reused.'}
              </p>
              <div className="sec-actions card">
                <Action icon={LogOut} title="Sign out" onClick={() => switchPanel('Sign out')} />
                <Action
                  icon={Trash2}
                  title="Delete account"
                  onClick={() => switchPanel('Delete account')}
                />
              </div>
            </>
          )}
          {panel === 'Help & support' && (
            <>
              <h3>How does practice trading work?</h3>
              <p>
                Choose an asset in Markets, then open Trade. Enter a simulated amount, check the price
                and fees, and confirm. Review positions and past trades in Portfolio.
              </p>
              <h3>Can I withdraw my balance?</h3>
              <p>
                {nativeTelegram
                  ? 'Wallex reference prices are for practice. Cash, fees and trades are simulated.'
                  : 'All prices and funds are simulated.'}{' '}
                AUV credits unlock learning tools here and have no cash value.
              </p>
              <h3>Did an order go through?</h3>
              <p>
                After a connection issue, check Portfolio history before trying again. If a quote
                expired, review a new price.
              </p>
            </>
          )}
          {panel === 'Delete account' && (
            <>
              <p>
                This permanently removes your practice portfolio, orders, AUV credits, chat history and
                personal settings. All sessions will end. This cannot be undone.
              </p>
              <button
                className="sec-danger"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    await api('/api/me', {}, 'DELETE')
                    signedOut()
                  })
                }
              >
                {pending ? 'Deleting…' : 'Permanently delete account'}
              </button>
              <button className="sec-button" disabled={pending} onClick={close}>
                Cancel
              </button>
            </>
          )}
          {panel === 'Sign out' && (
            <>
              <p>
                {demo
                  ? 'Signing out deletes this demo account, including your orders, credits and conversation history.'
                  : 'This ends your session. Reopen AUVREN in Telegram to sign back in.'}
              </p>
              <button className="primary" disabled={pending} onClick={() => run(logout)}>
                {pending ? 'Signing out…' : 'Confirm sign out'}
              </button>
              <button className="sec-button" disabled={pending} onClick={close}>
                Cancel
              </button>
            </>
          )}
          {error && (
            <p className="negative" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </Sheet>
  )
}

export function Account() {
  const { me, go } = useApp()
  const { data, error, reload } = useData<Portfolio>('/api/portfolio?range=1D')
  const [panel, setPanel] = useState<AccountPanel>()
  const demo = me.mode === 'demo'
  return (
    <>
      <Header title="Your account" mode="center" />
      <section className="sec-profile">
        <div aria-hidden className="avatar">
          {Array.from(me.name)[0]?.toUpperCase()}
        </div>
        <h2 dir="auto">{me.name}</h2>
        <p>{demo ? 'Practice environment' : me.username ? '@' + me.username : 'Telegram account'}</p>
      </section>
      {data ? (
        <button className="row card sec-balance" onClick={() => go('portfolio')}>
          <span>
            {data.valuation === 'partial' ? 'Partial valuation' : 'Practice account'}
            <strong>{money(data.value, 2, data.currency)}</strong>
          </span>
          <span>{nativeTelegram ? 'Paper trading' : 'For demo trading'}</span>
        </button>
      ) : (
        <State error={error} retry={reload} />
      )}
      <div className="sec-account-list">
        {accountActions.map((item) => (
          <div className="card" key={item.title}>
            <Action
              {...item}
              detail={item.title === 'Language' ? 'English' : undefined}
              onClick={() => setPanel(item.title)}
            />
          </div>
        ))}
      </div>
      {panel && (
        <AccountSheet
          key={panel}
          panel={panel}
          switchPanel={setPanel}
          close={() => setPanel(undefined)}
        />
      )}
    </>
  )
}

const kinds = { trade: 'Orders', auv: 'AUV', reward: 'AUV', system: 'System' }
const icons = { trade: Layers, auv: BadgeCheck, reward: Gift, system: Bell }

function NoticeCard({ notice, mark, pending }: { notice: Notice; mark: () => void; pending: boolean }) {
  const Icon = icons[notice.kind]
  const date = new Date(notice.createdAt)
  const today = date.toDateString() === new Date().toDateString()
  const content = (
    <>
      <span className="sec-badge">
        <Icon aria-hidden size={24} />
      </span>
      <span className="sec-label">
        <span className="row">
          <strong>{notice.title}</strong>
          <time dateTime={date.toISOString()}>
            {dateLabel(
              notice.createdAt,
              today ? { timeStyle: 'short' } : { day: 'numeric', month: 'short' },
            )}
          </time>
          {!notice.read && <span className="sec-dot" />}
        </span>
        <span>{notice.body}</span>
      </span>
    </>
  )
  return notice.read ? (
    <article className="card sec-notice">{content}</article>
  ) : (
    <button className="card sec-notice unread" disabled={pending} onClick={mark}>
      <span className="sr-only">Mark as read</span>
      {content}
    </button>
  )
}

export function Notifications() {
  const { refresh, toast } = useApp()
  const { data, error, reload } = useData<Inbox>('/api/notifications')
  const [updated, setUpdated] = useState<Inbox>()
  const [filter, setFilter] = useState('All')
  const task = useTask()
  const inbox = updated ?? data
  const mark = (id?: number) =>
    task.run(async () => {
      setUpdated(await api<Inbox>('/api/notifications/read', id === undefined ? {} : { id }))
      refresh()
      if (id === undefined) toast('All notifications read')
    })
  const items = inbox?.items.filter((n) => filter === 'All' || kinds[n.kind] === filter) ?? []
  const start = new Date().setHours(0, 0, 0, 0)
  return (
    <>
      <Header
        title="Notifications"
        mode="back"
        action={
          <button className="sec-link" disabled={task.pending || !inbox?.unread} onClick={() => mark()}>
            Mark all read
          </button>
        }
      />
      <Segments options={['All', 'Orders', 'AUV', 'System']} value={filter} onChange={setFilter} />
      {task.error && (
        <p className="negative" role="alert">
          {task.error}
        </p>
      )}
      {!inbox ? (
        <State error={error} retry={reload} />
      ) : !items.length ? (
        <State
          empty={
            filter === 'All' ? 'You have no notifications yet.' : 'No notifications in this category.'
          }
        />
      ) : (
        ['Today', 'Earlier'].map((group) => {
          const groupItems = items.filter((n) =>
            group === 'Today' ? n.createdAt >= start : n.createdAt < start,
          )
          return (
            groupItems.length > 0 && (
              <section key={group} className="sec-inbox">
                <h2>{group}</h2>
                {groupItems.map((n) => (
                  <NoticeCard key={n.id} notice={n} pending={task.pending} mark={() => mark(n.id)} />
                ))}
              </section>
            )
          )
        })
      )}
    </>
  )
}
