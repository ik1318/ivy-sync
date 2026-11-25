import { createClient } from '@supabase/supabase-js'

// Public by design: the publishable key grants nothing without a signed-in user,
// and row-level security restricts each user to their own rows.
export const SUPABASE_URL = 'https://qoojdxfbvefzotkizrqf.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_1Q8iA5y8vuXr_YYWAhzqng_Z2IvAi2g'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
})
