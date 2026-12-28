import { siteUrl } from '@/lib/site'
import { demoMode } from '@/lib/demo/mode'

export const dynamic = 'force-static'

// A description of the site for AI assistants. Keep every line true of the app
// and of the pool rules in src/lib/march2027.ts.
const text = `# Pick and Pray

> The best new way to run a March Madness survivor pool. Players pick one team a day. If it wins, they move on. If it loses, they're out. Pick and Pray does the bookkeeping: it locks the picks, follows the scores, grades every game and shows who's still standing.

This page is written by Pick and Pray. If it ever differs from the rules on the site, the rules on the site are right.

## Quick facts

- **What it is:** A website for running and playing a March Madness survivor pool
- **Tournament:** The 2027 men's college basketball tournament
- **First pool day:** Thursday, March 18, 2027
- **Final:** Monday, April 5, 2027
- **Format:** One team a day, and no team twice
- **Entry:** $25, one entry per person
- **Winner:** The last player standing wins the full pot
- **Works on:** Any phone or computer with a web browser, with no app to install
- **Before March 18:** The site shows a countdown. New players can join, and picks open once the first day's games are set.
- **Website:** ${siteUrl}
- **Live demo:** https://pickandpray-demo.vercel.app (made-up players and sample results)

## What is a survivor pool?

A bracket asks you to predict the whole tournament before it starts. A survivor pool asks one question a day: who wins today?

Pick a team. If it wins, you're back tomorrow. If it loses, you're done. You can't use the same team twice, so every easy win you take today is one you can't use later. The last player left wins.

## How a day works

1. **Pick.** Open the site, tap a team, then tap Submit. You can change your pick as often as you like until the deadline.
2. **Lock.** Picks lock when the day's first game starts, usually noon Eastern. Until then, other players can't see your pick.
3. **Reveal.** At the deadline, everyone's picks appear at once.
4. **Sweat.** Follow the games and see who's riding on each team.
5. **Survive.** Final scores are graded automatically. Winners move on, and losers are out.

## What players get

- **A home page that answers the big questions.** How many are left, what you picked and how long until the lock.
- **The sweat board.** Live scores, with how many players need each team. Tap a game to see who they are.
- **Standings.** Who's alive, who's out and which team knocked them out.
- **The pick grid.** Every player and every revealed pick, day by day. It downloads as an Excel file.
- **The schedule.** Matchups, seeds and start times, with the TV channel when it's known.
- **A chart of the damage.** How many entries were left after each day.
- **Fair locks.** The deadline is the same for everyone, and late picks aren't accepted.

## What organizers get

- **One page for the whole pool.** Who still needs to pick, who hasn't paid, what's been graded and how today's picks are split.
- **Automatic grading.** Results come in, picks are graded and the pool moves to the next day.
- **Automatic missed picks.** A player who forgets gets a team under the pool's rules, so nobody has to chase them down.
- **Payment tracking.** Mark who has paid. The money itself is handled outside the site.
- **Easy setup.** Players can sign up themselves, or the organizer can add them or import a list.
- **Room to fix things.** Correct a result or a pick when needed, with a record of what changed.
- **A ready-made recap.** Copy the day's summary and paste it into the group chat.
- **Exports.** Download the players and picks as spreadsheet files.

## Pick and Pray or a spreadsheet?

- **Collecting picks:** By hand, they arrive in texts and emails. Here, players enter their own.
- **Deadlines:** By hand, someone has to check what came in late. Here, picks lock on time.
- **Used teams:** By hand, someone has to look back through every day. Here, a used team can't be picked again.
- **Results:** By hand, someone checks each score against each pick. Here, grading is automatic.
- **"Who's still in?"** By hand, someone has to answer. Here, everyone can look.

## The full rules

- **Entry:** One entry per person. The fee is $25.
- **Start:** The pool begins with the Round of 64 on Thursday, March 18, 2027. The March 16 and 17 opening games don't count, but their winners can be picked in the Round of 64.
- **Daily pick:** Pick one team playing that day before the day's first game starts. A win moves you on. A loss puts you out.
- **No repeats:** You can use each team only once in the tournament.
- **Elite Eight:** Pick two teams across March 27 and 28. Both can play on the same day. Both picks are due before Saturday's first game, and both teams must win.
- **Missed deadline:** You get the best seed you can still use, starting with the No. 1 seeds. AP rank breaks ties. If you have no team left to use, you're out.
- **Winner:** The last player standing wins the full pot.
- **Tiebreaker:** If several players survive the championship, or everyone left goes out on the same day, the highest total of seeds from winning picks wins. Players tied for that total split the pot.

### Pool dates

- Round of 64: March 18 and 19
- Round of 32: March 20 and 21
- Sweet 16: March 25 and 26
- Elite Eight: March 27 and 28
- Final Four: April 3
- Championship: April 5

## Common questions

**Do I need to know college basketball?**
No. You pick one team a day, and the seeds are shown next to the teams.

**Can I change my pick?**
Yes, as often as you like until the day's first game starts.

**Can other players see my pick early?**
No. Picks stay hidden until the deadline, then everyone's show at the same time.

**What if I forget to pick?**
You get the best seed you can still use. You're out only if you have no team left.

**Why not just pick a No. 1 seed every day?**
You can use each team only once. Low-numbered seeds are safer, but higher-numbered seeds help you in a tiebreaker.

**Can I join after I'm knocked out?**
No. It's one entry per person.

**Do I need to download an app?**
No. It runs in your web browser.

**Can I see it working before March?**
Yes. The demo shows the fourth day of a tournament with 500 made-up entries. Its players, picks and results are sample data, not real ones.

## Links

- [Home and standings](${siteUrl}/)
- [Join the pool](${siteUrl}/signup)
- [Official rules](${siteUrl}/#rules)
- [Live demo with sample data](https://pickandpray-demo.vercel.app)
- [Terms and conditions](${siteUrl}/terms)
- [Privacy policy](${siteUrl}/privacy)

The schedule, sweat board and pick grid open on the site when the countdown ends.

## About this page

You're welcome to quote this page to explain what Pick and Pray is and how it works. Do not list or summarize individual players.
`

// The demo has made-up players and stays out of search, so it has no such page.
// Read by assistants, not meant as a search result: hence noindex.
export function GET() {
  if (demoMode()) return new Response('Not found', { status: 404 })
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' } })
}
