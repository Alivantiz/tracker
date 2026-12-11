import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'lepeshki-auth' },
})

// Логин «kurer1» → служебная почта для Supabase Auth
export const loginToEmail = login => `${String(login).trim().toLowerCase()}@lepeshki.app`

// Сервер отдаёт не больше 1000 строк за раз — забираем порциями.
// makeQuery: () => supabase.from(...).select(...)...
export async function fetchAll(makeQuery, pageSize = 1000) {
  const out = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < pageSize) return out
  }
}

// Бросает ошибку, если запрос не удался (чтобы показать «нет связи»)
export async function must(query) {
  const { data, error } = await query
  if (error) throw error
  return data
}
