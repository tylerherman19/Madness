'use client'

import { useEffect, useMemo, useState } from 'react'
import type { SweatGame, SweatResponse } from '@/app/api/sweat/route'
import { formatClock } from '@/lib/deadline'
import { useViewerTimeZone } from '@/app/components/LocalTime'
import { nextPollMs } from '@/lib/livePolling'
import { fetchPollValue, pollWhileVisible } from '@/lib/visiblePolling'
import { SweatBoardSkeleton } from '@/app/components/PoolLoading'
import TeamLogo from '@/app/components/TeamLogo'
import type { TeamBrandDirectory } from '@/lib/teamBrand'
import s from '@/app/components/pp.module.css'

type Side = 'away' | 'home'

export interface MySweatPick {
  team: string
  // Set when the pick plays on the other Elite Eight day, off today's board.
  otherDay?: { day: string; result: 'won' | 'lost' | 'pending' }
}

const sweatUrl = (sandbox: boolean) => (sandbox ? '/api/sweat?sandbox=1' : '/api/sweat')
type Standing = 'safe' | 'lead' | 'trail' | 'wait' | 'out'

// Each count's color comes from the stylesheet (data-k); the label always
// says the same thing in words.
const YOU_LABEL: Record<Standing, string> = { safe: 'Won. Survive and Advance.', lead: 'Leading', trail: 'Trailing', wait: 'To play', out: 'Lost. You have been eliminated.' }
const SUM_LABEL: Record<Standing, string> = { safe: 'Won', lead: 'Leading', trail: 'Trailing', wait: 'To play', out: 'Lost' }
// Every pick must win, so an entry with two is only as good as its worst one.
const WORST_FIRST: Standing[] = ['out', 'trail', 'lead', 'wait', 'safe']
const STANDINGS: Standing[] = ['safe', 'lead', 'trail', 'wait', 'out']

function standingOf(game: SweatGame | undefined, side: Side): Standing {
  if (!game || game.state === 'pre') return 'wait'
  const mine = side === 'away' ? game.awayScore : game.homeScore
  const theirs = side === 'away' ? game.homeScore : game.awayScore
  // A tie is never safe: an unfinished tie is trailing, a final one eliminates.
  if (game.state === 'post') return mine > theirs ? 'safe' : 'out'
  return mine > theirs ? 'lead' : 'trail'
}

function clockOf(game: SweatGame, zone: string | null): string {
  if (game.state === 'post') return 'Final'
  // "12:42 - 2nd Half" breaks between its two parts when the column is narrow.
  if (game.state === 'in') return game.statusText.split(' - ').map((part) => (part.length <= 8 ? part.replace(/ /g, '\u00a0') : part)).join(' ')
  return game.statusText.toLowerCase().includes('tbd') ? 'TBD' : formatClock(game.kickoff, zone, false)
}

