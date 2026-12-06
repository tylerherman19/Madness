const COLUMNS = ['full name', 'phone', 'email', 'venmo', 'paid']
const MAX_PLAYERS = 100
const MAX_CSV_LENGTH = 100_000

export class PlayerCsvError extends Error {}

export function parsePlayerCsv(csv: string): string[][] {
  if (csv.length > MAX_CSV_LENGTH) throw new PlayerCsvError('CSV is too large.')
  const input = csv.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  // An escaped quote is a pair of quotes inside a quoted field. Separators
  // and line breaks inside a quoted field belong to that field.
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))([,]|\r\n|[\r\n]|$)/y
  let cursor = 0
  while (cursor < input.length) {
    field.lastIndex = cursor
    const match = field.exec(input)
    if (!match || field.lastIndex === cursor) {
      throw new PlayerCsvError(`Invalid quoting on CSV record ${rows.length + 1}.`)
    }
    cursor = field.lastIndex
    const [, quoted, unquoted, separator] = match
    row.push((quoted === undefined ? unquoted : quoted.replaceAll('""', '"')).trim())
    if (separator === ',' && cursor < input.length) continue
    if (separator === ',') row.push('')
    if (row.some(Boolean)) rows.push(row)
    row = []
    if (rows.length > MAX_PLAYERS + 1) throw new PlayerCsvError(`Import up to ${MAX_PLAYERS} players at a time.`)
  }
  const [header, ...players] = rows
  if (header?.some(value => value.toLowerCase() === 'password')) {
    throw new PlayerCsvError('Remove the Password column. Imports generate one-time setup links.')
  }
  if (header?.length !== COLUMNS.length || COLUMNS.some((column, index) => header[index].toLowerCase() !== column)) {
    throw new PlayerCsvError('Use these headers in order: Full Name, Phone, Email, Venmo, Paid.')
  }
  if (!players.length) throw new PlayerCsvError('Add at least one player below the header.')
  return players
}
