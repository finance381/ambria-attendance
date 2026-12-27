import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'

// Some employees format their DAR with WhatsApp "stylized text" generator
// apps (small-caps look). Those aren't real letters — "ᴅᴀʀ" is Unicode
// U+1D05/U+1D00/U+0280, not ASCII d/a/r — so .toLowerCase().includes('dar')
// and the month-name regex both silently fail on them, dropping the whole
// message with no error (found via Ravi Attri's 2026-11-21 DAR going missing
// despite being sent on time, correctly dated, from the right number).
const STYLIZED_SMALL_CAPS: Record<string, string> = {
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e',
  'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j',
  'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o',
  'ᴘ': 'p', 'ꞯ': 'q', 'ʀ': 'r', 'ʁ': 'r', 'ꜱ': 's',
  'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y',
  'ᴢ': 'z',
  // Alternate glyphs some generators use instead of the above for f/q
  'ғ': 'f', 'ǫ': 'q',
}
const STYLIZED_CHARS_REGEX = /[ɢɴʀʁʙʜʟʏᴀᴄᴅᴇᴊᴋᴍᴏᴘᴛᴜᴠ-ᴢɪꜰꜱꞯғǫ]/g

function normalizeStylizedText(text: string): string {
  // NFKC first folds most other stylized fonts (mathematical bold/italic,
  // fullwidth, superscript) back to plain ASCII — Unicode gives those a
  // compatibility decomposition. It does NOT cover the small-caps glyphs
  // above (Unicode treats those as distinct phonetic symbols, not a font
  // variant), which is why the manual table below still runs afterward.
  return text.normalize('NFKC').replace(STYLIZED_CHARS_REGEX, ch => STYLIZED_SMALL_CAPS[ch] || ch)
}

const MONTH_MAP: Record<string, number> = {
  // Standard abbreviations
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  // Full names
  january: 1, february: 2, march: 3, april: 4, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  // Known employee typos
  jyne: 6,    // Ompal
  jue: 6,     // autocorrect miss
  // Common truncations
  janu: 1, febr: 2, marc: 3, apri: 4,
  sept: 9, octo: 10, nove: 11, dece: 12,
}

// Build month regex from all keys (longest first to avoid partial matches)
const MONTH_NAMES = Object.keys(MONTH_MAP).sort((a, b) => b.length - a.length).join('|')

