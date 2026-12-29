import { capabilitiesFor, type PoolConfig } from '@/lib/competition'
import { isMarch2027, MARCH_2027_RULES } from '@/lib/march2027'
import { RevealDetails } from './Reveal'
import s from './pp.module.css'

// The house rules, phrased from the pool's stored configuration so they always
// match what the server enforces.
function rulesFor(pool: PoolConfig): { title: string; text: string }[] {
  if (isMarch2027(pool)) return MARCH_2027_RULES
  const tournament = capabilitiesFor(pool.competition_mode).showTournamentRounds
  const onePick =
    tournament && pool.pick_frequency === 'tournament-round'
      ? 'Each round has a set number of picks. Spend them across that round’s days.'
      : tournament
        ? 'Every pick day, each entry picks one team. In the Elite Eight, make two picks across the round.'
        : 'Every pick day, each entry picks one team.'
  const reuse =
    pool.team_reuse_rule === 'unlimited'
      ? 'You can use the same team more than once.'
      : pool.team_reuse_rule === 'once-per-round'
        ? 'Each team can be used once per round.'
        : 'Each team can be used once per entry.'
  const missed =
    pool.auto_pick_behavior === 'eliminate'
      ? 'Your entry is eliminated.'
      : pool.auto_pick_behavior === 'none'
        ? 'No pick is recorded for that day.'
        : pool.auto_pick_behavior === 'highest-seed' && tournament
          ? 'You are given the highest seed you have not used.'
          : 'You are given an unused team from the last game of the day. If none is left, your entry is out.'
  const endgame =
    pool.tiebreaker === 'seed-total'
      ? tournament
        ? 'The final surviving entry wins. If more than one survives, the highest total of seeds picked wins.'
        : 'The final surviving entry wins. If everyone left loses on the same day, they share the win.'
      : pool.tiebreaker === 'most-survived'
        ? 'The final surviving entry wins. If more than one survives, the entry that lasted longest wins.'
        : 'The final surviving entry wins. If everyone left loses on the same day, they share the win.'
  return [
    { title: 'Entry fee', text: '$25 per entry. Pay by Venmo to @griffinsell.' },
    { title: 'One pick a day', text: onePick },
    { title: 'Win or go home', text: 'If your team wins, you pick again on the next pick day. If it loses, your entry is out.' },
    { title: 'Change until lock', text: 'Change your pick as often as you like before the first tip. Everyone’s picks stay hidden until then.' },
    { title: 'No repeats', text: reuse },
    { title: 'Missed the lock', text: missed },
    { title: 'Last one standing', text: endgame },
  ]
}

// The whole game in a breath. The full rules sit behind "All rules".
function shortRules(pool: PoolConfig): string {
  const perRound = capabilitiesFor(pool.competition_mode).showTournamentRounds && pool.pick_frequency === 'tournament-round'
  const reuse = pool.team_reuse_rule === 'unlimited' ? '' : pool.team_reuse_rule === 'once-per-round' ? ', each team once a round' : ', each team only once'
  return `$25 to enter. Pick ${perRound ? 'your teams each round' : 'one team a day'}${reuse}. If your team loses, you’re out. The last one standing wins.`
}

// The pool rules, shown at the bottom of the Today page.
export default function RulesSection({ pool }: { pool: PoolConfig }) {
  const rules = rulesFor(pool)
  return (
    <section id="rules" className={s.rulesSection} aria-labelledby="rules-title">
      <div className={s.sectionHead}><h2 id="rules-title">Rules</h2></div>
      {pool.final_result?.winners?.length ? <p><strong>Winner{pool.final_result.winners.length === 1 ? '' : 's'}:</strong>{' '}
        {pool.final_result.winners.map(winner => winner.name + ' (' + winner.seed_total + ' seed points)').join(', ')}
        {pool.final_result.winners.length > 1 ? ', split pot' : ', full pot'}
      </p> : null}
      <p className={s.ruleShort}>{shortRules(pool)}</p>
      <RevealDetails className={s.ruleAll} summary="All rules">
      <ul className={s.ruleList}>
        {rules.map((rule) => (
          <li key={rule.title}>
            <div><h3>{rule.title}</h3><p>{rule.text}</p></div>
          </li>
        ))}
      </ul>
      </RevealDetails>
    </section>
  )
}
