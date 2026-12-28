// The section (#standings, #rules) in the address the visitor arrived at.
//
// Next remembers the address a page was first opened at, hash included, as the
// address of that page. Opened at /#standings (a shared link, a reload, a phone
// reopening its tab), every later link to / would then land on Standings
// instead of the top of the page. So the hash is taken off before Next starts
// (instrumentation-client.ts) and put back once the page is in (ScrollToHash).
let arrival = ''

export function takeArrivalHash() {
  // Only the home page has sections. Other pages read their own hash.
  if (window.location.pathname !== '/' || !window.location.hash) return
  arrival = window.location.hash
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
}

// The visitor followed a link before the page was in: the section is history.
export function forgetArrivalHash() {
  arrival = ''
}

export function restoreArrivalHash() {
  if (!arrival) return
  if (window.location.pathname === '/' && !window.location.hash) {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + arrival)
  }
  arrival = ''
}