function parseDate(text: string, msgTimestamp: string): string {
  // Get IST "today" from message timestamp
  const msgDate = new Date(parseInt(msgTimestamp) * 1000)
  const istOffset = 5.5 * 60 * 60 * 1000
  const istNow = new Date(msgDate.getTime() + istOffset)
  const fallback = istNow.toISOString().slice(0, 10)
  const currentYear = istNow.getFullYear()
  const fallbackMs = new Date(fallback + 'T00:00:00Z').getTime()

  // Only check first 5 lines for date
  const header = text.split('\n').slice(0, 5).join('\n')

  // Aggressive cleanup:
  // 1. Strip WhatsApp bold/italic markers (* and _)
  // 2. Replace en-dash (–), em-dash (—), and other unicode dashes with space
  // 3. Replace zero-width spaces, non-breaking spaces, and other invisible chars with space
  // 4. Collapse multiple spaces
  const clean = header
    .replace(/\*/g, '')
    .replace(/_/g, '')
    .replace(/[\u2013\u2014\u2015\u2012\u2010]/g, ' ')
    .replace(/[\u200B\u200C\u200D\uFEFF\u00A0]/g, ' ')
    .replace(/\s+/g, ' ')

  // Helper: validate parsed date is within ±2 days of message date
  function validateDate(parsed: string): string {
    const parsedMs = new Date(parsed + 'T00:00:00Z').getTime()
    if (Math.abs(parsedMs - fallbackMs) > 2 * 86400000) return fallback
    return parsed
  }

  // Helper: format date string
  function fmt(y: number, m: number, d: number): string {
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }

  // ── Pattern 1: DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (numeric separators) ──
  const numMatch = clean.match(/(\d{1,2})\s*[\/\-\.]\s*(\d{1,2})\s*[\/\-\.]\s*(\d{2,4})/)
  if (numMatch) {
    const d = parseInt(numMatch[1])
    const m = parseInt(numMatch[2])
    let y = parseInt(numMatch[3])
    if (y < 100) y += 2000
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      return validateDate(fmt(y, m, d))
    }
  }

  // ── Pattern 1b: DD MM YYYY (spaces as separators, all numeric) ──
  const spaceNumMatch = clean.match(/\b(\d{1,2})\s+(\d{1,2})\s+(\d{4})\b/)
  if (spaceNumMatch) {
    const d = parseInt(spaceNumMatch[1])
    const m = parseInt(spaceNumMatch[2])
    const y = parseInt(spaceNumMatch[3])
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      return validateDate(fmt(y, m, d))
    }
  }

  // ── Pattern 2: YYYY-MM-DD / YYYY/MM/DD (ISO format) ──
  const isoMatch = clean.match(/(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/)
  if (isoMatch) {
    const y = parseInt(isoMatch[1])
    const m = parseInt(isoMatch[2])
    const d = parseInt(isoMatch[3])
    if (y >= 2020 && y <= 2030 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return validateDate(fmt(y, m, d))
    }
  }

  // ── Pattern 3: DD[ordinal][sep]Month[sep][Year] (text month, DD first) ──
  // Handles: 9th june 2026, 9 th june 2026, 5.june.2026, 10june2026, 10-Jun-2026,
  //          10 Jun'26, DAR –9 th june 2026 (after en-dash → space cleanup)
  const textMonthRegex = new RegExp(
    '(\\d{1,2})' +
    '\\s*(?:st|nd|rd|th)?' +
    '[\\s.,\\-/]*' +
    '(' + MONTH_NAMES + ')' +
    '[\\s.,\\-/]*' +
    "(?:'?(\\d{2,4}))?",
    'i'
  )
  const textMatch = clean.match(textMonthRegex)
  if (textMatch) {
    const d = parseInt(textMatch[1])
    const m = MONTH_MAP[textMatch[2].toLowerCase()]
    let y = textMatch[3] ? parseInt(textMatch[3]) : currentYear
    if (y < 100) y += 2000
    if (d >= 1 && d <= 31 && m) {
      return validateDate(fmt(y, m, d))
    }
  }

  // ── Pattern 4: Month DD[,] [YYYY] (American: June 10, 2026 / June 10) ──
  const amRegex = new RegExp(
    '(' + MONTH_NAMES + ')' +
    '[\\s.,\\-/]+' +
    '(\\d{1,2})' +
    '(?:st|nd|rd|th)?' +
    '[\\s,]*' +
    "(?:'?(\\d{2,4}))?",
    'i'
  )
  const amMatch = clean.match(amRegex)
  if (amMatch) {
    const m = MONTH_MAP[amMatch[1].toLowerCase()]
    const d = parseInt(amMatch[2])
    let y = amMatch[3] ? parseInt(amMatch[3]) : currentYear
    if (y < 100) y += 2000
    if (d >= 1 && d <= 31 && m) {
      return validateDate(fmt(y, m, d))
    }
  }

  return fallback
}

async function withRetry<T>(fn: () => PromiseLike<{ data: T | null, error: any }>, attempts = 3, delayMs = 800): Promise<{ data: T | null, error: any }> {
  let result: { data: T | null, error: any } = { data: null, error: null }
  for (let i = 0; i < attempts; i++) {
    result = await fn()
    if (!result.error) return result
    if (i < attempts - 1) await new Promise(r => setTimeout(r, delayMs))
  }
  return result
}

function isDARMessage(text: string): boolean {
  if (!text || text.length < 20) return false
  const lower = text.toLowerCase()
  const hasDar = lower.includes('dar') || lower.includes('punch in') || lower.includes('punch out') ||
    lower.includes("today's output") || lower.includes('activities performed')
  const isNonDar = lower.startsWith('poa') || lower.includes('this message was deleted') ||
    lower.includes('<media omitted>')
  return hasDar && !isNonDar
}

