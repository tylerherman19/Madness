'use client'

import { useState } from 'react'
import type { ScheduleDay } from './page'
import { brandFor, type TeamBrandDirectory } from '@/lib/teamBrand'
import { formatClock, formatClockParts, formatGameClock } from '@/lib/deadline'
import { useViewerTimeZone } from '@/app/components/LocalTime'
import TeamLogo from '@/app/components/TeamLogo'
import { useLiveScores } from '@/app/components/useLiveScores'
import s from '@/app/components/pp.module.css'

export default function ScheduleBoard({ days, brands, tournament, sandbox = false }: { days: ScheduleDay[]; brands: TeamBrandDirectory; tournament: boolean; sandbox?: boolean }) {
  const [date, setDate] = useState(days.find((d) => d.games.length)?.date ?? days[0]?.date ?? '')
  const [query, setQuery] = useState('')
  const { data: live } = useLiveScores(sandbox)

  const day = days.find((d) => d.date === date)
  const name = (team: string) => brandFor(team, brands).shortName
  const games = (day?.games ?? []).filter((g) =>
    `${name(g.awayAbbr)} ${name(g.homeAbbr)} ${g.awayAbbr} ${g.homeAbbr}`.toLowerCase().includes(query.trim().toLowerCase())
  )
  // Days stay the pool's (Central) game days; only the clock times are local.
  const viewerZone = useViewerTimeZone()
  const zoneLabel = formatClockParts(games.find((g) => !g.timeTbd)?.kickoff, viewerZone)?.zone

  return (
    <>
      <h1 className={s.title}>Schedule</h1>

      <div className={s.toolbar}>
        <div className={`${s.tabs} ${s.dayTabs}`} role="tablist" aria-label="Day">
          {days.map((d) => {
            const noon = new Date(`${d.date}T12:00:00`)
            return (
              <button key={d.date} type="button" role="tab" aria-selected={date === d.date} onClick={() => { setDate(d.date); window.history.replaceState(null, '', `?day=${d.date}`) }}>
                {noon.toLocaleDateString('en-US', { weekday: 'short' })} {noon.getDate()}
              </button>
            )
          })}
        </div>
        <label className={s.search}>
          <span>Find a team</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a team" />
        </label>
      </div>

      <section style={{ marginTop: 24 }} aria-label={day?.label ?? 'Games'}>
        <div className={s.sectionHead}><h2>{day?.label ?? 'Games'}</h2>{zoneLabel && <span>Times are {zoneLabel}</span>}</div>
        <div className={`${s.pickGrid} ${s.gameGrid}`}>
        {games.map((game, index) => {
          const result = live?.games.find((g) => g.homeTeam === game.homeAbbr && g.awayTeam === game.awayAbbr && g.kickoff.slice(0, 10) === game.kickoff.slice(0, 10))
          const started = result && result.state !== 'pre'
          const scores = started && result.scoresKnown !== false
          return (
            <article className={`${s.pickGame} ${s.schedGame}`} key={`${game.awayAbbr}${game.homeAbbr}${index}`}>
              <div className={s.pickMeta}>
                {result?.state === 'in' ? <span className={s.clockLive}>{formatGameClock(result.statusText)}</span> : <b>{started ? 'Final' : game.timeTbd ? 'TBD' : formatClock(game.kickoff, viewerZone, false)}</b>}
                <span>{game.tv ?? ''}</span>
              </div>
              <div>
              {([[game.awayAbbr, game.awaySeed, result?.awayScore], [game.homeAbbr, game.homeSeed, result?.homeScore]] as const).map(([team, seed, score], i) => {
                const other = i === 0 ? result?.homeScore : result?.awayScore
                const outcome = result?.state === 'post' && scores && score != null && other != null ? (score > other ? 'won' : score < other ? 'lost' : undefined) : undefined
                return (
                  <div className={s.scoreLine} data-result={outcome} key={team}>
                    <span className={s.teamTag}>{tournament && seed ? seed : !tournament && seed && seed <= 25 ? seed : ''}</span>
                    <TeamLogo team={team} brands={brands} size={26} />
                    <span className={s.teamName}>{name(team)}</span>
                    {scores && <b className={s.scoreNum}>{score}</b>}
                  </div>
                )
              })}
              </div>
            </article>
          )
        })}
        </div>
        {games.length === 0 && <p className={s.empty}>{query ? 'No matching teams.' : 'No games scheduled this day.'}</p>}
      </section>
    </>
  )
}