export default function SweatBoard({
  teamBrands: pageBrands,
  myPicks,
  sandbox = false,
  kicker,
}: {
  teamBrands: TeamBrandDirectory
  myPicks: MySweatPick[] | null
  // Test-mode browsers read a separate, never-cached address (see the route).
  sandbox?: boolean
  kicker: string
}) {
  const [data, setData] = useState<SweatResponse | null>(null)
  const [updated, setUpdated] = useState<Date | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [showOthers, setShowOthers] = useState(false)

  useEffect(() => pollWhileVisible({
    load: (signal) => fetchPollValue<SweatResponse>(sweatUrl(sandbox), signal),
    onValue: (body) => { setData(body); setUpdated(new Date()); setError(false) },
    onError: () => setError(true),
    delay: (body) => {
      const schedule = body.games.map((game) => ({
        state: game.state, kickoff: game.kickoff, timeTbd: game.statusText.toLowerCase().includes('tbd'),
      }))
      return nextPollMs(schedule, body.hasLiveGames)
    },
  }), [retry, sandbox])

  // The feed sends the brands for every game it shows; the page's own set
  // covers the first paint.
  const teamBrands = useMemo(() => ({ ...pageBrands, ...(data?.brands ?? {}) }), [pageBrands, data?.brands])
  const name = (team: string) => teamBrands[team]?.shortName ?? team
  const revealed = data?.allRevealed ?? false
  const viewerZone = useViewerTimeZone()
  const lockText = formatClock(data?.locksAt, viewerZone)
  const games = data?.games ?? []
  const gameOf = (team: string) => games.find((game) => game.homeTeam === team || game.awayTeam === team)
  const sideOf = (game: SweatGame, team: string): Side => (game.homeTeam === team ? 'home' : 'away')

  // Your own picks, which you can always see.
  const mine = (myPicks ?? []).map((pick) => {
    const game = pick.otherDay ? undefined : gameOf(pick.team)
    const standing: Standing = pick.otherDay
      ? pick.otherDay.result === 'won' ? 'safe' : pick.otherDay.result === 'lost' ? 'out' : 'wait'
      : standingOf(game, game ? sideOf(game, pick.team) : 'home')
    return { ...pick, game, standing }
  })
  const myStanding = WORST_FIRST.find((standing) => mine.some((pick) => pick.standing === standing)) ?? 'wait'
  const myGames = [...new Set(mine.flatMap((pick) => pick.game ?? []))]
  const only = mine.length === 1 ? mine[0] : null
  const scoreOf = (game: SweatGame, team: string) =>
    sideOf(game, team) === 'home' ? `${game.homeScore}–${game.awayScore}` : `${game.awayScore}–${game.homeScore}`
  const lineOf = ({ team, game, otherDay }: (typeof mine)[number]) =>
    otherDay
      ? otherDay.result === 'pending' ? `plays ${otherDay.day}` : `${otherDay.result} ${otherDay.day}`
      : game
        ? [`vs ${name(sideOf(game, team) === 'home' ? game.awayTeam : game.homeTeam)}`, clockOf(game, viewerZone), !only && game.state !== 'pre' ? scoreOf(game, team) : null, game.tv].filter(Boolean).join(', ')
        : null

  const summary = data?.summary
  const counts: Record<Standing, number> = {
    safe: summary?.safe ?? 0,
    lead: summary?.winning ?? 0,
    trail: summary?.losing ?? 0,
    wait: (summary?.notStarted ?? 0) + (summary?.hidden ?? 0),
    out: summary?.out ?? 0,
  }

  const atRisk = (game: SweatGame) =>
    game.awayScore < game.homeScore ? game.awayPlayers.length : game.homeScore < game.awayScore ? game.homePlayers.length : game.awayPlayers.length + game.homePlayers.length
  // One run of games, most urgent first. Each card carries its own clock,
  // tip time or "Final", so the groups need no headings and leave no gaps.
  const ordered = (list: SweatGame[]) => [
    ...list.filter((g) => g.state === 'in').sort((a, b) => atRisk(b) - atRisk(a)),
    ...list.filter((g) => g.state === 'pre').sort((a, b) => new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime()),
    ...list.filter((g) => g.state === 'post').sort((a, b) => new Date(a.kickoff).getTime() - new Date(b.kickoff).getTime()),
  ]
  // Games the pool has a stake in come first: every game with a pool pick
  // once picks are revealed, your own game before then. The rest of the
  // slate stays one tap away.
  const stakeGames = revealed
    ? games.filter((game) => game.awayPlayers.length + game.homePlayers.length > 0)
    : myGames
  const otherGames = games.filter((game) => !stakeGames.includes(game))
  const split = stakeGames.length > 0 && otherGames.length > 0

  const autoPlayers = (data?.players ?? []).filter((player) => player.auto)
  const autoTeams = [...new Set(autoPlayers.map((player) => player.team).filter(Boolean) as string[])]
  const missed = summary?.noPick ?? 0

  const renderGames = (list: SweatGame[]) => (
                  <div className={`${s.pickGrid} ${s.gameGrid}`}>
                  {ordered(list).map((game) => {
                    const sides = (['away', 'home'] as Side[]).map((side) => ({
                      side,
                      team: side === 'away' ? game.awayTeam : game.homeTeam,
                      players: side === 'away' ? game.awayPlayers : game.homePlayers,
                      standing: standingOf(game, side),
                      seed: side === 'away' ? game.awaySeed : game.homeSeed,
                      score: side === 'away' ? game.awayScore : game.homeScore,
                    }))
                    const total = sides.reduce((sum, side) => sum + side.players.length, 0)
                    const showNames = !!open[game.id]
                    return (
                      <article className={s.pickGame} key={game.id}>
                        <div className={s.pickMeta}>
                          <span className={s.metaPair}>{game.state === 'in' ? <span className={s.clockLive}>{clockOf(game, viewerZone)}</span> : <b>{clockOf(game, viewerZone)}</b>}{game.state !== 'post' && <span>{game.tv ?? ''}</span>}</span>
                          {revealed && total > 0 && (
                            <button type="button" className={s.linkButton} aria-expanded={showNames} onClick={() => setOpen({ ...open, [game.id]: !showNames })}>
                              {showNames ? 'Hide names' : 'Show names'}
                            </button>
                          )}
                        </div>
                        {sides.map((side) => {
                          const tone = side.standing === 'trail' || side.standing === 'out' ? s.red : side.standing === 'safe' || side.standing === 'lead' ? s.green : ''
                          return (
                            <div key={side.side}>
                              <div className={s.scoreLine} data-result={side.standing === 'out' ? 'lost' : side.standing === 'safe' ? 'won' : undefined}>
                                <span className={s.teamTag}>{side.seed ?? ''}</span>
                                <TeamLogo team={side.team} brands={teamBrands} size={26} />
                                <span className={s.teamName}>{name(side.team)}</span>
                                {revealed && side.players.length > 0 && <span className={`${s.scorePicks} ${tone}`}>{side.players.length} {side.players.length === 1 ? 'pick' : 'picks'}</span>}
                                <b className={s.scoreNum}>{game.state === 'pre' ? '' : side.score}</b>
                              </div>
                              {showNames && side.players.length > 0 && <p className={s.scoreNames}>{side.players.join(', ')}</p>}
                            </div>
                          )
                        })}
                      </article>
                    )
                  })}
                  </div>
              )

  return (
    <>
      <div className={s.sweatHead}>
        <div>
          <h1 className={s.title}>Sweat board</h1>
          {kicker && <p className={s.subtitle}>{kicker}</p>}
        </div>
        <div className={s.liveNote}>
          {updated && <>Updated {formatClock(updated, viewerZone)}</>}
        </div>
      </div>

      {error && (
        <p role="alert" className={s.notice}>
          {data ? 'Updates are unavailable. Showing the last scores received.' : 'Could not load the sweat board.'}{' '}
          <button type="button" className={s.linkButton} onClick={() => setRetry(retry + 1)}>Try again</button>
        </p>
      )}
      {!data && !error && <SweatBoardSkeleton />}

      {data && (
        <>
          <section className={s.youBar} aria-label="Your status">
            <div className={s.youMain}>
              {myPicks === null ? (
                <div>
                  <div className={s.cellLabel}>Pool</div>
                  <div className={s.youTeam}>{data.entriesToday} playing today</div>
                  <div className={s.youLine}>{revealed ? `Picks revealed at ${lockText}` : `Picks are hidden until ${lockText}`}</div>
                </div>
              ) : mine.length ? (
                <>
                  {only && <TeamLogo team={only.team} brands={teamBrands} size={48} />}
                  <div style={{ minWidth: 0 }}>
                    <div className={s.cellLabel}>{only ? 'Your pick' : 'Your picks'}</div>
                    <div className={s.youTeam}>{mine.map((pick) => name(pick.team)).join(', ')}</div>
                    <div className={s.youState} data-k={myStanding}>{YOU_LABEL[myStanding]}</div>
                    {mine.map((pick) => {
                      const line = lineOf(pick)
                      return line && <div className={s.youLine} key={pick.team}>{only ? line : `${name(pick.team)} ${line}`}</div>
                    })}
                  </div>
                  {only?.game && only.game.state !== 'pre' && <div className={s.youScore}>{scoreOf(only.game, only.team)}</div>}
                </>
              ) : (
                <div>
                  <div className={s.cellLabel}>You</div>
                  <div className={s.youTeam}>No pick</div>
                  <div className={s.youLine}>{revealed ? 'Missed the lock' : `Picks lock at ${lockText}`}</div>
                </div>
              )}
            </div>
          </section>

          <section className={s.poolSweat} aria-labelledby="pool-sweat">
            <div className={s.poolHead}>
              <h2 id="pool-sweat">Pool sweat</h2>
              {autoPlayers.length === 0 && missed > 0 && <span>{missed} {missed === 1 ? 'entry' : 'entries'} missed the lock</span>}
            </div>
              <ul className={s.sumGrid} aria-label="Everyone’s picks today">
                {STANDINGS.map((key) => (
                  <li key={key} data-k={key}>
                    <span className={s.sumNum}>{counts[key]}</span>
                    <span className={s.sumLabel}>{SUM_LABEL[key]}</span>
                  </li>
                ))}
              </ul>
          </section>

          {!revealed && myPicks !== null && <p className={s.sweatNote}>Everyone’s picks show at {lockText}.</p>}
          {autoPlayers.length > 0 && (
            <p className={s.sweatNote}>
              {autoPlayers.map((player) => player.name).join(', ')} missed the lock and got {autoTeams.map(name).join(', ')}.
            </p>
          )}
          {split ? (
            <>
              {renderGames(stakeGames)}
              <button type="button" className={s.showMore} aria-expanded={showOthers} onClick={() => setShowOthers(!showOthers)}>
                {showOthers ? 'Hide other games' : `Show ${otherGames.length} ${otherGames.length === 1 ? 'game' : 'games'} nobody picked`}
              </button>
              {showOthers && renderGames(otherGames)}
            </>
          ) : renderGames(games)}
          {games.length === 0 && <p className={s.empty}>Live scores and everyone’s picks show here on game days.</p>}
        </>
      )}
    </>
  )
}