serve(async (req) => {
  const authHeader = req.headers.get('Authorization')
  const authKey = Deno.env.get('SRK_AUTH') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  if (authHeader !== `Bearer ${authKey}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const WHAPI_TOKEN = Deno.env.get('WHAPI_API_TOKEN')!

  // Optional overrides for manual/backfill runs:
  // { "date": "YYYY-MM-DD", "dryRun": true, "testRecipient": "91XXXXXXXXXX" }
  let body: { date?: string; dryRun?: boolean; testRecipient?: string; skipRouted?: boolean } = {}
  try {
    body = await req.json()
  } catch {
    body = {}
  }
  const dryRun = body.dryRun === true
  if (dryRun) console.log('DRY RUN: WhatsApp sends will be skipped')
  const testRecipient = typeof body.testRecipient === 'string' && body.testRecipient.trim() ? body.testRecipient.trim() : null
  if (testRecipient) console.log(`TEST RECIPIENT: all sends redirected to ${testRecipient}`)
  const skipRouted = body.skipRouted === true
  if (skipRouted) console.log('SKIP ROUTED: not re-sending department-routed slices')

  // Report on yesterday (IST), unless overridden
  const now = new Date()
  const istOffset = 5.5 * 60 * 60 * 1000
  const istNow = new Date(now.getTime() + istOffset)
  const dateOverride = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined
  const reportDate = dateOverride || new Date(istNow.getTime() - 1 * 86400000).toISOString().slice(0, 10)
  if (dateOverride) console.log(`DATE OVERRIDE: reportDate=${reportDate}`)

  // Load groups (with routing info for per-dept report destinations)
  const { data: groups, error: groupsError } = await withRetry(() => supabase
    .from('dar_groups')
    .select('whatsapp_group_id, group_name, department, receive_dept_report')
    .eq('active', true))
  console.log(`Loaded ${groups?.length ?? 0} groups`, groupsError ? `ERROR: ${groupsError.message}` : '')

  // Critical dependency — if this still failed after retries, bail out rather than
  // send a false "everyone missing" report to the whole team.
  if (groupsError || !groups) {
    console.error(`CRITICAL: dar_groups failed to load after retries — aborting run. Error: ${groupsError?.message}`)
    try {
      const alertRow = await supabase.from('app_config').select('value').eq('key', 'dar_report_recipients').single()
      let alertRecipients: string[] = []
      const raw = alertRow.data?.value
      if (Array.isArray(raw)) alertRecipients = raw
      else if (typeof raw === 'string') alertRecipients = JSON.parse(raw.replace(/^"|"$/g, ''))
      for (const phone of alertRecipients) {
        await fetch('https://gate.whapi.cloud/messages/text', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${WHAPI_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: phone.includes('@') ? phone : phone + '@s.whatsapp.net',
            body: `⚠️ DAR report for ${reportDate} FAILED to run — dar_groups did not load (${groupsError?.message || 'unknown error'}). No report was sent. Check function logs.`
          })
        })
      }
    } catch (alertErr) {
      console.error('Failed to send failure alert:', alertErr)
    }
    try {
      await supabase.from('dar_run_log').insert({
        report_date: reportDate,
        error: `dar_groups failed to load: ${groupsError?.message || 'unknown error'}`
      })
    } catch (logErr) {
      console.error('Failed to write dar_run_log:', logErr)
    }
    return new Response(
      JSON.stringify({ error: 'dar_groups failed to load', detail: groupsError?.message, date: reportDate }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }

  // Load phone map (supports multiple phones per emp_code for alt numbers)
  const { data: phoneMap, error: phoneMapError } = await withRetry(() => supabase
    .from('dar_phone_map')
    .select('phone, emp_code, name'))
  console.log(`Loaded ${phoneMap?.length ?? 0} phone map rows`, phoneMapError ? `ERROR: ${phoneMapError.message}` : '')

  const phoneLookup: Record<string, { emp_code: string, name: string }> = {}
  for (const p of (phoneMap || [])) {
    const normalized = p.phone.replace(/^\+/, '')
    phoneLookup[normalized] = { emp_code: p.emp_code, name: p.name }
    if (normalized.length > 10) {
      phoneLookup[normalized.slice(-10)] = { emp_code: p.emp_code, name: p.name }
    }
  }

  // Load all active employees who must submit DARs, with department
  const { data: allEmps, error: allEmpsError } = await withRetry(() => supabase
    .from('employees')
    .select('id, emp_code, name, departments(name)')
    .eq('active', true)
    .eq('dar_required', true))
  console.log(`Loaded ${allEmps?.length ?? 0} active DAR-required employees`, allEmpsError ? `ERROR: ${allEmpsError.message}` : '')

  // Exclude employees who are absent: zero punches OR total hours below the
  // admin-configured absent threshold (same rule the rest of the app uses
  // for Present/Half Day/Absent — this used to hardcode 4h here regardless
  // of what was actually configured, incorrectly excluding half-day workers
  // who cleared the real threshold but not this hardcoded one).
  const { data: absentConfig } = await withRetry(() => supabase
    .from('app_config')
    .select('value')
    .eq('key', 'absent_threshold_hours')
    .maybeSingle())
  const absentThresholdHours = absentConfig?.value ? parseFloat(String(absentConfig.value).replace(/"/g, '')) : 0.5
  console.log(`Absent threshold: ${absentThresholdHours}h`)

  const { data: punchData, error: punchDataError } = await withRetry(() => supabase
    .from('punches')
    .select('employee_id, punch_type, punched_at')
    .eq('attendance_date', reportDate))
  console.log(`Loaded ${punchData?.length ?? 0} punches for ${reportDate}`, punchDataError ? `ERROR: ${punchDataError.message}` : '')

  // Calculate hours worked per employee
  const empPunches: Record<string, { ins: number[], outs: number[] }> = {}
  for (const p of (punchData || [])) {
    if (!empPunches[p.employee_id]) empPunches[p.employee_id] = { ins: [], outs: [] }
    const ts = new Date(p.punched_at).getTime()
    if (p.punch_type.toUpperCase() === 'IN') empPunches[p.employee_id].ins.push(ts)
    else empPunches[p.employee_id].outs.push(ts)
  }

  const presentIds = new Set<string>()
  for (const [empId, punches] of Object.entries(empPunches)) {
    const ins = punches.ins.sort((a, b) => a - b)
    const outs = punches.outs.sort((a, b) => a - b)

    // If employee has any IN punch, they showed up — check hours only if they also have OUTs
    if (ins.length > 0 && outs.length === 0) {
      presentIds.add(empId)
      continue
    }

    let totalMs = 0
    for (let i = 0; i < ins.length; i++) {
      const outTime = outs.find(o => o > ins[i])
      if (outTime) totalMs += outTime - ins[i]
    }
    const totalHours = totalMs / (1000 * 60 * 60)
    if (totalHours >= absentThresholdHours || (ins.length > outs.length)) presentIds.add(empId)
  }

  // Safety: if punch query returned nothing but we have many employees, skip absent filter
  const punchQueryFailed = (punchData === null || punchData.length === 0) && (allEmps || []).length > 10
  if (punchQueryFailed) console.log('WARN: punch query returned no data — skipping absent filter')
  const absentEmps = punchQueryFailed ? [] : (allEmps || []).filter(e => !presentIds.has(e.id))
  const activeEmps = punchQueryFailed ? (allEmps || []) : (allEmps || []).filter(e => presentIds.has(e.id))
  const allEmpCodes = new Set(activeEmps.map(e => e.emp_code))

  // Fetch messages from each group (last 72h window)
  const cutoffEpoch = Math.floor((now.getTime() - 72 * 60 * 60 * 1000) / 1000)

  const submittedByDate: Record<string, Map<string, number>> = {}
  submittedByDate[reportDate] = new Map()

  let unknownPhones: string[] = []
  let fetchFailures: string[] = []
  let lidMisses: string[] = []

  // WhatsApp's @lid ("linked ID") senders: Whapi auto-replaces @lid with the
  // real phone number in the message payload once it has resolved the link,
  // but that resolution isn't instant or guaranteed (per Whapi's own docs).
  // Before this fallback existed, an unresolved @lid with no participant
  // field was silently dropped (console.log only) — invisible in dar_run_log
  // and indistinguishable from a genuinely missing DAR, which is exactly
  // what caused the mass false "missing" report on 2026-12-25 (39/45 marked
  // missing while fetch_failures/unknown_phones were both empty — the
  // senders were never counted at all, good or bad). Resolving explicitly
  // via Whapi's lookup endpoint instead of giving up closes that gap.
  const lidCache = new Map<string, string | null>()
  async function resolveLid(rawLid: string): Promise<string | null> {
    if (lidCache.has(rawLid)) return lidCache.get(rawLid)!
    try {
      const resp = await fetch(`https://gate.whapi.cloud/contacts/ids/${encodeURIComponent(rawLid)}`, {
        headers: { 'Authorization': `Bearer ${WHAPI_TOKEN}`, 'Accept': 'application/json' }
      })
      if (!resp.ok) {
        lidCache.set(rawLid, null)
        return null
      }
      const data = await resp.json()
      const id = typeof data?.id === 'string' ? data.id : null
      const phone = id ? id.replace(/@.*$/, '').replace(/^\+/, '') : null
      lidCache.set(rawLid, phone)
      return phone
    } catch (err) {
      console.error(`LID resolve failed for ${rawLid}:`, err)
      lidCache.set(rawLid, null)
      return null
    }
  }

  // Fetch all groups concurrently instead of one-at-a-time — sequential fetches
  // across 7+ groups (each with its own network round-trip and pagination delay)
  // previously accumulated enough wall-clock time to hit Supabase's edge function
  // execution limit (WORKER_RESOURCE_LIMIT / HTTP 546), killing the whole run
  // before it could persist anything or send the report.
  async function processGroup(group: any) {
    try {
      // Paginate: fetch up to 1500 msgs (3 pages of 500) to cover high-volume groups
      let messages: any[] = []
      let nextPageToken: string | undefined = undefined
      for (let page = 0; page < 3; page++) {
        let url = `https://gate.whapi.cloud/messages/list/${group.whatsapp_group_id}?count=500`
        if (nextPageToken) url += `&page_token=${nextPageToken}`
        const resp = await fetch(url, { headers: { 'Authorization': `Bearer ${WHAPI_TOKEN}` } })
        if (!resp.ok) {
          console.error(`Whapi ${group.group_name}: HTTP ${resp.status} ${resp.statusText}`)
          fetchFailures.push(`${group.group_name} (HTTP ${resp.status}, page ${page})`)
          break
        }
        const data = await resp.json()
        const batch = data.messages || []
        messages.push(...batch)
        // Stop if less than 500 returned (no more pages) or all msgs are past cutoff
        if (batch.length < 500 || !data.next_page_token) break
        const lastTs = parseInt(batch[batch.length - 1]?.timestamp || '0')
        if (lastTs < cutoffEpoch) break
        nextPageToken = data.next_page_token
        await new Promise(r => setTimeout(r, 500))
      }
      console.log(`${group.group_name}: ${messages.length} msgs fetched`)

      for (const msg of messages) {
        if (msg.timestamp && parseInt(msg.timestamp) < cutoffEpoch) continue

        const text = normalizeStylizedText(msg.text?.body || msg.text || '')
        if (!isDARMessage(text)) continue

        // Extract sender phone (strip any @suffix: @s.whatsapp.net, @lid, etc.)
        const rawFrom = msg.from || ''
        const isLid = rawFrom.includes('@lid')
        let from = rawFrom.replace(/@.*$/, '').replace(/^\+/, '')
        if (!from) continue

        // LIDs are not phone numbers — try participant field as fallback,
        // then fall back to Whapi's explicit LID→phone lookup
        if (isLid) {
          const participant = (msg.participant || '').replace(/@.*$/, '').replace(/^\+/, '')
          from = participant || ''
          if (!from) {
            from = (await resolveLid(rawFrom)) || ''
          }
          if (!from) {
            console.log(`LID miss: ${rawFrom} text="${text.slice(0, 50)}"`)
            if (!lidMisses.includes(rawFrom)) lidMisses.push(rawFrom)
            continue
          }
        }

        // Normalize: ensure 91 prefix
        if (from.length === 10) from = '91' + from

        const employee = phoneLookup[from] || phoneLookup[from.slice(-10)]
        if (!employee) {
          if (!unknownPhones.includes(from)) unknownPhones.push(from)
          continue
        }

        const darDate = parseDate(text, msg.timestamp || String(Math.floor(now.getTime() / 1000)))

        if (!submittedByDate[darDate]) submittedByDate[darDate] = new Map()
        const msgTs = parseInt(msg.timestamp || '0')
        const prev = submittedByDate[darDate].get(employee.emp_code)
        // Two genuinely different messages (hours apart, not a retry/edit)
        // resolving to the same darDate is the signature of someone's DAR
        // getting mis-dated — e.g. copy-pasting yesterday's header — which
        // silently erases whichever day loses this in-memory collision
        // before a row is ever written. Surfacing it here (not at the DB
        // upsert) is the only place this is visible at all.
        if (prev !== undefined && msgTs > 0 && Math.abs(msgTs - prev) > 6 * 3600) {
          console.log(`MULTI_DAR_SAME_DATE: ${employee.emp_code} darDate=${darDate} timestamps=${prev},${msgTs} header="${text.split('\n')[0].slice(0, 60)}"`)
        }
        // Ignore malformed/duplicate entries with a missing or zero timestamp —
        // otherwise one bad entry permanently poisons the recorded send time to 0,
        // which downstream gets treated as "unknown" and miscounted as late.
        if (msgTs > 0 && (prev === undefined || msgTs < prev)) {
          submittedByDate[darDate].set(employee.emp_code, msgTs)
        }
      }
    } catch (err) {
      console.error(`Failed to fetch ${group.group_name}:`, err)
      console.error(`FETCH_FAIL: ${group.group_name}`)
      fetchFailures.push(group.group_name)
    }
  }

  await Promise.all((groups || []).map(processGroup))

  // Persist all matched DARs into daily_reports
  let attemptedCount = 0
  const { count: beforeCount } = await supabase
    .from('daily_reports')
    .select('*', { count: 'exact', head: true })
  for (const [darDate, empMap] of Object.entries(submittedByDate)) {
    const rows = [...empMap.entries()].map(([code, ts]) => ({
      emp_code: code,
      report_date: darDate,
      tasks: 'WhatsApp DAR (auto-logged)',
      submitted_at: new Date().toISOString(),
      message_sent_at: ts > 0 ? new Date(ts * 1000).toISOString() : null
    }))
    if (rows.length > 0) {
      const { error } = await supabase
        .from('daily_reports')
        .upsert(rows, { onConflict: 'emp_code,report_date', ignoreDuplicates: true })
      if (!error) attemptedCount += rows.length
      else console.error(`daily_reports upsert error for ${darDate}:`, error.message)
    }
  }
  const { count: afterCount } = await supabase
    .from('daily_reports')
    .select('*', { count: 'exact', head: true })
  const actualInserted = (afterCount || 0) - (beforeCount || 0)
  console.log(`Persisted ${actualInserted} new DAR records (${attemptedCount} attempted)`)

  for (const [d, codes] of Object.entries(submittedByDate)) {
    console.log(`submittedByDate[${d}]: ${codes.size} employees`)
  }

  // Build report. "Submitted" must include DARs that never came through
  // WhatsApp at all — the in-app DAR writer (DARWriter.jsx) inserts straight
  // into daily_reports — otherwise anyone using that screen instead of
  // WhatsApp gets reported "missing" every single day regardless of what
  // they actually submitted.
  const { data: existingReports, error: existingReportsError } = await withRetry(() => supabase
    .from('daily_reports')
    .select('emp_code')
    .eq('report_date', reportDate))
  console.log(`Loaded ${existingReports?.length ?? 0} existing daily_reports rows for ${reportDate}`, existingReportsError ? `ERROR: ${existingReportsError.message}` : '')

  const todaySubmitted = submittedByDate[reportDate] || new Map()
  for (const row of (existingReports || [])) {
    if (!todaySubmitted.has(row.emp_code)) todaySubmitted.set(row.emp_code, 0)
  }
  const todaySubmittedActive = new Set([...todaySubmitted.keys()].filter(c => allEmpCodes.has(c)))
  const todayMissing = [...allEmpCodes].filter(c => !todaySubmitted.has(c))

  // Durable record of this run — console.log output disappears, and
  // net._http_response (pg_net's own response log) only retains a few
  // hours, so without this table any incident older than that is
  // permanently unrecoverable (see the Nov 22-29 and Dec 18-19 incidents).
  try {
    await supabase.from('dar_run_log').insert({
      report_date: reportDate,
      total_active: allEmpCodes.size,
      submitted_count: todaySubmittedActive.size,
      missing_count: todayMissing.length,
      persisted_count: actualInserted,
      unknown_phones: unknownPhones,
      fetch_failures: fetchFailures,
      lid_misses: lidMisses
    })
  } catch (logErr) {
    console.error('Failed to write dar_run_log:', logErr)
  }

  function empInfo(code: string): { name: string, dept: string } {
    const e = (allEmps || []).find(x => x.emp_code === code)
    return { name: e ? e.name : code, dept: e?.departments?.name || 'Other' }
  }

  // Group missing DARs by dept
  const missingByDept: Record<string, string[]> = {}
  for (const code of todayMissing) {
    const info = empInfo(code)
    if (!missingByDept[info.dept]) missingByDept[info.dept] = []
    missingByDept[info.dept].push(info.name)
  }

  // Attendance: absent + incomplete by dept
  const incompleteEmps: typeof allEmps = []
  for (const e of (allEmps || [])) {
    const p = empPunches[e.id]
    if (p && p.ins.length > 0 && p.outs.length === 0) {
      incompleteEmps.push(e)
    }
  }

  const absentByDept: Record<string, string[]> = {}
  for (const e of absentEmps) {
    const dept = e.departments?.name || 'Other'
    if (!absentByDept[dept]) absentByDept[dept] = []
    absentByDept[dept].push(e.name)
  }

  const incByDept: Record<string, string[]> = {}
  for (const e of incompleteEmps) {
    const dept = e.departments?.name || 'Other'
    if (!incByDept[dept]) incByDept[dept] = []
    incByDept[dept].push(e.name)
  }

  // Per-dept DAR stats (for slice headers)
  const perDeptStats: Record<string, { total: number, submitted: number }> = {}
  for (const e of activeEmps) {
    const dept = e.departments?.name || 'Other'
    if (!perDeptStats[dept]) perDeptStats[dept] = { total: 0, submitted: 0 }
    perDeptStats[dept].total++
    if (todaySubmitted.has(e.emp_code)) perDeptStats[dept].submitted++
  }

  // Report builders — take a set of depts to include
  function buildDarReport(depts: string[], totalCount: number, submittedCount: number): string {
    let r = `📋 *DAR Report — ${reportDate}*\n`
    r += `✅ Submitted: ${submittedCount}/${totalCount}\n`
    r += `─────────────────\n`
    const missingDepts = depts.filter(d => (missingByDept[d] || []).length > 0)
    if (missingDepts.length > 0) {
      r += `\n*❌ Missing Today:*\n`
      for (const dept of missingDepts.sort()) {
        r += `\n*${dept}*\n`
        for (const name of missingByDept[dept].sort()) {
          r += `• ${name}\n`
        }
      }
    }
    return r
  }

  function buildAttendanceReport(depts: string[]): string {
    const deptSet = new Set(depts)
    const filteredAbsent: Record<string, string[]> = {}
    for (const [d, names] of Object.entries(absentByDept)) {
      if (deptSet.has(d)) filteredAbsent[d] = names
    }
    const filteredInc: Record<string, string[]> = {}
    for (const [d, names] of Object.entries(incByDept)) {
      if (deptSet.has(d)) filteredInc[d] = names
    }
    const totalAbsent = Object.values(filteredAbsent).reduce((s, arr) => s + arr.length, 0)
    const totalInc = Object.values(filteredInc).reduce((s, arr) => s + arr.length, 0)

    let r = `🏠 *Attendance Report — ${reportDate}*\n`
    r += `─────────────────\n`
    r += `\n*Absent/Leave: ${totalAbsent}*\n`
    for (const dept of Object.keys(filteredAbsent).sort()) {
      r += `\n*${dept}*\n`
      for (const name of filteredAbsent[dept].sort()) r += `• ${name}\n`
    }
    r += `\n*Incomplete Punch: ${totalInc}*\n`
    for (const dept of Object.keys(filteredInc).sort()) {
      r += `\n*${dept}*\n`
      for (const name of filteredInc[dept].sort()) r += `• ${name}\n`
    }
    return r
  }

  async function sendWhapi(to: string, body: string): Promise<boolean> {
    if (dryRun) {
      console.log(`DRY RUN: would send to ${to}:\n${body}`)
      return true
    }
    try {
      await fetch('https://gate.whapi.cloud/messages/text', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${WHAPI_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: to.includes('@') ? to : to + '@s.whatsapp.net',
          body,
        }),
      })
      await new Promise(r => setTimeout(r, 1000))
      return true
    } catch (err) {
      console.error(`Failed to send to ${to}:`, err)
      return false
    }
  }

  // Determine routed depts (groups with receive_dept_report=true)
  const routedGroups = (groups || []).filter((g: any) => g.receive_dept_report && g.department)
  const routedDepts = new Set(routedGroups.map((g: any) => g.department as string))

  // Load main recipients
  const recipientsRow = await supabase
    .from('app_config')
    .select('value')
    .eq('key', 'dar_report_recipients')
    .single()

  let recipients: string[] = []
  try {
    const raw = recipientsRow.data?.value
    if (Array.isArray(raw)) recipients = raw
    else if (typeof raw === 'string') recipients = JSON.parse(raw.replace(/^"|"$/g, ''))
  } catch { recipients = [] }
  if (testRecipient) recipients = [testRecipient]

  // Collect all dept names present in employee set
  const allDepts = new Set<string>()
  for (const e of (allEmps || [])) allDepts.add(e.departments?.name || 'Other')

  // Main depts = everything EXCEPT routed depts
  const mainDepts = [...allDepts].filter(d => !routedDepts.has(d))

  const sentTo: string[] = []

  // 1. Send routed slices — one dept per group (or to testRecipient, if set)
  if (!skipRouted) {
    for (const g of routedGroups) {
      const dept = g.department as string
      const stats = perDeptStats[dept] || { total: 0, submitted: 0 }
      const darSlice = buildDarReport([dept], stats.total, stats.submitted)
      const attSlice = buildAttendanceReport([dept])
      const dest = testRecipient || g.whatsapp_group_id
      const ok1 = await sendWhapi(dest, darSlice)
      const ok2 = await sendWhapi(dest, attSlice)
      if (ok1 && ok2) sentTo.push(`${dest} (${dept})`)
      console.log(`Routed slice to ${dept} → ${dest}`)
    }
  }

  // 2. Send main report (excluding routed depts) to main recipients
  const totalMain = mainDepts.reduce((s, d) => s + (perDeptStats[d]?.total || 0), 0)
  const submittedMain = mainDepts.reduce((s, d) => s + (perDeptStats[d]?.submitted || 0), 0)
  const report = buildDarReport(mainDepts, totalMain, submittedMain)
  const report2 = buildAttendanceReport(mainDepts)

  for (const phone of recipients) {
    const ok = await sendWhapi(phone, report)
    if (ok) sentTo.push(phone)
  }
  for (const phone of recipients) {
    await sendWhapi(phone, report2)
  }

  console.log(report2)
  console.log(report)
  if (unknownPhones.length > 0) {
    console.log(`Unknown phones (${unknownPhones.length}):`, unknownPhones.join(', '))
  }
  console.log(`Sent to ${sentTo.length} recipients`)

  return new Response(
    JSON.stringify({
      date: reportDate,
      expected: allEmpCodes.size,
      submitted: todaySubmittedActive.size,
      persisted: actualInserted,
      persisted_attempted: attemptedCount,
      sent_to: sentTo,
      unknown_phones: unknownPhones
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  )
})